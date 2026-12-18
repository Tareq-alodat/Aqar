import { z } from "zod";
import { MODERATION_REASON_MAX } from "../../kernel/shared";

/**
 * Listing risk flags (SPEC §31, milestone 7e-risk): the types, their levels and the input schemas. Staff only:
 * nothing here is ever sent to the lister or to a public page (SPEC §31.4).
 */

export const RISK_FLAG_LEVELS = ["info", "warning", "danger"] as const;
export type RiskFlagLevel = (typeof RISK_FLAG_LEVELS)[number];

export const RISK_FLAG_SOURCES = ["auto", "staff"] as const;
export type RiskFlagSource = (typeof RISK_FLAG_SOURCES)[number];

export const RISK_FLAG_STATUSES = ["open", "resolved", "dismissed"] as const;
export type RiskFlagStatus = (typeof RISK_FLAG_STATUSES)[number];

/**
 * Auto flags with their fixed level (SPEC §31.2). `type_review` is raised only by the taxonomy migration and
 * cleared by a type correction; the others are re-checked by the system.
 */
export const AUTO_FLAG_LEVELS = {
  location_review: "warning",
  type_review: "warning",
  dls_area_mismatch: "warning",
  dls_pin_distance: "warning",
  duplicate_identifier: "warning",
  same_building: "info",
  licence_grace: "warning",
  price_below_admin_value: "danger",
  /**
   * OR-0c (SPEC §40.1a, flag `duplicate_match_check`): the listing matches another lister's property. Blocking: no
   * approval while open (no confirmation overrides it), bulk approve skips it, and the system never resolves it;
   * only a staff decision (different property, same property returned, a transfer) clears it.
   */
  duplicate_match: "danger",
} as const satisfies Record<string, RiskFlagLevel>;
export type AutoFlagType = keyof typeof AUTO_FLAG_LEVELS;
export const AUTO_FLAG_TYPES = Object.keys(AUTO_FLAG_LEVELS) as AutoFlagType[];

/** Staff flags: one type, the level chosen by whoever raises it. */
export const STAFF_FLAG_TYPE = "staff_concern" as const;
export const RISK_FLAG_TYPES = [...AUTO_FLAG_TYPES, STAFF_FLAG_TYPE] as const;
export type RiskFlagType = AutoFlagType | typeof STAFF_FLAG_TYPE;

/** The reason the system gives when it resolves an auto flag whose condition no longer holds (SPEC §31.1). */
export const CONDITION_CLEARED = "condition cleared";
/** Reasons recorded when an approval carries the matching confirmation (SPEC §31.2). */
export const LOCATION_CHECKED = "location checked";
export const RENEWAL_CHECKED = "renewal checked";
export const TYPE_CORRECTED = "type corrected";

/** The match check's flag (SPEC §40.1a): raised by the match check only, never re-checked or resolved by the system. */
export const DUPLICATE_MATCH_FLAG = "duplicate_match" as const;

/** The staff decisions that clear a `duplicate_match` flag (SPEC §40.1a): `dismissed` and `resolved` respectively. */
export const DUPLICATE_MATCH_DECISIONS = ["different_property", "same_property"] as const;
export type DuplicateMatchDecision = (typeof DUPLICATE_MATCH_DECISIONS)[number];

/** Decide a `duplicate_match` flag: the decision and a reason (staff only; the lister gets a fixed neutral text). */
export const duplicateMatchDecisionSchema = z.object({
  decision: z.enum(DUPLICATE_MATCH_DECISIONS, { error: "invalid_input" }),
  reason: z
    .string({ error: "reason_required" })
    .trim()
    .min(1, { error: "reason_required" })
    .max(MODERATION_REASON_MAX, { error: "reason_required" }),
});

/** `warning` and `danger` block bulk approve; `info` never does (SPEC §31.3). */
export const blocksBulkApprove = (level: RiskFlagLevel): boolean => level !== "info";

const LEVEL_RANK: Record<RiskFlagLevel, number> = { danger: 0, warning: 1, info: 2 };
/** Danger first, then warning, then info; ties by type order. */
export function compareFlags(a: { level: RiskFlagLevel; type: RiskFlagType }, b: { level: RiskFlagLevel; type: RiskFlagType }): number {
  return LEVEL_RANK[a.level] - LEVEL_RANK[b.level] || RISK_FLAG_TYPES.indexOf(a.type) - RISK_FLAG_TYPES.indexOf(b.type);
}

/** Figures only (SPEC §31.1): numbers, short codes and dates — never listing text or personal data. */
export type RiskFlagDetails = Record<string, number | string | boolean | null>;

/** A flag as staff see it on the queue and the review screen. */
export interface RiskFlagView {
  id: number;
  type: RiskFlagType;
  level: RiskFlagLevel;
  source: RiskFlagSource;
  status: RiskFlagStatus;
  details: RiskFlagDetails;
  raisedBy: string | null;
  raisedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  reason: string | null;
}

const reasonSchema = z
  .string({ error: "reason_required" })
  .trim()
  .min(1, { error: "reason_required" })
  .max(MODERATION_REASON_MAX, { error: "reason_required" });

/** Raise a staff flag: its level and the reason (SPEC §31.1). */
export const raiseFlagSchema = z.object({
  level: z.enum(RISK_FLAG_LEVELS, { error: "invalid_input" }),
  reason: reasonSchema,
});

/** Resolve or dismiss a flag: both need a reason (SPEC §31.1). */
export const decideFlagSchema = z.object({
  flagId: z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  decision: z.enum(["resolved", "dismissed"], { error: "invalid_input" }),
  reason: reasonSchema,
});
