import { z } from "zod";
import { AGENT_REQUEST_FIELDS, APPLICANT_TYPES, MODERATION_REASON_MAX } from "../../../kernel/shared";
import { toWesternDigits } from "../../../kernel/shared";
import { phoneCountrySchema, withPhone } from "../../../kernel/shared";

/**
 * Agent registration and office licence renewal (SPEC §3, milestone 7c), shared by
 * `/api/v1/my/agent-application`, `/api/v1/backoffice/agent-applications` and the page
 * actions. Error messages are codes translated with `agents.errors.<code>`.
 */

export const AGENT_ERROR_CODES = [
  "invalid_input",
  "forbidden",
  "not_found",
  "applicant_type_invalid",
  "company_name_invalid",
  "license_number_invalid",
  "commercial_registration_invalid",
  "commercial_registration_required",
  "date_invalid",
  "phone_invalid",
  "area_invalid",
  "license_expiry_past",
  "license_expiry_not_later",
  "license_document_required",
  "commercial_registration_document_required",
  "too_many_documents",
  "document_unsupported",
  "document_too_large",
  "document_invalid",
  "upload_too_large",
  "application_open",
  "renewal_open",
  "application_rate_limited",
  "not_editable",
  "requested_unchanged",
  "rate_limited",
  // Staff decisions
  "reason_required",
  "fields_required",
  "not_reviewable",
  "not_assignee",
  "own_application",
  "confirm_license_checked",
  "company_invalid",
  "license_taken",
  "license_mismatch",
  "invalid_assignee",
  "already_in_state",
  // Linking the applicant to an existing organization goes through the add-member action (SPEC §3.1).
  "member_elsewhere",
  "broker_single_member",
  "subscription_limit_reached",
  "user_not_eligible",
] as const;
export type AgentErrorCode = (typeof AGENT_ERROR_CODES)[number];

export const AGENT_ERROR_STATUS: Record<AgentErrorCode, number> = {
  invalid_input: 400,
  forbidden: 403,
  not_found: 404,
  applicant_type_invalid: 400,
  company_name_invalid: 400,
  license_number_invalid: 400,
  commercial_registration_invalid: 400,
  commercial_registration_required: 400,
  date_invalid: 400,
  phone_invalid: 400,
  area_invalid: 400,
  license_expiry_past: 400,
  license_expiry_not_later: 400,
  license_document_required: 400,
  commercial_registration_document_required: 400,
  too_many_documents: 400,
  document_unsupported: 415,
  document_too_large: 413,
  document_invalid: 400,
  upload_too_large: 413,
  application_open: 409,
  renewal_open: 409,
  application_rate_limited: 429,
  not_editable: 409,
  requested_unchanged: 400,
  rate_limited: 429,
  reason_required: 400,
  fields_required: 400,
  not_reviewable: 409,
  not_assignee: 403,
  own_application: 403,
  confirm_license_checked: 409,
  company_invalid: 400,
  license_taken: 409,
  license_mismatch: 409,
  invalid_assignee: 400,
  already_in_state: 409,
  member_elsewhere: 409,
  broker_single_member: 409,
  subscription_limit_reached: 409,
  user_not_eligible: 409,
};

const emptyToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const checkbox = z.preprocess((v) => v === true || v === "on" || v === "true", z.boolean());
const idSchema = (error: string) => z.coerce.number({ error }).int({ error }).positive({ error }).max(2_147_483_647, { error });

/** Licence and registration numbers: Western digits, upper case, single spaces; letters, digits, `/`, `-` and spaces. */
const officialNumber = (error: string) =>
  z.preprocess(
    (v) => (typeof v === "string" ? toWesternDigits(v).trim().replace(/\s+/g, " ").toUpperCase() : v),
    z.string({ error }).regex(/^[0-9A-Z][0-9A-Z/ -]{0,39}$/, { error }),
  );

export const licenseNumberSchema = officialNumber("license_number_invalid");
const crNumberSchema = z.preprocess(emptyToNull, officialNumber("commercial_registration_invalid").nullable());

export const agentDateSchema = z
  .string({ error: "date_invalid" })
  .regex(/^\d{4}-\d{2}-\d{2}$/, { error: "date_invalid" })
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v), { error: "date_invalid" });

const companyNameAr = z.string({ error: "company_name_invalid" }).trim().min(2, { error: "company_name_invalid" }).max(120, { error: "company_name_invalid" });
const companyNameEn = z.preprocess(emptyToNull, z.string({ error: "company_name_invalid" }).trim().min(2, { error: "company_name_invalid" }).max(120, { error: "company_name_invalid" }).nullable());

/** The office's contact mobile (any country; the phone country defaults to Jordan), output as E.164 by `withPhone`. */
const contactPhone = z.string({ error: "phone_invalid" }).max(32, { error: "phone_invalid" });

