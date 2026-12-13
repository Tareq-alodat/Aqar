import { randomBytes } from "node:crypto";
import type { Knex } from "knex";
import {
  AGENT_REQUEST_FIELDS,
  AGENT_REVIEW_DEADLINE_HOURS,
  DECIDABLE_AGENT_APPLICATION_STATUSES,
  OPEN_AGENT_APPLICATION_STATUSES,
  type AgentApplicationKind,
  type AgentApplicationStatus,
  type AgentDocumentKind,
  type AgentDocumentType,
  type AgentRequestField,
  type ApplicantType,
} from "../../../../app/kernel/shared";
import { licenseStatus, todayIn, type LicenseStatus, type OrganizationKind } from "../../../../app/modules/organizations/shared";
import type { AgentApproveInput, AgentRequestInfoInput } from "../../../../app/modules/organizations/shared";
import type { Secrets } from "../../../kernel";
import { activeDocuments, AgentError, APP_COLUMNS, applicationFingerprints, RENEWAL_REQUEST_FIELDS, type AgentContext, type AgentDeps } from "./agentService";
import { recordAudit, recordStatusChange } from "../../../kernel";
import { decrypt } from "../../../kernel";
import { organizationLicense, organizationLicenses } from "./licenseService";
import { addMember, OrganizationError } from "./membershipService";
import { notify, type NotificationKind } from "../../../kernel";
import { staffDirectory, userDirectory, whereAreaInScope, type Actor, type AssignableSupervisor, type AuditScopeProvider } from "../../../kernel";

/**
 * Agent registrations and licence renewals, staff side (SPEC §3, §9, milestone 7c).
 * Scope comes from `scopeService` (the office area): an application outside the actor's scope is
 * not found. Only the assignee or the super_admin decides, never on their own application. Each
 * decision updates the application, writes `status_history` and `audit_log` and notifies the
 * applicant in one transaction. Personal and licence data reach staff only (`private, no-store`);
 * the contact phone and every document view are audited.
 */

type Db = Knex | Knex.Transaction;

const isStaff = (actor: Actor) => actor.role === "super_admin" || actor.role === "supervisor";
const OPEN = [...OPEN_AGENT_APPLICATION_STATUSES];
const DECIDABLE = [...DECIDABLE_AGENT_APPLICATION_STATUSES] as string[];
const clean = (v: string | null | undefined) => (typeof v === "string" && v.trim() ? v.trim() : null);

export type AgentQueue = "mine" | "all" | "unassigned";

export interface AgentQueueItem {
  id: number;
  kind: AgentApplicationKind;
  status: AgentApplicationStatus;
  applicantType: ApplicantType;
  companyNameAr: string;
  companyNameEn: string | null;
  applicant: string;
  areaAr: string;
  areaEn: string;
  assignee: { id: number; name: string } | null;
  waitingSince: string;
  waitingHours: number;
  overdue: boolean;
  answered: boolean;
}

const PAGE_SIZE = 20;

function scoped(db: Db, actor: Actor) {
  if (!isStaff(actor)) throw new AgentError("not_found");
  return whereAreaInScope(db("agent_applications as a"), actor, "a.office_admin_area_id");
}

