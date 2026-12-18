import type { Knex } from "knex";

/**
 * Append-only audit trail (`audit_log`, SPEC §9) and status history
 * (`status_history`, SPEC §26). Always written inside the caller's
 * transaction, so an action and its record are saved together or not at all.
 *
 * Personal data (names, emails, phones, passwords) is never copied into
 * `before`/`after`: such fields are recorded as `"[changed]"` only.
 */

type Db = Knex | Knex.Transaction;

export const AUDIT_ACTIONS = [
  "supervisor_created",
  "supervisor_updated",
  "supervisor_scopes_changed",
  "supervisor_activated",
  "supervisor_deactivated",
  "password_issued",
  "password_changed",
  "listing_assigned",
  "listing_reassigned",
  "listing_supervisor_chosen",
  "listing_supervisor_changed_by_lister",
  "listing_approved",
  "listing_rejected",
  "listing_returned",
  "listing_type_corrected",
  "identifier_verified",
  "listing_edited_by_staff",
  "price_proposal_created",
  "price_proposal_accepted",
  "price_proposal_declined",
  "country_settings_changed",
  "listing_resubmitted",
  "listing_contact_viewed",
  "contact_details_detected",
  "supervisor_leave_recorded",
  "supervisor_leave_cancelled",
  "supervisor_capacity_changed",
  // Agent registration and office licences (milestone 7c).
  "agent_application_submitted",
  "agent_application_answered",
  "agent_application_assigned",
  "agent_application_reassigned",
  "agent_application_approved",
  "agent_application_rejected",
  "agent_application_info_requested",
  "agent_application_contact_viewed",
  "agent_document_viewed",
  "agent_document_removed",
  "company_created",
  "company_license_renewed",
  // Organizations (milestone 7h, SPEC §3.1): entity `organization`; `company_*` above are the rows written before it.
  "organization_created",
  "organization_license_renewed",
  "org_member_added",
  "org_member_removed",
  "org_listings_reassigned",
  // An office's extra approved countries (owner decision 2026-12-18, SPEC §3.1, §7).
  "org_country_added",
  "org_country_removed",
  // Official market statistics (SPEC §40.15).
  "official_stats_imported",
  "official_stats_approved",
  "official_stats_rejected",
  "official_stats_retired",
  "official_stats_fetch_failed",
  // Listing reports ("Report a problem with this listing", SPEC §10): staff handle or dismiss a report.
  "listing_report_handled",
  "listing_report_dismissed",
  // Listing risk flags (milestone 7e-risk, SPEC §31): staff only; entity `listing`, the flag id in `after`.
  "risk_flag_raised",
  "risk_flag_updated",
  "risk_flag_resolved",
  "risk_flag_dismissed",
  // The match check (OR-0c, SPEC §40.1a): staff only; entity `listing`, property ids in before/after.
  "listing_linked_to_property",
  "listing_set_aside_for_match",
  "duplicate_match_decided",
  "property_merged",
  // Reference deals from partner offices (milestone 12a, SPEC §28.9): staff only; office or batch entity.
  "reference_office_created",
  "reference_form_downloaded",
  "reference_batch_created",
  "reference_batch_changed",
  "reference_deal_added",
  "reference_deal_changed",
  "reference_deal_removed",
  "reference_excel_imported",
  "reference_scan_uploaded",
  "reference_scan_viewed",
  "reference_batch_submitted",
  "reference_batch_returned",
  "reference_batch_approved",
  "reference_batch_partially_approved",
  "reference_batch_rolled_back",
  // Administration (milestone 7g, SPEC §2.1, §9): countries, legal settings, users, contact numbers, address fields.
  "country_activated",
  "country_deactivated",
  "country_legal_settings_changed",
  "country_tenure_options_changed",
  "address_fields_changed",
  "user_suspended",
  "user_reactivated",
  "contact_number_created",
  "contact_number_changed",
  // Feature flags (milestone 7f-flags, SPEC §32.2): entity `feature_flag`, the row id; key, level and value in before/after.
  "feature_flag_changed",
  // Development only (DEV_QUICK_LOGIN, SPEC §20): never written in production.
  "dev_quick_login",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

// `company`: audit rows written before milestone 7h (append-only); new ones use `organization`.
export type AuditEntityType =
  | "user"
  | "listing"
  | "agent_application"
  | "company"
  | "organization"
  | "country"
  | "official_stat"
  | "listing_report"
  | "contact_number"
  | "partner_office"
  | "market_transaction_batch"
  | "feature_flag";
export const AUDIT_ENTITY_TYPES = [
  "user",
  "listing",
  "agent_application",
  "company",
  "organization",
  "country",
  "official_stat",
  "listing_report",
  "contact_number",
  "partner_office",
  "market_transaction_batch",
  "feature_flag",
] as const satisfies readonly AuditEntityType[];
/** `country` and `user` from milestone 7g (activation, suspension); a country's `entity_id` is its ISO 3166 numeric code. */
export type StatusEntityType =
  | "listing"
  | "agent_application"
  | "official_stat"
  | "listing_report"
  | "country"
  | "user"
  | "listing_risk_flag"
  | "organization_member"
  | "market_transaction_batch";

export type AuditValue = string | number | boolean | null | number[] | string[];
export type AuditValues = Record<string, AuditValue>;

/** Recorded in place of a personal value (SPEC §9: "the entry records that the field changed"). */
export const CHANGED = "[changed]";

/** Field names whose values are personal data or secrets (deliberately broad: when in doubt, don't copy). Licence and registration numbers count too. */
const PERSONAL = /name|email|phone|password|e164|license_number|registration_number/i;

export function isPersonalField(key: string): boolean {
  return PERSONAL.test(key);
}

/** Copies `values`, replacing personal fields with `CHANGED`. */
export function sanitizeAuditValues(values: AuditValues | undefined): AuditValues | null {
  if (!values) return null;
  const out: AuditValues = {};
  for (const [k, v] of Object.entries(values)) out[k] = isPersonalField(k) ? CHANGED : v;
  return out;
}

export interface AuditEntry {
  actorUserId: number | null;
  action: AuditAction;
  entityType: AuditEntityType;
  entityId: number | null;
  before?: AuditValues;
  after?: AuditValues;
  reason?: string | null;
  ipHash?: string | null;
  /**
   * The values are public company details, not personal data (the country's legal settings, SPEC §2.1: "these are
   * company details"): recorded as they are, even where a key looks personal (a legal name, a licence number).
   */
  publicValues?: boolean;
}

export async function recordAudit(db: Db, entry: AuditEntry): Promise<void> {
  const before = entry.publicValues ? (entry.before ?? null) : sanitizeAuditValues(entry.before);
  const after = entry.publicValues ? (entry.after ?? null) : sanitizeAuditValues(entry.after);
  await db("audit_log").insert({
    actor_user_id: entry.actorUserId,
    action: entry.action,
    entity_type: entry.entityType,
    entity_id: entry.entityId,
    before: before ? JSON.stringify(before) : null,
    after: after ? JSON.stringify(after) : null,
    reason: entry.reason ?? null,
    ip_hash: entry.ipHash ?? null,
  });
}

export interface StatusChange {
  entityType: StatusEntityType;
  entityId: number;
  from: string | null;
  to: string;
  actorUserId: number | null;
  reason?: string | null;
}

export async function recordStatusChange(db: Db, change: StatusChange): Promise<void> {
  await db("status_history").insert({
    entity_type: change.entityType,
    entity_id: change.entityId,
    from_status: change.from,
    to_status: change.to,
    actor_user_id: change.actorUserId,
    reason: change.reason ?? null,
  });
}

export interface StatusHistoryEntry {
  from: string | null;
  to: string;
  actorUserId: number | null;
  reason: string | null;
  at: string;
}

/** The status history of one entity, newest first (the kernel's reader: modules never query `status_history`). */
export async function readStatusHistory(db: Db, entityType: StatusEntityType, entityId: number, limit = 20): Promise<StatusHistoryEntry[]> {
  const rows = await db("status_history").where({ entity_type: entityType, entity_id: entityId }).orderBy("id", "desc").limit(limit).select("from_status", "to_status", "actor_user_id", "reason", "created_at");
  return rows.map((r) => ({ from: r.from_status as string | null, to: r.to_status as string, actorUserId: r.actor_user_id as number | null, reason: r.reason as string | null, at: (r.created_at as Date).toISOString() }));
}
