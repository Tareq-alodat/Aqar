import { z } from "zod";
import { SITE_COUNTRIES } from "./countries";
import { reasonSchema } from "./schemas/backoffice";

/**
 * Feature flags (SPEC §32, milestone 7f-flags): the **one registry of keys and code defaults**. The value an admin
 * sets lives in `feature_flags`; the server resolves it from memory (`server/kernel/services/featureFlagService.ts`).
 *
 * Rules (§32.1–32.3):
 * - **A new feature is off in production and on in development** by default; staging follows production unless an
 *   entry says otherwise. Every engine and AI flag is off in production (§40, §37).
 * - **Resolution:** a kill switch on the flag turns it off everywhere. Otherwise the most specific level wins:
 *   user → user group → country → environment → global → the code default below.
 * - **`ai.master_kill_switch`** is on/off like the others, but *on* means "every AI flag is off" (§40, §41.14).
 * - Flags are on/off only; numbers live in `countries`, commission rules or `intelligence_params` (§0.1, §32.3).
 * - **Flags never control security settings** (`DEV_QUICK_LOGIN` and similar stay env-only, §13).
 * - An unknown key fails: `featureFlagKeySchema`, `assertFeatureFlagKey` and the type `FeatureFlagKey`.
 *
 * Isomorphic and server-free: the server, the loaders and the back-office screen read the same list.
 */

export const FLAG_ENVIRONMENTS = ["development", "staging", "production"] as const;
export type FlagEnvironment = (typeof FLAG_ENVIRONMENTS)[number];

/** Most specific first: the resolution order (§32.1). */
export const FLAG_LEVELS = ["user", "user_group", "country", "environment", "global"] as const;
export type FlagLevel = (typeof FLAG_LEVELS)[number];

/** The user groups a flag can target (§32.1: a group key such as `role:supervisor`). */
export const FLAG_USER_GROUPS = ["role:super_admin", "role:supervisor", "role:agent", "role:owner"] as const;
export type FlagUserGroup = (typeof FLAG_USER_GROUPS)[number];

/**
 * - `engine`: an Aqar Intelligence / OR engine feature (§40, §41); `ai`: needs an LLM and obeys `ai.master_kill_switch`;
 *   `feature`: anything else.
 * - `built`: whether the feature's milestone is built. **A flag that is not built resolves to off everywhere**, whatever
 *   its default or the values set: this is the one gate for parts that are designed but wait for a milestone (the
 *   `NOT_YET` parts read their flags), so turning a flag on can never show a feature with nothing behind it. The
 *   milestone that builds a feature sets `built: true`. Values can be set ahead of time; they apply from then.
 * - `scope`: the level(s) the spec plans to use (§32.4), shown as a hint; every level can still be set.
 * - `client`: the root loader sends this boolean to the browser (§32.2: "only the booleans it needs").
 */
export interface FeatureFlagDefinition {
  kind: "feature" | "engine" | "ai";
  built: boolean;
  scope: ReadonlyArray<"global" | "environment" | "country" | "user_group" | "user">;
  defaults: Readonly<Record<FlagEnvironment, boolean>>;
  /** Where the spec describes it (for the screen and for developers). */
  spec: string;
  client?: boolean;
}

/** On in development only: the default of every new feature (§32.1). */
const DEV_ONLY = { development: true, staging: false, production: false } as const;
const ALWAYS_ON = { development: true, staging: true, production: true } as const;
const ALWAYS_OFF = { development: false, staging: false, production: false } as const;
/** On in development and staging, off in production until the super_admin turns it on (a reviewed exception). */
const DEV_AND_STAGING = { development: true, staging: true, production: false } as const;

/**
 * The registry. Keys are lower snake case, namespaced with a dot where the spec does (`ai.master_kill_switch`).
 * Descriptions and names for the screen: i18n `flags.keys.<key with "." as "_">.{name,description}`.
 */