/** Open applications, oldest first: the actor's own, all they may see, or the unassigned queue (super_admin). */
export async function listAgentQueue(db: Db, actor: Actor, opts: { queue?: AgentQueue; page?: number; now?: Date } = {}) {
  const queue: AgentQueue = opts.queue ?? (actor.role === "super_admin" ? "all" : "mine");
  if (queue === "unassigned" && actor.role !== "super_admin") throw new AgentError("forbidden");
  const page = Math.max(1, opts.page ?? 1);
  const now = opts.now ?? new Date();
  const base = () => {
    const q = scoped(db, actor).whereIn("a.status", OPEN);
    if (queue === "mine") q.where("a.assigned_supervisor_id", actor.id);
    if (queue === "unassigned") q.whereNull("a.assigned_supervisor_id");
    return q;
  };
  const [rows, total] = await Promise.all([
    base()
      .join("users as u", "u.id", "a.user_id")
      .join("admin_areas as ar", "ar.id", "a.office_admin_area_id")
      .leftJoin("users as s", "s.id", "a.assigned_supervisor_id")
      .orderBy("a.review_started_at")
      .orderBy("a.id")
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE)
      .select(
        "a.id",
        "a.kind",
        "a.status",
        "a.applicant_type",
        "a.company_name_ar",
        "a.company_name_en",
        "a.review_started_at",
        "a.answered_at",
        "u.name as applicant",
        "ar.name_ar as area_ar",
        "ar.name_en as area_en",
        "s.id as assignee_id",
        "s.name as assignee_name",
      ),
    base().count({ n: "*" }).first(),
  ]);
  const items: AgentQueueItem[] = rows.map((r: Record<string, unknown>) => {
    const since = new Date(r.review_started_at as Date);
    const hours = Math.max(0, (now.getTime() - since.getTime()) / 3_600_000);
    const status = r.status as AgentApplicationStatus;
    return {
      id: r.id as number,
      kind: r.kind as AgentApplicationKind,
      status,
      applicantType: r.applicant_type as ApplicantType,
      companyNameAr: r.company_name_ar as string,
      companyNameEn: r.company_name_en as string | null,
      applicant: r.applicant as string,
      areaAr: r.area_ar as string,
      areaEn: r.area_en as string,
      assignee: r.assignee_id ? { id: r.assignee_id as number, name: r.assignee_name as string } : null,
      waitingSince: since.toISOString(),
      waitingHours: Math.floor(hours),
      // Waiting for the applicant is not overdue (SPEC §26: 48 h for registrations under review).
      overdue: status !== "info_requested" && hours >= AGENT_REVIEW_DEADLINE_HOURS,
      answered: status !== "info_requested" && r.answered_at !== null,
    };
  });
  return { queue, items, total: Number(total?.n ?? 0), page, pageSize: PAGE_SIZE };
}

/** Counts for the navigation and the back-office home: waiting for a decision (not for the applicant). */
export async function agentQueueCounts(db: Db, actor: Actor): Promise<{ mine: number; all: number; unassigned: number | null }> {
  const count = async (q: Knex.QueryBuilder) => Number((await q.count({ n: "*" }).first())?.n ?? 0);
  const waiting = () => scoped(db, actor).whereIn("a.status", DECIDABLE);
  return {
    mine: await count(waiting().where("a.assigned_supervisor_id", actor.id)),
    all: await count(waiting()),
    unassigned: actor.role === "super_admin" ? await count(waiting().whereNull("a.assigned_supervisor_id")) : null,
  };
}

// ── Review screen ───────────────────────────────────────────────────────────

export type AgentBlocked = "own_application" | "not_assignee" | "not_reviewable" | null;

export interface AgentHistoryEntry {
  at: string;
  actor: string | null;
  kind: "status" | "assignment" | "request" | "note" | "answer";
  from?: string | null;
  to?: string | null;
  reason?: string | null;
  fields?: string[];
  note?: string | null;
  assigneeFrom?: string | null;
  assigneeTo?: string | null;
}

export interface AgentReviewView {
  id: number;
  kind: AgentApplicationKind;
  status: AgentApplicationStatus;
  applicantType: ApplicantType;
  companyNameAr: string;
  companyNameEn: string | null;
  licenseNumber: string;
  licenseExpiresOn: string;
  /** The submitted licence on today's date (an expired one can't be approved). */
  license: LicenseStatus;
  commercialRegistrationNumber: string | null;
  officeArea: { id: number; nameAr: string; nameEn: string; path: Array<{ nameAr: string; nameEn: string }> };
  applicant: { id: number; name: string; role: string; memberSince: string };
  hasContactPhone: boolean;
  documents: Array<{ id: number; kind: AgentDocumentKind; contentType: AgentDocumentType; byteSize: number; uploadedAt: string; removedAt: string | null }>;
  statusReason: string | null;
  requestedFields: AgentRequestField[];
  /** Fields a reviewer can ask about for this kind of application. */
  requestableFields: AgentRequestField[];
  assignee: { id: number; name: string } | null;
  submittedAt: string;
  history: AgentHistoryEntry[];
  blocked: AgentBlocked;
  /** Registration: offices with the same licence number, to link instead of creating a new one. */
  companyMatches: Array<{ id: number; nameAr: string; nameEn: string | null; agents: number; license: LicenseStatus }>;
  /** Renewal: the office and its current licence. */
  company: { id: number; nameAr: string; nameEn: string | null; licenseNumber: string | null; license: LicenseStatus } | null;
  /** Super_admin only: who it can be reassigned to. */
  assignees: AssignableSupervisor[] | null;
}

