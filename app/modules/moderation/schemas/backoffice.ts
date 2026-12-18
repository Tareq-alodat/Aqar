import { z } from "zod";
import { MODERATION_REASON_MAX, RETURN_FIELD_KEYS } from "../../../kernel/shared";
import { PROPERTY_TYPES } from "~/modules/listings/shared";
import { LAND_ZONINGS } from "../../listings/shared";
import { emptyToNull, idParamSchema, phoneCountrySchema, reasonSchema, withPhone } from "../../../kernel/shared";
import { emailSchema } from "../../identity/shared";

/**
 * Back-office input (SPEC §9), shared by the `/api/v1/backoffice` routes and
 * the back-office page actions. Error messages are codes translated with
 * `backoffice.errors.<code>`.
 */

export const BACKOFFICE_ERROR_CODES = [
  "invalid_input",
  "name_invalid",
  "email_invalid",
  "email_taken",
  "phone_invalid",
  "title_invalid",
  "reason_required",
  "area_invalid",
  "forbidden",
  "not_found",
  "not_assignable",
  "invalid_assignee",
  "already_in_state",
  "password_change_required",
  "own_listing",
  "not_assignee",
  "not_pending",
  "fields_required",
  "confirm_location",
  "confirm_contact_details",
  "confirm_license",
  "type_conflict",
  "date_invalid",
  "invalid_dates",
  "backup_invalid",
  "backup_not_covering",
  "leave_overlap",
  "capacity_invalid",
  // Milestone 7d: staff edits, price proposals, DLS checks, settings.
  "not_editable",
  "edit_conflict",
  "price_needs_proposal",
  "price_invalid",
  "price_unchanged",
  "proposal_closed",
  "invalid_order",
  "needs_dls_numbers",
  // Milestone 7e-risk: risk flags (SPEC §31).
  "confirm_danger",
  "danger_note_required",
  "flag_open",
  "flag_not_open",
  // OR-0c (SPEC §40.1a): the match check.
  "duplicate_match",
  "needs_match_decision",
  "has_history",
  "same_property",
  "not_same_lister",
  "listing_duplicate_offer",
] as const;
export type BackofficeErrorCode = (typeof BACKOFFICE_ERROR_CODES)[number];

export const BACKOFFICE_ERROR_STATUS: Record<BackofficeErrorCode, number> = {
  invalid_input: 400,
  name_invalid: 400,
  email_invalid: 400,
  email_taken: 409,
  phone_invalid: 400,
  title_invalid: 400,
  reason_required: 400,
  area_invalid: 400,
  forbidden: 403,
  not_found: 404,
  not_assignable: 409,
  invalid_assignee: 400,
  already_in_state: 409,
  password_change_required: 403,
  own_listing: 403,
  not_assignee: 403,
  not_pending: 409,
  fields_required: 400,
  confirm_location: 409,
  confirm_contact_details: 409,
  confirm_license: 409,
  type_conflict: 409,
  date_invalid: 400,
  invalid_dates: 400,
  backup_invalid: 400,
  backup_not_covering: 400,
  leave_overlap: 409,
  capacity_invalid: 400,
  not_editable: 409,
  edit_conflict: 409,
  price_needs_proposal: 409,
  price_invalid: 400,
  price_unchanged: 400,
  proposal_closed: 409,
  invalid_order: 400,
  needs_dls_numbers: 409,
  confirm_danger: 409,
  danger_note_required: 400,
  flag_open: 409,
  flag_not_open: 409,
  duplicate_match: 409,
  needs_match_decision: 409,
  has_history: 409,
  same_property: 409,
  not_same_lister: 409,
  listing_duplicate_offer: 409,
};

// The shared pieces (ids, reason, reassignment, issue codes) are the kernel's; re-exported for this module's callers.
export { idParamSchema, issueCodes, reasonSchema, reassignSchema, type ReassignInput } from "../../../kernel/shared";
/** HTML checkboxes send "on" (or nothing); JSON sends booleans. */
const checkbox = z.preprocess((v) => v === true || v === "on" || v === "true", z.boolean());

const nameSchema = z.string({ error: "name_invalid" }).trim().min(2, { error: "name_invalid" }).max(80, { error: "name_invalid" });
const titleSchema = z.preprocess(emptyToNull, z.string({ error: "title_invalid" }).trim().max(80, { error: "title_invalid" }).nullable());