export const FEATURE_FLAGS = {
  // ── §32.4: the first flags ─────────────────────────────────────────────────────────────────────────────────────
  whatsapp: { kind: "feature", built: false, scope: ["country"], defaults: DEV_ONLY, spec: "§33.3" },
  social_publishing: { kind: "feature", built: false, scope: ["country"], defaults: DEV_ONLY, spec: "§30" },
  public_price_classification: { kind: "engine", built: false, scope: ["global", "country"], defaults: DEV_ONLY, spec: "§28.2" },
  nearby_places: { kind: "feature", built: false, scope: ["country"], defaults: DEV_ONLY, spec: "§35" },
  /** Also gates "Save this search" on the map and "Watch listing" on the listing page (the `NOT_YET` parts). */
  alerts: { kind: "feature", built: false, scope: ["global"], defaults: DEV_ONLY, spec: "§33", client: true },
  /** Built in 7d and in use: on everywhere (§32.4). */
  bulk_approve: { kind: "feature", built: true, scope: ["global"], defaults: ALWAYS_ON, spec: "§9, §31" },
  /** Moved from the planned `countries.brokers_enabled` (never built); the broker lister type comes in 10b (§19.1). */
  brokers: { kind: "feature", built: false, scope: ["country"], defaults: DEV_ONLY, spec: "§19.1" },
  remote_viewing_fee: { kind: "feature", built: false, scope: ["country"], defaults: DEV_ONLY, spec: "§19.8" },
  /** Payments are never on by default, not even in development: they need the provider contract (§34). */
  payments_live: { kind: "feature", built: false, scope: ["global", "environment"], defaults: ALWAYS_OFF, spec: "§34" },
  /** The closed-prices tab of the map list (a `NOT_YET` part). */
  closed_prices: { kind: "engine", built: false, scope: ["country"], defaults: DEV_ONLY, spec: "§5.7, §28", client: true },
  price_trend: { kind: "engine", built: false, scope: ["country"], defaults: DEV_ONLY, spec: "§28.2" },
  listing_reports: { kind: "feature", built: true, scope: ["global"], defaults: DEV_ONLY, spec: "§9, §10" },
  travel_times: { kind: "engine", built: false, scope: ["country"], defaults: DEV_ONLY, spec: "§35.1" },
  cost_calculator: { kind: "feature", built: false, scope: ["country"], defaults: DEV_ONLY, spec: "§25, 12e" },
  coming_soon: { kind: "feature", built: false, scope: ["global"], defaults: DEV_ONLY, spec: "12e" },
  similar_listings_v2: { kind: "engine", built: false, scope: ["global"], defaults: DEV_ONLY, spec: "12e" },
  behavior_events: { kind: "engine", built: false, scope: ["global", "country"], defaults: DEV_ONLY, spec: "§41" },
  behavior_nudges: { kind: "engine", built: false, scope: ["country"], defaults: DEV_ONLY, spec: "§41.8" },
  behavior_staff_signals: { kind: "engine", built: false, scope: ["country"], defaults: DEV_ONLY, spec: "§41.9" },
  investor_interest: { kind: "engine", built: false, scope: ["country"], defaults: DEV_ONLY, spec: "§41.12" },
  suggested_for_you: { kind: "engine", built: false, scope: ["global"], defaults: DEV_ONLY, spec: "§40.3" },
  mmr_variety: { kind: "engine", built: false, scope: ["global"], defaults: DEV_ONLY, spec: "§40.11" },
  listing_quality: { kind: "engine", built: false, scope: ["global"], defaults: DEV_ONLY, spec: "§40.16" },
  decision_workspace: { kind: "engine", built: false, scope: ["global"], defaults: DEV_ONLY, spec: "§40.17" },
  shared_reports: { kind: "engine", built: false, scope: ["global"], defaults: DEV_ONLY, spec: "§40.17" },
  agent_chat: { kind: "ai", built: false, scope: ["country"], defaults: DEV_ONLY, spec: "§41.14" },

  // ── Added in the 7f-flags review: features the spec puts behind a flag that §32.4 did not list ────────────────
  /** The price indicator on the listing page (asking-price index, range, confidence; a `NOT_YET` part), 12b. */
  price_indicator: { kind: "engine", built: false, scope: ["country"], defaults: DEV_ONLY, spec: "§28.2, 12b", client: true },
  /** The "Visited by an Aqarest supervisor" badge and its section (a `NOT_YET` part), milestone 9. */
  visited_badge: { kind: "feature", built: false, scope: ["country"], defaults: DEV_ONLY, spec: "§22.4", client: true },
  /** Natural-language search, the rule-based parser in the search box (4c). */
  nl_search: { kind: "feature", built: false, scope: ["global", "country"], defaults: DEV_ONLY, spec: "§36, 4c" },
  /** Heat-map layers on the map (12d). */
  heat_maps: { kind: "engine", built: false, scope: ["country"], defaults: DEV_ONLY, spec: "§28.10, 12d" },
  // OR engine features (§40: "each behind its own flag").
  best_fit_sort: { kind: "engine", built: false, scope: ["global"], defaults: DEV_ONLY, spec: "§40.3, OR-1" },
  /** The "for you" page, the "Best fit for me" sort and the learning behind them (with consent). */
  for_you: { kind: "engine", built: false, scope: ["global"], defaults: DEV_ONLY, spec: "§40.3–40.4, OR-1" },
  where_to_live: { kind: "engine", built: false, scope: ["country"], defaults: DEV_ONLY, spec: "§40.10, OR-1b" },
  investment_analysis: { kind: "engine", built: false, scope: ["country"], defaults: DEV_ONLY, spec: "§40.6–40.7, OR-2" },
  advertiser_insights: { kind: "engine", built: false, scope: ["country"], defaults: DEV_ONLY, spec: "§40.8, OR-3" },
  or_reports: { kind: "engine", built: false, scope: ["global"], defaults: DEV_ONLY, spec: "§40.1, OR-4" },
  data_coverage: { kind: "engine", built: false, scope: ["global"], defaults: DEV_ONLY, spec: "§40.18, OR-5" },
  exchange_matching: { kind: "engine", built: false, scope: ["country"], defaults: DEV_ONLY, spec: "§40.9, OR-7" },
  viewing_tours: { kind: "engine", built: false, scope: ["country"], defaults: DEV_ONLY, spec: "§40.11, OR-8" },
  // AI features after launch (§37.0, AI-3); off unless `LLM_API_KEY` is set, and under the master switch.
  nl_search_ai: { kind: "ai", built: false, scope: ["global", "country"], defaults: DEV_ONLY, spec: "§37.1, AI-3" },
  listing_translation: { kind: "ai", built: false, scope: ["global", "country"], defaults: DEV_ONLY, spec: "§37.3, AI-3" },
  ai_explanations: { kind: "ai", built: false, scope: ["global"], defaults: DEV_ONLY, spec: "§37.0, AI-3" },

  // ── AI master switch (§40, §41.14): on = every `ai` flag off ───────────────────────────────────────────────────
  "ai.master_kill_switch": { kind: "feature", built: true, scope: ["global", "environment"], defaults: ALWAYS_OFF, spec: "§37, §40" },

  // ── Switches that were env variables until this registry (built ahead of the §18 order) ──────────────────────
  /** Was `LISTING_INTAKE`: the ownership & price, payment-plan and finishes steps of the wizard (§7). */
  listing_intake: { kind: "feature", built: true, scope: ["global", "country"], defaults: DEV_ONLY, spec: "§7" },
  /** Was `LISTING_ASSISTANT`: reading a pasted ad (§37.3). Also needs `listing_intake` and an LLM key. */
  listing_assistant: { kind: "ai", built: true, scope: ["global", "country"], defaults: DEV_ONLY, spec: "§37.3" },
  /** Was `REFERENCE_DEALS`: reference deals from partner offices, back office only (§28.9). */
  reference_deals: { kind: "engine", built: true, scope: ["global"], defaults: DEV_ONLY, spec: "§28.9" },

  // ── Country switching and the default country (SPEC §2.1, §5.2) ─────────────────────────────────────────────────
  /**
   * The entry points without a country (`/`, `/ar`, `/en`) open the visitor's remembered or regional country instead
   * of Jordan. On in staging too (Tareq, 2026-12-16: staging tests the other markets); in production the super_admin
   * turns it on once a second country is active — until then every answer is Jordan anyway.
   */
  default_country_by_region: { kind: "feature", built: true, scope: ["global", "environment"], defaults: DEV_AND_STAGING, spec: "§2.1" },

  // ── OR-0c, the property/listing split (SPEC §40.1a) ───────────────────────────────────────────────────────────────
  /**
   * The instant match check (PR 6): at create, submit, every edit of location / type / area / identifiers and
   * approval; the exact-match link at creation; the blocking `duplicate_match` risk flag; the staff matches panel and
   * its decisions. Off, nothing is matched or linked, the 7d `duplicate_identifier` warning stays as it was, and the
   * matches panel and its endpoints are absent.
   */
  duplicate_match_check: { kind: "feature", built: true, scope: ["global", "country"], defaults: DEV_ONLY, spec: "§40.1a" },
} as const satisfies Record<string, FeatureFlagDefinition>;