interface ReviewRow {
  id: number;
  kind: AgentApplicationKind;
  user_id: number;
  organization_id: number | null;
  applicant_type: ApplicantType;
  company_name_ar: string;
  company_name_en: string | null;
  license_number: string;
  expires_on: string;
  commercial_registration_number: string | null;
  contact_phone_hash: string | null;
  office_admin_area_id: number;
  status: AgentApplicationStatus;
  status_reason: string | null;
  requested_fields: AgentRequestField[] | null;
  assigned_supervisor_id: number | null;
  submitted_at: Date;
}

async function scopedRow(db: Db, actor: Actor, id: number, lock = false): Promise<ReviewRow> {
  const q = scoped(db, actor).where("a.id", id).first(...APP_COLUMNS(db));
  if (lock) q.forUpdate();
  const row = (await q) as ReviewRow | undefined;
  if (!row) throw new AgentError("not_found");
  return row;
}

function blockedFor(actor: Actor, row: ReviewRow): AgentBlocked {
  if (actor.id === row.user_id) return "own_application";
  if (!DECIDABLE.includes(row.status)) return "not_reviewable";
  if (actor.role !== "super_admin" && row.assigned_supervisor_id !== actor.id) return "not_assignee";
  return null;
}

const AUDIT_IN_HISTORY = ["agent_application_assigned", "agent_application_reassigned", "agent_application_info_requested", "agent_application_approved", "agent_application_rejected", "agent_application_answered"];

/**
 * Everything the reviewer needs. The first time the assignee or the super_admin opens a
 * submitted application it moves to `under_review` (recorded).
 */
