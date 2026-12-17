import type { Knex } from "knex";
import { EDITABLE_LISTING_STATUSES, LISTER_ROLES } from "../../../../app/kernel/shared";
import { ASSISTANT_FIELDS, assistantFieldApplies, maskContacts, type AssistantProposal } from "../../../../app/modules/listings/shared";
import { getCountry } from "../../../kernel";
import { listingAssistantConfig, type AssistantConfig } from "../assistant/config";
import { costUsd, providerFor, type ExtractionProvider } from "../assistant/provider";
import { toProposals } from "../assistant/proposals";
import { getDraft, SubmissionError, type Lister } from "./submissionService";
import { propertyIdOf } from "./listingColumns";

/**
 * Listing assistant (SPEC §37.3; listing intake phase 2): the lister pastes an informal ad and gets suggestions
 * for the wizard's fields. Nothing is saved here: a suggestion is filled only when the lister confirms it, and
 * then through the ordinary autosave and its checks (the same as typing it).
 *
 * The common LLM rules (SPEC §37): behind its flag and an API key; contact details are masked out of the text
 * before it is sent and nothing else about the lister or the listing goes with it (only its property type,
 * listing type and currency); the output is validated and an invalid output dropped; a daily limit per lister and
 * a monthly cost cap that switches the feature off, both counted from the database.
 */

export interface AssistantDeps {
  db: Knex;
  /** Null = the assistant is off. Default: from env (`listingAssistantConfig`). */
  config?: AssistantConfig | null;
  /** Default: from the config (tests pass a fake). */
  provider?: ExtractionProvider;
  now?: () => Date;
}

/** `assistant_failed`: the provider could not be reached or failed (the run does not count towards the limit). */
export type AssistantErrorCode = "assistant_off" | "assistant_daily_limit" | "assistant_failed";

export class AssistantError extends Error {
  constructor(
    public code: AssistantErrorCode,
    public retryAfterS?: number,
  ) {
    super(code);
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Runs that count towards the lister's daily limit: all but the ones that failed on the provider's side. */
const COUNTED = ["pending", "ok", "invalid", "refused"];

const configOf = (deps: AssistantDeps) => (deps.config === undefined ? listingAssistantConfig() : deps.config);

async function monthSpend(db: Knex, now: Date): Promise<number> {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const r = await db("listing_assistant_runs").where("created_at", ">=", start).sum({ s: "cost_usd" }).first();
  return Number(r?.s ?? 0);
}

async function usedToday(db: Knex, userId: number, now: Date): Promise<{ count: number; oldest: Date | null }> {
  const r = await db("listing_assistant_runs")
    .where({ user_id: userId })
    .whereIn("outcome", COUNTED)
    .where("created_at", ">", new Date(now.getTime() - DAY_MS))
    .count({ n: "*" })
    .min({ oldest: "created_at" })
    .first();
  return { count: Number(r?.n ?? 0), oldest: r?.oldest ? new Date(r.oldest) : null };
}

/**
 * Whether the wizard offers the assistant to this lister, and how many extractions they have left today. Null
 * when it is off: the flag, no key, or the monthly cost cap reached (SPEC §37: the cap switches the feature off).
 */
export async function assistantStatus(deps: AssistantDeps, user: Lister): Promise<{ dailyLimit: number; remainingToday: number } | null> {
  const config = configOf(deps);
  if (!config || !(LISTER_ROLES as readonly string[]).includes(user.role)) return null;
  const now = deps.now?.() ?? new Date();
  if ((await monthSpend(deps.db, now)) >= config.monthlyCapUsd) return null;
  const used = await usedToday(deps.db, user.id, now);
  return { dailyLimit: config.dailyLimit, remainingToday: Math.max(0, config.dailyLimit - used.count) };
}

/**
 * Reads the pasted text into suggestions for the lister's own editable listing. Errors: `assistant_off` (the
 * endpoint then acts as absent), `assistant_daily_limit` (with when to try again), and the wizard's `not_found` /
 * `not_editable` / `forbidden`.
 */
export async function extractFromText(
  deps: AssistantDeps,
  user: Lister,
  listingId: number,
  text: string,
): Promise<{ proposals: AssistantProposal[]; dropped: number; remainingToday: number }> {
  const config = configOf(deps);
  if (!config) throw new AssistantError("assistant_off");
  if (!(LISTER_ROLES as readonly string[]).includes(user.role)) throw new SubmissionError("forbidden");
  const draft = await getDraft(deps.db, user, listingId);
  if (!(EDITABLE_LISTING_STATUSES as readonly string[]).includes(draft.status)) throw new SubmissionError("not_editable");
  const country = await getCountry(deps.db, draft.countryCode);
  if (!country) throw new SubmissionError("not_found");
  const now = deps.now?.() ?? new Date();

  // Check the limits and record the run in one transaction, serialized per lister, so two requests cannot both
  // pass the daily limit. The run is recorded before the call: a call is never made without a row.
  const runId = await deps.db.transaction(async (trx) => {
    await trx.raw("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))", [`listing_assistant:${user.id}`]);
    if ((await monthSpend(trx, now)) >= config.monthlyCapUsd) throw new AssistantError("assistant_off");
    const used = await usedToday(trx, user.id, now);
    if (used.count >= config.dailyLimit) {
      const retry = used.oldest ? Math.max(1, Math.ceil((used.oldest.getTime() + DAY_MS - now.getTime()) / 1000)) : 3600;
      throw new AssistantError("assistant_daily_limit", retry);
    }
    const [row] = await trx("listing_assistant_runs").insert({ user_id: user.id, listing_id: listingId, property_id: await propertyIdOf(trx, listingId), provider: config.provider, model: config.model, created_at: now }).returning("id");
    return row.id as number;
  });

  // Contact details never leave the platform (SPEC §8.1, §37); suggestions quote the masked text.
  const masked = maskContacts(text);
  const fields = ASSISTANT_FIELDS.filter((f) => assistantFieldApplies(f, draft.propertyType, draft.listingType));
  const provider = deps.provider ?? providerFor(config);
  let result;
  try {
    result = await provider.extract({ text: masked, propertyType: draft.propertyType, listingType: draft.listingType, currency: country.currency, fields });
  } catch (error) {
    await deps.db("listing_assistant_runs").where({ id: runId }).update({ outcome: "error" });
    // Logged without the text or the request (it held the lister's ad); the lister can retry.
    console.error("listing assistant: provider call failed", error instanceof Error ? error.name : "unknown");
    throw new AssistantError("assistant_failed");
  }
  const { proposals, dropped } = result.facts
    ? toProposals(result.facts, { text: masked, propertyType: draft.propertyType, listingType: draft.listingType, currencyDecimals: country.currencyDecimals, draft })
    : { proposals: [], dropped: {} };
  const droppedCount = Object.values(dropped).reduce((a, b) => a + (b ?? 0), 0);
  await deps.db("listing_assistant_runs")
    .where({ id: runId })
    .update({
      outcome: result.outcome,
      input_tokens: result.usage.inputTokens,
      output_tokens: result.usage.outputTokens,
      cache_read_tokens: result.usage.cacheReadTokens,
      cache_write_tokens: result.usage.cacheWriteTokens,
      cost_usd: costUsd(result.usage, config).toFixed(6),
      proposed_count: Math.min(proposals.length, 32_767),
      dropped_count: Math.min(droppedCount, 32_767),
    });
  const used = await usedToday(deps.db, user.id, now);
  return { proposals, dropped: droppedCount, remainingToday: Math.max(0, config.dailyLimit - used.count) };
}