export type FeatureFlagKey = keyof typeof FEATURE_FLAGS;
export const FEATURE_FLAG_KEYS = Object.keys(FEATURE_FLAGS) as FeatureFlagKey[];

export const AI_MASTER_KILL_SWITCH = "ai.master_kill_switch" satisfies FeatureFlagKey;

export function isFeatureFlagKey(key: string): key is FeatureFlagKey {
  return Object.prototype.hasOwnProperty.call(FEATURE_FLAGS, key);
}

/** Throws on a key that is not in the registry (a typo must never read as "off"). */
export function assertFeatureFlagKey(key: string): FeatureFlagKey {
  if (!isFeatureFlagKey(key)) throw new Error(`Unknown feature flag "${key}" (not in app/kernel/shared/featureFlags.ts)`);
  return key;
}

export function featureFlagDefinition(key: FeatureFlagKey): FeatureFlagDefinition {
  return FEATURE_FLAGS[assertFeatureFlagKey(key)];
}

/** The i18n key part of a flag (`ai.master_kill_switch` → `ai_master_kill_switch`). */
export const flagI18nKey = (key: FeatureFlagKey): string => key.replace(/\./g, "_");

/** The keys sent to the browser by the root loader. */
export const CLIENT_FLAG_KEYS = FEATURE_FLAG_KEYS.filter((k) => (FEATURE_FLAGS[k] as FeatureFlagDefinition).client === true);
export type ClientFeatureFlags = Partial<Record<FeatureFlagKey, boolean>>;