export async function getAgentReview(db: Knex, actor: Actor, id: number, today = todayIn()): Promise<AgentReviewView> {
  let row = await scopedRow(db, actor, id);
  if (row.status === "submitted" && actor.id !== row.user_id && (actor.role === "super_admin" || row.assigned_supervisor_id === actor.id)) {
    await db.transaction(async (trx) => {
      const n = await trx("agent_applications").where({ id, status: "submitted" }).update({ status: "under_review", updated_at: trx.fn.now() });
      if (n) await recordStatusChange(trx, { entityType: "agent_application", entityId: id, from: "submitted", to: "under_review", actorUserId: actor.id });
    });
    row = await scopedRow(db, actor, id);
  }

  const [applicant, assignee, docs, path, statusRows, auditRows, grace] = await Promise.all([
    db("users").where({ id: row.user_id }).first("id", "name", "role", "created_at"),
    row.assigned_supervisor_id ? db("users").where({ id: row.assigned_supervisor_id }).first("id", "name") : null,
    db("agent_application_documents").where({ application_id: id }).orderBy("id").select("id", "kind", "content_type", "byte_size", "uploaded_at", "removed_at"),
    db.raw<{ rows: Array<{ id: number; name_ar: string; name_en: string }> }>(
      `WITH RECURSIVE up AS (SELECT id, parent_id, name_ar, name_en, 0 AS d FROM admin_areas WHERE id = ?
        UNION ALL SELECT a.id, a.parent_id, a.name_ar, a.name_en, up.d + 1 FROM admin_areas a JOIN up ON a.id = up.parent_id)
       SELECT id, name_ar, name_en FROM up ORDER BY d DESC`,
      [row.office_admin_area_id],
    ),
    db("status_history as h").leftJoin("users as u", "u.id", "h.actor_user_id").where({ "h.entity_type": "agent_application", "h.entity_id": id }).orderBy("h.created_at").orderBy("h.id").select("h.from_status", "h.to_status", "h.reason", "h.created_at", "u.name as actor"),
    db("audit_log as l").leftJoin("users as u", "u.id", "l.actor_user_id").where({ "l.entity_type": "agent_application", "l.entity_id": id }).whereIn("l.action", AUDIT_IN_HISTORY).orderBy("l.created_at").orderBy("l.id").select("l.action", "l.before", "l.after", "l.reason", "l.created_at", "u.name as actor"),
    db.raw<{ rows: Array<{ g: number }> }>(`SELECT co.license_grace_days AS g FROM admin_areas oa JOIN countries co ON co.code = oa.country_code WHERE oa.id = ?`, [row.office_admin_area_id]),
  ]);
  const graceDays = grace.rows[0]?.g ?? 15;

  const ids = new Set<number>();
  for (const a of auditRows as Array<{ before: Record<string, unknown> | null; after: Record<string, unknown> | null }>) {
    for (const v of [a.before?.assigned_supervisor_id, a.after?.assigned_supervisor_id]) if (typeof v === "number") ids.add(v);
  }
  const names = new Map<number, string>(ids.size ? ((await db("users").whereIn("id", [...ids]).select("id", "name")) as Array<{ id: number; name: string }>).map((u) => [u.id, u.name]) : []);
  const nameOf = (v: unknown) => (typeof v === "number" ? (names.get(v) ?? null) : null);

  const history: AgentHistoryEntry[] = [
    ...(statusRows as Array<{ from_status: string | null; to_status: string; reason: string | null; created_at: Date; actor: string | null }>).map((h) => ({
      at: h.created_at.toISOString(),
      actor: h.actor,
      kind: "status" as const,
      from: h.from_status,
      to: h.to_status,
      reason: h.reason,
    })),
    ...(auditRows as Array<{ action: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null; reason: string | null; created_at: Date; actor: string | null }>).flatMap(
      (a): AgentHistoryEntry[] => {
        const at = a.created_at.toISOString();
        if (a.action === "agent_application_info_requested") return [{ at, actor: a.actor, kind: "request", fields: (a.after?.fields as string[]) ?? [], note: (a.after?.note as string | null) ?? null }];
        if (a.action === "agent_application_answered") return [{ at, actor: a.actor, kind: "answer", fields: (a.after?.fields as string[]) ?? [] }];
        if (a.action === "agent_application_approved" || a.action === "agent_application_rejected") return a.after?.note ? [{ at, actor: a.actor, kind: "note", note: a.after.note as string }] : [];
        return [{ at, actor: a.actor, kind: "assignment", reason: a.reason, assigneeFrom: nameOf(a.before?.assigned_supervisor_id), assigneeTo: nameOf(a.after?.assigned_supervisor_id) }];
      },
    ),
  ].sort((a, b) => a.at.localeCompare(b.at));

  let companyMatches: AgentReviewView["companyMatches"] = [];
  let company: AgentReviewView["company"] = null;
  if (row.kind === "registration") {
    const matches = (await db("organizations as c")
      .whereRaw("lower(c.license_number) = lower(?)", [row.license_number])
      .select("c.id", "c.name_ar", "c.name_en", db.raw("(SELECT count(*)::int FROM organization_members m WHERE m.organization_id = c.id AND m.removed_at IS NULL) AS agents"))) as Array<{ id: number; name_ar: string; name_en: string | null; agents: number }>;
    const licenses = await organizationLicenses(db, matches.map((m) => m.id), today);
    companyMatches = matches.map((m) => ({ id: m.id, nameAr: m.name_ar, nameEn: m.name_en, agents: m.agents, license: licenses.get(m.id)!.status }));
  } else if (row.organization_id) {
    const [c, license] = await Promise.all([db("organizations").where({ id: row.organization_id }).first("id", "name_ar", "name_en", "license_number"), organizationLicense(db, row.organization_id, today)]);
    if (c && license) company = { id: c.id, nameAr: c.name_ar, nameEn: c.name_en, licenseNumber: c.license_number, license: license.status };
  }

  const area = path.rows.at(-1);
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    applicantType: row.applicant_type,
    companyNameAr: row.company_name_ar,
    companyNameEn: row.company_name_en,
    licenseNumber: row.license_number,
    licenseExpiresOn: row.expires_on,
    license: licenseStatus(row.expires_on, graceDays, today),
    commercialRegistrationNumber: row.commercial_registration_number,
    officeArea: { id: row.office_admin_area_id, nameAr: area?.name_ar ?? "", nameEn: area?.name_en ?? "", path: path.rows.map((p) => ({ nameAr: p.name_ar, nameEn: p.name_en })) },
    applicant: { id: applicant.id, name: applicant.name, role: applicant.role, memberSince: (applicant.created_at as Date).toISOString() },
    hasContactPhone: row.contact_phone_hash !== null,
    documents: (docs as Array<{ id: number; kind: AgentDocumentKind; content_type: AgentDocumentType; byte_size: number; uploaded_at: Date; removed_at: Date | null }>).map((d) => ({
      id: d.id,
      kind: d.kind,
      contentType: d.content_type,
      byteSize: d.byte_size,
      uploadedAt: d.uploaded_at.toISOString(),
      removedAt: d.removed_at?.toISOString() ?? null,
    })),
    statusReason: row.status_reason,
    requestedFields: row.status === "info_requested" ? (row.requested_fields ?? []) : [],
    requestableFields: row.kind === "renewal" ? RENEWAL_REQUEST_FIELDS : [...AGENT_REQUEST_FIELDS],
    assignee: assignee ? { id: assignee.id, name: assignee.name } : null,
    submittedAt: row.submitted_at.toISOString(),
    history,
    blocked: blockedFor(actor, row),
    companyMatches,
    company,
    assignees: actor.role === "super_admin" && (OPEN as string[]).includes(row.status) ? await staffDirectory().assignable(db, { kind: "application", adminAreaId: row.office_admin_area_id, applicantId: row.user_id }) : null,
  };
}


