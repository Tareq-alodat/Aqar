import { z } from "zod";
import { MODERATION_REASON_MAX, SITE_COUNTRIES } from "../../../kernel/shared";

/**
 * Organization members (SPEC §3.1, milestone 7h; flat model): every member has the same rights; staff (the super_admin,
 * or a supervisor whose scope holds the organization's office area) add and remove members. Shared by
 * `/api/v1/backoffice/organizations`, the back-office pages and the inline link at registration approval. Error
 * messages are codes translated with `organizations.errors.<code>`.
 */

export const ORGANIZATION_KINDS = ["company", "office", "broker"] as const;
export type OrganizationKind = (typeof ORGANIZATION_KINDS)[number];

export const ORGANIZATION_ERROR_CODES = [
  "invalid_input",
  "forbidden",
  "not_found",
  "reason_required",
  /** The user to add does not exist. */
  "user_not_found",
  /** Only an active owner or agent can be a member (never staff, never a suspended account). */
  "user_not_eligible",
  "already_member",
  /** The user is an active member of another organization: remove them there first. */
  "member_elsewhere",
  /** A broker's organization has one member (SPEC §19.1). */
  "broker_single_member",
  /** The `org_seats` entitlement (SPEC §38, from 9c). */
  "subscription_limit_reached",
  /** Other members remain: the removed member's listings need a new holder. */
  "reassign_required",
  /** The new holder must be another active member of the same organization. */
  "reassign_invalid",
  "not_member",
  /** An office's countries (owner decision 2026-12-18): not a supported country. */
  "country_invalid",
  /** Already one of the organization's countries (its office area's or an approved one). */
  "already_country",
  /** Not one of the organization's extra approved countries (the office area's country is not removed here). */
  "not_country",
] as const;
export type OrganizationErrorCode = (typeof ORGANIZATION_ERROR_CODES)[number];

export const ORGANIZATION_ERROR_STATUS: Record<OrganizationErrorCode, number> = {
  invalid_input: 400,
  forbidden: 403,
  not_found: 404,
  reason_required: 400,
  user_not_found: 400,
  user_not_eligible: 409,
  already_member: 409,
  member_elsewhere: 409,
  broker_single_member: 409,
  subscription_limit_reached: 409,
  reassign_required: 400,
  reassign_invalid: 400,
  not_member: 409,
  country_invalid: 400,
  already_country: 409,
  not_country: 409,
};

const emptyToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const idSchema = (error: string) => z.coerce.number({ error }).int({ error }).positive({ error }).max(2_147_483_647, { error });

export const organizationListQuerySchema = z.object({
  q: z.preprocess(emptyToNull, z.string().trim().max(120, { error: "invalid_input" }).nullable()).default(null),
  page: z.coerce.number({ error: "invalid_input" }).int().min(1).max(10_000).default(1),
});
export type OrganizationListQuery = z.infer<typeof organizationListQuerySchema>;

/** The add-member picker's search: an id, part of a name or an email. */
export const memberCandidateQuerySchema = z.object({
  q: z.string({ error: "invalid_input" }).trim().min(1, { error: "invalid_input" }).max(120, { error: "invalid_input" }),
});

export const addMemberSchema = z.object({ userId: idSchema("user_not_found") });
export type AddMemberInput = z.infer<typeof addMemberSchema>;

export const removeMemberSchema = z.object({
  userId: idSchema("not_member"),
  reason: z.string({ error: "reason_required" }).trim().min(1, { error: "reason_required" }).max(MODERATION_REASON_MAX, { error: "reason_required" }),
  /** The active member who takes over the removed member's listings; null only when nobody else is left. */
  reassignTo: z.preprocess(emptyToNull, idSchema("reassign_invalid").nullable()).default(null),
});
export type RemoveMemberInput = z.infer<typeof removeMemberSchema>;

/** Adding or withdrawing an organization's extra country (super_admin, reason required). */
export const organizationCountrySchema = z.object({
  country: z.enum(SITE_COUNTRIES, { error: "country_invalid" }),
  reason: z.string({ error: "reason_required" }).trim().min(1, { error: "reason_required" }).max(MODERATION_REASON_MAX, { error: "reason_required" }),
});
export type OrganizationCountryInput = z.infer<typeof organizationCountrySchema>;

/** First error code per field from a failed parse (unknown messages → `invalid_input`). */
export function organizationIssueCodes(error: z.ZodError): Record<string, OrganizationErrorCode> {
  const out: Record<string, OrganizationErrorCode> = {};
  for (const issue of error.issues) {
    const field = String(issue.path[0] ?? "form");
    if (!out[field]) out[field] = (ORGANIZATION_ERROR_CODES as readonly string[]).includes(issue.message) ? (issue.message as OrganizationErrorCode) : "invalid_input";
  }
  return out;
}
