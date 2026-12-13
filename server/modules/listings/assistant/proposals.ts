import { normalizeSearchText, type ListingType } from "../../../../app/kernel/shared";
import {
  ASSISTANT_FIELD_DEFS,
  assistantCurrentValue,
  assistantFieldApplies,
  assistantFieldSchema,
  parseAssistantValue,
  type AssistantField,
  type AssistantProposal,
  type DraftView,
  type PropertyType,
} from "../../../../app/modules/listings/shared";
import type { RawFact } from "./provider";

/** Why a fact the reader returned was not offered to the lister (counted, never shown item by item). */
export type DropReason = "unknown_field" | "duplicate" | "not_applicable" | "no_quote" | "quote_not_in_text" | "invalid_value" | "unchanged";

export interface ProposalContext {
  /** The text that was sent (contact details masked). */
  text: string;
  propertyType: PropertyType;
  listingType: ListingType;
  currencyDecimals: number;
  draft: Pick<DraftView, "details" | "intake">;
}

const QUOTE_MAX = 300;
const collapse = (s: string) => normalizeSearchText(s).replace(/\s+/g, " ").trim();

/**
 * The reader's facts → the suggestions the lister reviews (SPEC §37.3: never invents a value). A fact is kept
 * only when:
 * - it names a catalog field that exists for this property and listing type (the manual steps' rules);
 * - its quote is words of the pasted text (normalized: digits, alef forms, spacing), so a value with no source in
 *   the text is dropped; an amount must also be quoted with digits, and a brand name must appear in its quote;
 * - its value passes the field's manual-entry Zod schema and the currency's decimals;
 * - it is the first one for the field and differs from what the draft holds already.
 * Whole-step rules (a shared ownership's fraction, a payment plan's parts, `reduced` against the price history)
 * run when the lister confirms and moves on, exactly as on the manual path.
 */
export function toProposals(facts: RawFact[], ctx: ProposalContext): { proposals: AssistantProposal[]; dropped: Partial<Record<DropReason, number>> } {
  const text = collapse(ctx.text);
  const proposals: AssistantProposal[] = [];
  const dropped: Partial<Record<DropReason, number>> = {};
  const drop = (reason: DropReason) => void (dropped[reason] = (dropped[reason] ?? 0) + 1);
  const seen = new Set<AssistantField>();

  for (const fact of facts) {
    const parsed = assistantFieldSchema.safeParse(fact.field);
    if (!parsed.success) {
      drop("unknown_field");
      continue;
    }
    const field = parsed.data;
    if (seen.has(field)) {
      drop("duplicate");
      continue;
    }
    seen.add(field);
    if (!assistantFieldApplies(field, ctx.propertyType, ctx.listingType)) {
      drop("not_applicable");
      continue;
    }
    const quote = fact.quote.trim();
    const quoteNorm = collapse(quote);
    if (!quoteNorm || quote.length > QUOTE_MAX) {
      drop("no_quote");
      continue;
    }
    if (!text.includes(quoteNorm)) {
      drop("quote_not_in_text");
      continue;
    }
    const def = ASSISTANT_FIELD_DEFS[field];
    if (def.kind === "money" && !/[0-9]/.test(quoteNorm)) {
      drop("quote_not_in_text");
      continue;
    }
    const value = parseAssistantValue(field, fact.value, ctx.currencyDecimals);
    if (value === null) {
      drop("invalid_value");
      continue;
    }
    if (def.kind === "text" && !quoteNorm.includes(collapse(String(value)))) {
      drop("quote_not_in_text");
      continue;
    }
    if (assistantCurrentValue(ctx.draft, field) === value) {
      drop("unchanged");
      continue;
    }
    proposals.push({ field, step: def.step, value, quote });
  }
  return { proposals, dropped };
}