// ── Decisions ───────────────────────────────────────────────────────────────

async function decidable(trx: Knex.Transaction, actor: Actor, id: number): Promise<ReviewRow> {
  const row = await scopedRow(trx, actor, id, true);
  const blocked = blockedFor(actor, row);
  if (blocked) throw new AgentError(blocked);
  return row;
}

const display = (row: ReviewRow) => ({ applicationId: row.id, companyNameAr: row.company_name_ar, companyNameEn: row.company_name_en, applicationKind: row.kind });

const decisionKind = (row: ReviewRow, decision: "approved" | "rejected" | "info_requested"): NotificationKind =>
  row.kind === "renewal"
    ? (`license_renewal_${decision}` as NotificationKind)
    : (`agent_application_${decision}` as NotificationKind);

/** A URL-safe slug for a new company: its English name, else `office-<n>`; unique. */
async function companySlug(trx: Knex.Transaction, nameEn: string | null): Promise<string> {
  const base =
    (nameEn ?? "")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50)
      .replace(/-+$/g, "") || `office-${randomBytes(3).toString("hex")}`;
  for (let i = 1; i < 100; i++) {
    const slug = i === 1 ? base : `${base}-${i}`;
    if (!(await trx("organizations").where({ slug }).first("id"))) return slug;
  }
  return `${base}-${randomBytes(4).toString("hex")}`;
}

/** Copies the approved application's logo to public storage (re-encoded WebP), returning its URL. */
async function publishLogo(deps: AgentDeps, trx: Knex.Transaction, applicationId: number, companyId: number): Promise<string | null> {
  const logo = (await activeDocuments(trx, applicationId)).find((d) => d.kind === "logo");
  if (!logo) return null;
  const data = await deps.files.get(logo.storageKey);
  return deps.publicStorage.put(`companies/${companyId}/logo-${randomBytes(8).toString("hex")}.webp`, data, "image/webp");
}

/** The add-member refusals, as the registration review reports them (SPEC §3.1). */
const LINK_ERRORS: Partial<Record<OrganizationError["code"], AgentError["code"]>> = {
  not_found: "company_invalid",
  user_not_found: "not_reviewable",
  user_not_eligible: "user_not_eligible",
  already_member: "already_in_state",
  member_elsewhere: "member_elsewhere",
  broker_single_member: "broker_single_member",
  subscription_limit_reached: "subscription_limit_reached",
};

/**
 * Approve (SPEC §3, §3.1). The reviewer confirms the licence was checked against DLS (recorded as who verified it
 * and when). A registration creates a new organization from the application (verified) with the applicant as its
 * first member, or links the applicant to the existing organization with the same licence number. Both go through
 * the add-member action (`membershipService.addMember`: scope, one membership, seats, history and audit), which makes
 * the applicant an `agent` (signed out once). A renewal updates the organization's licence, which ends the
 * reminders and any submission block.
 */