/** A non-empty reason (required for reassigning and deactivating; stored in the audit log). */

/** Supervisor profile fields; the work mobile (any country) is normalized to E.164 with `phoneCountry`. */
const profileShape = {
  name: nameSchema,
  workPhone: z.string({ error: "phone_invalid" }).max(32, { error: "phone_invalid" }),
  phoneCountry: phoneCountrySchema("JO"),
  whatsapp: checkbox.default(false),
  titleAr: titleSchema.default(null),
  titleEn: titleSchema.default(null),
};

export const supervisorCreateSchema = withPhone(z.object({ ...profileShape, email: emailSchema }), "workPhone", "phoneCountry");
export type SupervisorCreateInput = z.infer<typeof supervisorCreateSchema>;

export const supervisorUpdateSchema = withPhone(z.object(profileShape), "workPhone", "phoneCountry");
export type SupervisorUpdateInput = z.infer<typeof supervisorUpdateSchema>;

const idSchema = idParamSchema;

export const scopesSchema = z.object({
  areaIds: z.array(idSchema, { error: "area_invalid" }).max(500, { error: "area_invalid" }).transform((ids) => [...new Set(ids)].sort((a, b) => a - b)),
});
export type ScopesInput = z.infer<typeof scopesSchema>;

export const supervisorActiveSchema = z.object({ active: checkbox, reason: reasonSchema });


// ── Supervisor availability (SPEC §4.2 B) ───────────────────────────────────

const dateSchema = z.string({ error: "date_invalid" }).regex(/^\d{4}-\d{2}-\d{2}$/, { error: "date_invalid" }).refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), { error: "date_invalid" });

/** Leave: first and last day (inclusive, Jordan time) and the backup supervisor. */
export const leaveSchema = z
  .object({
    startsOn: dateSchema,
    endsOn: dateSchema,
    backupId: z.coerce.number({ error: "backup_invalid" }).int({ error: "backup_invalid" }).positive({ error: "backup_invalid" }).max(2_147_483_647, { error: "backup_invalid" }),
  })
  .superRefine((v, ctx) => {
    if (v.endsOn < v.startsOn) ctx.addIssue({ code: "custom", path: ["endsOn"], message: "date_invalid" });
  });
export type LeaveInput = z.infer<typeof leaveSchema>;

/** The workload cap (open listings) of one supervisor. */
export const capacitySchema = z.object({
  maxOpenListings: z.coerce.number({ error: "capacity_invalid" }).int({ error: "capacity_invalid" }).min(1, { error: "capacity_invalid" }).max(100_000, { error: "capacity_invalid" }),
});

// ── Moderation (SPEC §4.2, §9) ──────────────────────────────────────────────

/**
 * GET /backoffice/listings: which queue, an assignee filter (super_admin) and the page.
 * `status`: `pending` (the moderation queue, default) or `open` (every open listing assigned to me:
 * a personal workload view, so only with `queue=mine` and no supervisor filter).
 */
export const queueQuerySchema = z
  .object({
    queue: z.enum(["mine", "all", "unassigned"]).optional(),
    status: z.enum(["pending", "open"]).default("pending"),
    supervisor: z.preprocess(emptyToNull, idSchema.nullable()).optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    /** The detailed-review list (SPEC §40.1a): only listings with an open `duplicate_match` flag. */
    flag: z.enum(["duplicate_match"]).optional(),
  })
  .refine((v) => v.status === "pending" || (v.queue === "mine" && !v.supervisor), { path: ["status"], message: "invalid_input" });

const decisionReasonSchema = z
  .string({ error: "reason_required" })
  .trim()
  .min(1, { error: "reason_required" })
  .max(MODERATION_REASON_MAX, { error: "reason_required" });
/** Optional note for the next reviewer (staff only, kept in the audit log). */
const noteSchema = z.preprocess(emptyToNull, z.string().trim().max(MODERATION_REASON_MAX, { error: "invalid_input" }).nullable()).default(null);

export const approveSchema = z.object({
  confirmLocation: checkbox.default(false),
  confirmContactDetails: checkbox.default(false),
  /** The agent's office licence is in its grace period or past it (SPEC §3): the reviewer confirms the renewal first. */
  confirmLicenseRenewal: checkbox.default(false),
  /** An open danger risk flag (SPEC §31.3): the reviewer confirms with a note (audited; the flag is resolved with it). */
  confirmDanger: checkbox.default(false),
  dangerNote: noteSchema,
  note: noteSchema,
});
/**
 * Correct (or confirm) a listing's property type and land zoning (SPEC §4.1): listings migrated to the taxonomy are
 * flagged for the reviewer. Land needs a zoning.
 */