/** Document ids to remove (answering a request for more information). */
const idList = z
  .preprocess((v) => (v === undefined || v === null || v === "" ? [] : Array.isArray(v) ? v : [v]), z.array(idSchema("invalid_input")).max(20, { error: "invalid_input" }))
  .transform((ids) => [...new Set(ids)]);

const applicationShape = {
  applicantType: z.enum(APPLICANT_TYPES, { error: "applicant_type_invalid" }),
  companyNameAr,
  companyNameEn: companyNameEn.default(null),
  licenseNumber: licenseNumberSchema,
  licenseExpiresOn: agentDateSchema,
  commercialRegistrationNumber: crNumberSchema.default(null),
  contactPhone,
  phoneCountry: phoneCountrySchema("JO"),
  officeAreaId: idSchema("area_invalid"),
};

/** The commercial registration number is required for a company office (optional for an individual agent's own office). */
const crRule = (v: { applicantType: string; commercialRegistrationNumber: string | null }, ctx: z.RefinementCtx) => {
  if (v.applicantType === "company" && !v.commercialRegistrationNumber) {
    ctx.addIssue({ code: "custom", path: ["commercialRegistrationNumber"], message: "commercial_registration_required" });
  }
};

/** Registration as an agent (the files come separately, per kind). */
export const agentApplicationSchema = withPhone(z.object(applicationShape), "contactPhone", "phoneCountry").superRefine(crRule);
export type AgentApplicationInput = z.infer<typeof agentApplicationSchema>;

/** Answering "request more information": the same fields (edited in place) plus files to remove. */
export const agentAnswerSchema = withPhone(z.object({ ...applicationShape, removeDocuments: idList }), "contactPhone", "phoneCountry").superRefine(crRule);
export type AgentAnswerInput = z.infer<typeof agentAnswerSchema>;

/** A renewed office licence (the agent's company); the office area only when the company has none recorded. */
export const licenseRenewalSchema = z.object({
  licenseNumber: licenseNumberSchema,
  licenseExpiresOn: agentDateSchema,
  commercialRegistrationNumber: crNumberSchema.default(null),
  officeAreaId: z.preprocess(emptyToNull, idSchema("area_invalid").nullable()).default(null),
});
export type LicenseRenewalInput = z.infer<typeof licenseRenewalSchema>;

/** Answering a request on a renewal: the renewal fields plus files to remove. */
export const renewalAnswerSchema = licenseRenewalSchema.extend({ removeDocuments: idList });
export type RenewalAnswerInput = z.infer<typeof renewalAnswerSchema>;

// ── Staff (back office) ────────────────────────────────────────────────────

export const agentQueueQuerySchema = z.object({
  queue: z.enum(["mine", "all", "unassigned"]).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

const decisionReason = z.string({ error: "reason_required" }).trim().min(1, { error: "reason_required" }).max(MODERATION_REASON_MAX, { error: "reason_required" });
const note = z.preprocess(emptyToNull, z.string().trim().max(MODERATION_REASON_MAX, { error: "invalid_input" }).nullable()).default(null);

/**
 * Approve: the reviewer confirms the licence was checked against DLS (manually; there is no API).
 * A registration creates a new company from the application, or links an existing one.
 */
export const agentApproveSchema = z
  .object({
    confirmLicenseChecked: checkbox.default(false),
    companyMode: z.enum(["new", "link"], { error: "company_invalid" }).default("new"),
    companyId: z.preprocess(emptyToNull, idSchema("company_invalid").nullable()).default(null),
    note,
  })
  .superRefine((v, ctx) => {
    if (v.companyMode === "link" && !v.companyId) ctx.addIssue({ code: "custom", path: ["companyId"], message: "company_invalid" });
  });
export type AgentApproveInput = z.infer<typeof agentApproveSchema>;

export const agentRejectSchema = z.object({ reason: decisionReason, note });

export const agentRequestInfoSchema = z.object({
  reason: decisionReason,
  fields: z
    .preprocess((v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]), z.array(z.enum(AGENT_REQUEST_FIELDS, { error: "fields_required" })))
    .refine((f) => f.length > 0, { error: "fields_required" })
    .transform((f) => AGENT_REQUEST_FIELDS.filter((k) => f.includes(k))),
  note,
});
export type AgentRequestInfoInput = z.infer<typeof agentRequestInfoSchema>;

/** First error code per field from a failed parse (unknown messages → `invalid_input`). */
export function agentIssueCodes(error: z.ZodError): Record<string, AgentErrorCode> {
  const out: Record<string, AgentErrorCode> = {};
  for (const issue of error.issues) {
    const field = String(issue.path[0] ?? "form");
    if (!out[field]) out[field] = (AGENT_ERROR_CODES as readonly string[]).includes(issue.message) ? (issue.message as AgentErrorCode) : "invalid_input";
  }
  return out;
}