export async function approveAgentApplication(deps: AgentDeps, actor: Actor, id: number, input: AgentApproveInput, ctx: AgentContext = {}): Promise<{ organizationId: number }> {
  if (!input.confirmLicenseChecked) throw new AgentError("confirm_license_checked");
  const today = todayIn(undefined, deps.now?.());
  return deps.db.transaction(async (trx) => {
    const row = await decidable(trx, actor, id);
    if (row.expires_on < today) throw new AgentError("license_expiry_past");
    const note = clean(input.note);
    let organizationId: number;

    if (row.kind === "registration") {
      const user = await userDirectory().account(trx, row.user_id, true);
      if (!user || user.role !== "owner" || user.status !== "active") throw new AgentError("not_reviewable");
      if (input.companyMode === "new") {
        const taken = await trx("organizations").whereRaw("lower(license_number) = lower(?)", [row.license_number]).first("id");
        if (taken) throw new AgentError("license_taken");
        const [c] = await trx("organizations")
          .insert({
            name_ar: row.company_name_ar,
            name_en: row.company_name_en,
            slug: await companySlug(trx, row.company_name_en),
            // An individual agent's own office is an `office` organization (SPEC §3.1).
            kind: row.applicant_type === "company" ? "company" : "office",
            license_number: row.license_number,
            license_expires_on: row.expires_on,
            commercial_registration_number: row.commercial_registration_number,
            office_admin_area_id: row.office_admin_area_id,
            license_verified_by: actor.id,
            license_verified_at: trx.fn.now(),
            is_verified: true,
            verified_at: trx.fn.now(),
          })
          .returning("id");
        organizationId = c.id;
        await recordAudit(trx, { actorUserId: actor.id, action: "organization_created", entityType: "organization", entityId: organizationId, after: { from_application: id, kind: row.applicant_type === "company" ? "company" : "office", verified: true }, ipHash: ctx.ipHash ?? null });
      } else {
        const c = await trx("organizations").where({ id: input.companyId! }).first("id", "license_number");
        if (!c) throw new AgentError("company_invalid");
        if (!c.license_number || c.license_number.toLowerCase() !== row.license_number.toLowerCase()) throw new AgentError("license_mismatch");
        organizationId = c.id;
      }
      const existingLogo = (await trx("organizations").where({ id: organizationId }).first("logo_url"))?.logo_url;
      if (!existingLogo) {
        const url = await publishLogo(deps, trx, id, organizationId);
        if (url) await trx("organizations").where({ id: organizationId }).update({ logo_url: url, updated_at: trx.fn.now() });
      }
      try {
        await addMember(trx, actor, organizationId, row.user_id, ctx, { notifyUser: false, viaRegistrationReview: true });
      } catch (error) {
        if (error instanceof OrganizationError) throw new AgentError(LINK_ERRORS[error.code] ?? "not_reviewable");
        throw error;
      }
    } else {
      const c = await trx("organizations").where({ id: row.organization_id! }).forUpdate().first("id", "license_number", "office_admin_area_id", trx.raw("to_char(license_expires_on, 'YYYY-MM-DD') AS expires_on"));
      if (!c) throw new AgentError("company_invalid");
      if (c.expires_on && row.expires_on <= c.expires_on) throw new AgentError("license_expiry_not_later");
      if ((c.license_number ?? "").toLowerCase() !== row.license_number.toLowerCase()) {
        const taken = await trx("organizations").whereRaw("lower(license_number) = lower(?)", [row.license_number]).whereNot({ id: c.id }).first("id");
        if (taken) throw new AgentError("license_taken");
      }
      organizationId = c.id;
      await trx("organizations")
        .where({ id: c.id })
        .update({
          license_number: row.license_number,
          license_expires_on: row.expires_on,
          ...(row.commercial_registration_number ? { commercial_registration_number: row.commercial_registration_number } : {}),
          office_admin_area_id: c.office_admin_area_id ?? row.office_admin_area_id,
          license_verified_by: actor.id,
          license_verified_at: trx.fn.now(),
          license_reminded_on: null,
          updated_at: trx.fn.now(),
        });
      await recordAudit(trx, {
        actorUserId: actor.id,
        action: "organization_license_renewed",
        entityType: "organization",
        entityId: c.id,
        before: { license_expires_on: c.expires_on },
        after: { license_expires_on: row.expires_on, from_application: id },
        ipHash: ctx.ipHash ?? null,
      });
    }

    await trx("agent_applications").where({ id }).update({ status: "approved", organization_id: organizationId, status_reason: null, decided_by: actor.id, decided_at: trx.fn.now(), updated_at: trx.fn.now() });
    await recordStatusChange(trx, { entityType: "agent_application", entityId: id, from: row.status, to: "approved", actorUserId: actor.id });
    await recordAudit(trx, {
      actorUserId: actor.id,
      action: "agent_application_approved",
      entityType: "agent_application",
      entityId: id,
      before: { status: row.status },
      after: { status: "approved", organization_id: organizationId, ...(row.kind === "registration" ? { company_mode: input.companyMode } : {}), license_checked: true, ...(note ? { note } : {}) },
      ipHash: ctx.ipHash ?? null,
    });
    await notify(trx, row.user_id, decisionKind(row, "approved"), { type: "agent_application", id }, display(row));
    return { organizationId };
  });
}