export const typeCorrectionSchema = z
  .object({
    propertyType: z.enum(PROPERTY_TYPES, { error: "invalid_input" }),
    landZoning: z.preprocess(emptyToNull, z.enum(LAND_ZONINGS, { error: "invalid_input" }).nullable()).default(null),
  })
  .refine((v) => v.propertyType !== "land" || v.landZoning !== null, { path: ["landZoning"], error: "fields_required" });
export type TypeCorrectionInput = z.infer<typeof typeCorrectionSchema>;

export const rejectSchema = z.object({ reason: decisionReasonSchema, note: noteSchema });
export const returnSchema = z.object({
  reason: decisionReasonSchema,
  fields: z
    .preprocess((v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]), z.array(z.enum(RETURN_FIELD_KEYS, { error: "fields_required" })))
    .refine((f) => f.length > 0, { error: "fields_required" })
    .transform((f) => [...new Set(f)]),
  note: noteSchema,
});
export type ReturnInput = z.infer<typeof returnSchema>;

/** The duplicate-match screen's same-lister link (SPEC §40.1a): the listing whose property this one joins, and a reason. */
export const matchLinkSchema = z.object({
  targetListingId: z.coerce.number({ error: "invalid_input" }).int({ error: "invalid_input" }).min(1, { error: "invalid_input" }).max(2_147_483_647, { error: "invalid_input" }),
  reason: z.string({ error: "reason_required" }).trim().min(1, { error: "reason_required" }).max(MODERATION_REASON_MAX, { error: "reason_required" }),
});
// ── Milestone 7d: country settings, DLS checks, staff edits, bulk approve, price proposals ──

const int = (min: number, max: number) =>
  z.coerce.number({ error: "invalid_input" }).int({ error: "invalid_input" }).min(min, { error: "invalid_input" }).max(max, { error: "invalid_input" });
const decimal = (min: number, max: number) => z.coerce.number({ error: "invalid_input" }).finite({ error: "invalid_input" }).min(min, { error: "invalid_input" }).max(max, { error: "invalid_input" });

/** Country settings (SPEC §9): ranges match the database CHECKs. */
export const countrySettingsSchema = z.object({
  reviewDeadlineHours: int(1, 720),
  licenseGraceDays: int(0, 180),
  defaultMaxOpenListings: int(1, 1000),
  dlsAreaTolerancePct: decimal(0, 100).refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, { error: "invalid_input" }),
  dlsPinDistanceM: int(10, 5000),
  // The approximate match of the match check (SPEC §40.1a).
  matchSizeTolerancePct: decimal(0, 50).refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, { error: "invalid_input" }),
  matchDistanceM: int(5, 500),
});
export type CountrySettingsInput = z.infer<typeof countrySettingsSchema>;

/** A DLS check copied by hand from maps.dls.gov.jo (SPEC §2.4): administrative price per m², DLS computed area, parcel point. */
export const dlsCheckSchema = z.object({
  adminPricePerSqm: decimal(0, 1_000_000),
  dlsAreaSqm: decimal(0.01, 100_000_000),
  lng: decimal(-180, 180),
  lat: decimal(-90, 90),
  note: z.preprocess(emptyToNull, z.string().trim().max(MODERATION_REASON_MAX, { error: "invalid_input" }).nullable()).default(null),
});
export type DlsCheckFormInput = z.infer<typeof dlsCheckSchema>;

/** Bulk approve: at most 50 listings per request. */
export const bulkApproveSchema = z.object({ ids: z.array(int(1, 2_147_483_647), { error: "invalid_input" }).min(1, { error: "invalid_input" }).max(50, { error: "invalid_input" }) });

/** A price proposal for a published listing (the lister accepts or declines it). */
export const priceProposalSchema = z.object({
  price: z.coerce.number({ error: "price_invalid" }).finite({ error: "price_invalid" }).positive({ error: "price_invalid" }).max(100_000_000_000, { error: "price_invalid" }),
  reason: decisionReasonSchema,
});