// ── Resolution (pure; the server feeds it the table from memory) ──────────────────────────────────────────────────

/** One `feature_flags` row as the resolver needs it. `enabled` null: the row only carries the kill switch. */
export interface FeatureFlagRow {
  key: string;
  level: FlagLevel;
  levelValue: string | null;
  enabled: boolean | null;
  killSwitch: boolean;
}

/** Who and where a flag is read for. Every part is optional: a missing part skips its level. */
export interface FeatureFlagContext {
  environment: FlagEnvironment;
  country?: string | null | undefined;
  user?: { id: number; role: string } | null | undefined;
}

export type FlagSource = "not_built" | "kill_switch" | FlagLevel | "default" | "ai_master_kill_switch";

export interface FlagResolution {
  enabled: boolean;
  source: FlagSource;
}

/** The value a context matches at one level, or null (the level is skipped). */
function levelValueFor(level: FlagLevel, ctx: FeatureFlagContext): string[] | null {
  switch (level) {
    case "user":
      return ctx.user ? [String(ctx.user.id)] : null;
    case "user_group":
      return ctx.user ? [`role:${ctx.user.role}`] : null;
    case "country":
      return ctx.country ? [ctx.country.toUpperCase()] : null;
    case "environment":
      return [ctx.environment];
    case "global":
      return [];
  }
}