/** Reject with a reason shown to the applicant (SPEC §3). They may apply again. */
export async function rejectAgentApplication(db: Knex, actor: Actor, id: number, input: { reason: string; note?: string | null }, ctx: AgentContext = {}): Promise<void> {
  const reason = clean(input.reason);
  if (!reason) throw new AgentError("reason_required");
  await db.transaction(async (trx) => {
    const row = await decidable(trx, actor, id);
    await trx("agent_applications").where({ id }).update({ status: "rejected", status_reason: reason, decided_by: actor.id, decided_at: trx.fn.now(), updated_at: trx.fn.now() });
    await recordStatusChange(trx, { entityType: "agent_application", entityId: id, from: row.status, to: "rejected", actorUserId: actor.id, reason });
    const note = clean(input.note);
    await recordAudit(trx, { actorUserId: actor.id, action: "agent_application_rejected", entityType: "agent_application", entityId: id, before: { status: row.status }, after: { status: "rejected", ...(note ? { note } : {}) }, reason, ipHash: ctx.ipHash ?? null });
    await notify(trx, row.user_id, decisionKind(row, "rejected"), { type: "agent_application", id }, { ...display(row), reason });
  });
}

/**
 * Request more information (SPEC §3): a message and the items to change. Their fingerprints are
 * stored so the answer must change them; the review clock stops until the applicant answers.
 */
export async function requestAgentInfo(db: Knex, actor: Actor, id: number, input: AgentRequestInfoInput, ctx: AgentContext = {}): Promise<void> {
  const reason = clean(input.reason);
  if (!reason) throw new AgentError("reason_required");
  await db.transaction(async (trx) => {
    const row = await decidable(trx, actor, id);
    const allowed: readonly AgentRequestField[] = row.kind === "renewal" ? RENEWAL_REQUEST_FIELDS : AGENT_REQUEST_FIELDS;
    const fields = input.fields.filter((f) => allowed.includes(f));
    if (!fields.length) throw new AgentError("fields_required");
    const all = applicationFingerprints(row, await activeDocuments(trx, id));
    const snapshot = Object.fromEntries(fields.map((f) => [f, all[f]]));
    await trx("agent_applications")
      .where({ id })
      .update({ status: "info_requested", status_reason: reason, requested_fields: fields, requested_snapshot: JSON.stringify(snapshot), updated_at: trx.fn.now() });
    await recordStatusChange(trx, { entityType: "agent_application", entityId: id, from: row.status, to: "info_requested", actorUserId: actor.id, reason });
    const note = clean(input.note);
    await recordAudit(trx, {
      actorUserId: actor.id,
      action: "agent_application_info_requested",
      entityType: "agent_application",
      entityId: id,
      before: { status: row.status },
      after: { status: "info_requested", fields, ...(note ? { note } : {}) },
      reason,
      ipHash: ctx.ipHash ?? null,
    });
    await notify(trx, row.user_id, decisionKind(row, "info_requested"), { type: "agent_application", id }, { ...display(row), reason, fields });
  });
}

/** Reassign (super_admin) with a reason: to a supervisor who can take it (scope, active, not on leave), or the queue. */
export async function reassignAgentApplication(db: Knex, actor: Actor, id: number, input: { supervisorId: number | null; reason: string }, ctx: AgentContext = {}): Promise<void> {
  if (actor.role !== "super_admin") throw new AgentError("forbidden");
  const reason = clean(input.reason);
  if (!reason) throw new AgentError("reason_required");
  await db.transaction(async (trx) => {
    const row = await scopedRow(trx, actor, id, true);
    if (!(OPEN as string[]).includes(row.status)) throw new AgentError("not_reviewable");
    if (row.assigned_supervisor_id === input.supervisorId) throw new AgentError("already_in_state");
    if (input.supervisorId !== null && !(await staffDirectory().canTake(trx, input.supervisorId, { kind: "application", adminAreaId: row.office_admin_area_id, applicantId: row.user_id }))) throw new AgentError("invalid_assignee");
    await trx("agent_applications")
      .where({ id })
      .update({ assigned_supervisor_id: input.supervisorId, assigned_at: input.supervisorId === null ? null : trx.fn.now(), updated_at: trx.fn.now() });
    await recordAudit(trx, {
      actorUserId: actor.id,
      action: "agent_application_reassigned",
      entityType: "agent_application",
      entityId: id,
      before: { assigned_supervisor_id: row.assigned_supervisor_id },
      after: { assigned_supervisor_id: input.supervisorId },
      reason,
      ipHash: ctx.ipHash ?? null,
    });
    if (input.supervisorId !== null) await notify(trx, input.supervisorId, "agent_application_assigned", { type: "agent_application", id }, display(row));
  });
}

/** The office's contact mobile (staff in scope only; every view audited). */
export async function viewApplicationPhone(db: Knex, actor: Actor, id: number, secrets: () => Secrets, ctx: AgentContext = {}): Promise<string | null> {
  return db.transaction(async (trx) => {
    await scopedRow(trx, actor, id);
    const row = await trx("agent_applications").where({ id }).first("contact_phone_encrypted");
    if (!row?.contact_phone_encrypted) return null;
    await recordAudit(trx, { actorUserId: actor.id, action: "agent_application_contact_viewed", entityType: "agent_application", entityId: id, ipHash: ctx.ipHash ?? null });
    return decrypt(row.contact_phone_encrypted, secrets().encryptionKey);
  });
}

/** One document's bytes (staff in scope only; every view audited). Removed files stay viewable for the record. */
export async function readApplicationDocument(
  deps: AgentDeps,
  actor: Actor,
  id: number,
  documentId: number,
  ctx: AgentContext = {},
): Promise<{ data: Buffer; contentType: AgentDocumentType; kind: AgentDocumentKind }> {
  return deps.db.transaction(async (trx) => {
    await scopedRow(trx, actor, id);
    const doc = await trx("agent_application_documents").where({ id: documentId, application_id: id }).first("storage_key", "content_type", "kind");
    if (!doc) throw new AgentError("not_found");
    const data = await deps.files.get(doc.storage_key);
    await recordAudit(trx, { actorUserId: actor.id, action: "agent_document_viewed", entityType: "agent_application", entityId: id, after: { document_id: documentId, kind: doc.kind }, ipHash: ctx.ipHash ?? null });
    return { data, contentType: doc.content_type, kind: doc.kind };
  });
}

// ── Office licences ─────────────────────────────────────────────────────────

export interface CompanyLicenseItem {
  id: number;
  nameAr: string;
  nameEn: string | null;
  kind: OrganizationKind;
  areaAr: string | null;
  areaEn: string | null;
  agents: number;
  license: LicenseStatus;
  verifiedAt: string | null;
  openRenewalId: number | null;
}

/** Offices in scope (by office area; offices without one: super_admin only), soonest expiry first. */
export async function listCompanyLicenses(db: Db, actor: Actor, opts: { page?: number; today?: string } = {}) {
  if (!isStaff(actor)) throw new AgentError("not_found");
  const page = Math.max(1, opts.page ?? 1);
  const today = opts.today ?? todayIn();
  const base = () => whereAreaInScope(db("organizations as c").where("c.is_verified", true), actor, "c.office_admin_area_id");
  const [rows, total] = await Promise.all([
    base()
      .leftJoin("admin_areas as ar", "ar.id", "c.office_admin_area_id")
      .orderByRaw("c.license_expires_on ASC NULLS LAST, c.id")
      .limit(50)
      .offset((page - 1) * 50)
      .select(
        "c.id",
        "c.name_ar",
        "c.name_en",
        "c.kind",
        "ar.name_ar as area_ar",
        "ar.name_en as area_en",
        "c.license_verified_at",
        db.raw("(SELECT count(*)::int FROM organization_members m WHERE m.organization_id = c.id AND m.removed_at IS NULL) AS agents"),
        db.raw(`(SELECT aa.id FROM agent_applications aa WHERE aa.organization_id = c.id AND aa.kind = 'renewal' AND aa.status IN ('submitted', 'under_review', 'info_requested') LIMIT 1) AS open_renewal_id`),
      ),
    base().count({ n: "*" }).first(),
  ]);
  const licenses = await organizationLicenses(db, rows.map((r: { id: number }) => r.id), today);
  const items: CompanyLicenseItem[] = rows.map((r: Record<string, unknown>) => ({
    id: r.id as number,
    nameAr: r.name_ar as string,
    nameEn: r.name_en as string | null,
    kind: r.kind as OrganizationKind,
    areaAr: r.area_ar as string | null,
    areaEn: r.area_en as string | null,
    agents: r.agents as number,
    license: licenses.get(r.id as number)!.status,
    verifiedAt: r.license_verified_at ? (r.license_verified_at as Date).toISOString() : null,
    openRenewalId: (r.open_renewal_id as number | null) ?? null,
  }));
  return { items, total: Number(total?.n ?? 0), page, pageSize: 50 };
}

/** The audit browser's scope for agent applications (SPEC §9): a supervisor sees entries for applications in scope. */
export const agentAuditScope: AuditScopeProvider = {
  entityType: "agent_application",
  inScopeIds: (db, actor) => whereAreaInScope(db("agent_applications as a"), actor, "a.office_admin_area_id").select("a.id"),
};