/** Resolves one flag without the AI master switch (§32.1). */
function resolveOwn(key: FeatureFlagKey, rows: readonly FeatureFlagRow[], ctx: FeatureFlagContext): FlagResolution {
  const own = rows.filter((r) => r.key === key);
  if (own.some((r) => r.killSwitch)) return { enabled: false, source: "kill_switch" };
  for (const level of FLAG_LEVELS) {
    const values = levelValueFor(level, ctx);
    if (values === null) continue;
    const hits = own.filter((r) => r.level === level && r.enabled !== null && (level === "global" ? r.levelValue === null : values.includes(r.levelValue ?? "")));
    // Several rows at one level (several groups, later): off wins.
    if (hits.length) return { enabled: hits.every((r) => r.enabled === true), source: level };
  }
  return { enabled: FEATURE_FLAGS[key].defaults[ctx.environment], source: "default" };
}

/**
 * Resolves a flag: not built → off; kill switch → user → user group → country → environment → global → code default (§32.1); an AI
 * flag is also off while `ai.master_kill_switch` resolves to on for the same context. Throws on an unknown key.
 */
export function resolveFeatureFlag(key: string, rows: readonly FeatureFlagRow[], ctx: FeatureFlagContext): FlagResolution {
  const k = assertFeatureFlagKey(key);
  if (!(FEATURE_FLAGS[k] as FeatureFlagDefinition).built) return { enabled: false, source: "not_built" };
  const own = resolveOwn(k, rows, ctx);
  if (own.enabled && FEATURE_FLAGS[k].kind === "ai" && resolveOwn(AI_MASTER_KILL_SWITCH, rows, ctx).enabled) return { enabled: false, source: "ai_master_kill_switch" };
  return own;
}

// ── The back-office form (super_admin) ─────────────────────────────────────────────────────────────────────────────

export const featureFlagKeySchema = z.string({ error: "invalid_input" }).refine(isFeatureFlagKey, { error: "unknown_flag" }).transform((k) => k as FeatureFlagKey);

const positiveId = /^[1-9][0-9]{0,9}$/;
const targetValue = z.preprocess((v) => (typeof v === "string" ? v.trim() || null : (v ?? null)), z.string().max(40).nullable());

export interface FlagTarget {
  level: FlagLevel;
  levelValue: string | null;
}

/** A level and its value, checked together: null for global, an environment, a site country, a role group, a user id. */
export function normalizeFlagTarget(level: FlagLevel, v: string | null): FlagTarget | null {
  switch (level) {
    case "global":
      return v === null ? { level, levelValue: null } : null;
    case "environment":
      return v !== null && (FLAG_ENVIRONMENTS as readonly string[]).includes(v) ? { level, levelValue: v } : null;
    case "country": {
      const code = v?.toLowerCase();
      return code && (SITE_COUNTRIES as readonly string[]).includes(code) ? { level, levelValue: code.toUpperCase() } : null;
    }
    case "user_group":
      return v !== null && (FLAG_USER_GROUPS as readonly string[]).includes(v) ? { level, levelValue: v } : null;
    case "user":
      return v !== null && positiveId.test(v) && Number(v) <= 2_147_483_647 ? { level, levelValue: v } : null;
  }
}

/** Set a value at a level (`on` / `off`), or remove the level's value (`clear`). Reason required. */
export const featureFlagChangeSchema = z
  .object({
    key: featureFlagKeySchema,
    level: z.enum(FLAG_LEVELS, { error: "invalid_input" }),
    levelValue: targetValue,
    value: z.enum(["on", "off", "clear"], { error: "invalid_input" }),
    reason: reasonSchema,
  })
  .transform((input, ctx) => {
    const target = normalizeFlagTarget(input.level, input.levelValue);
    if (!target) {
      ctx.addIssue({ code: "custom", path: ["levelValue"], message: "invalid_input" });
      return z.NEVER;
    }
    return { key: input.key, ...target, value: input.value, reason: input.reason };
  });
export type FeatureFlagChange = z.output<typeof featureFlagChangeSchema>;

export const killSwitchChangeSchema = z.object({
  key: featureFlagKeySchema,
  on: z.enum(["true", "false"], { error: "invalid_input" }).transform((v) => v === "true"),
  reason: reasonSchema,
});
