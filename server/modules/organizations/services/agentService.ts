import { createHash } from "node:crypto";
import type { Knex } from "knex";
import {
  AGENT_APPLICATIONS_PER_DAY,
  AGENT_DOCUMENT_LIMITS,
  OPEN_AGENT_APPLICATION_STATUSES,
  type AgentApplicationKind,
  type AgentApplicationStatus,
  type AgentDocumentKind,
  type AgentDocumentType,
  type AgentRequestField,
  type ApplicantType,
  type Role,
} from "../../../../app/kernel/shared";
import { todayIn, type LicenseStatus, type OrganizationKind } from "../../../../app/modules/organizations/shared";
import type { AgentAnswerInput, AgentApplicationInput, AgentErrorCode, LicenseRenewalInput, RenewalAnswerInput } from "../../../../app/modules/organizations/shared";
import type { Secrets } from "../../../kernel";
import { recordAudit, recordStatusChange } from "../../../kernel";
import { protectPhone } from "../../../kernel";
import { DocumentError, prepareDocument, type PreparedDocument } from "./documentService";
import { organizationLicense } from "./licenseService";
import { activeOrganizationId } from "./membershipService";
import { notify } from "../../../kernel";
import type { PrivateStorage } from "../../../kernel";
import { staffDirectory } from "../../../kernel";
import type { Storage } from "../../../kernel";

/**
 * Agent registration and office licence renewal, applicant side (SPEC §3, milestone 7c).
 * - Registration: an owner (or someone who registered as an agent) applies with the office's
 *   details and documents; it goes to the supervisor whose scope holds the office area.
 * - Renewal: an agent submits the office's renewed DLS licence.
 * - Answering a request for more information: the requested items must change.
 * The applicant sees their own application and the decision only: never staff notes, the
 * internal history, or the documents' contents (staff only, audited).
 */

type Db = Knex | Knex.Transaction;

export interface AgentDeps {
  db: Knex;
  /** Private documents (encrypted at rest, never served by URL). */
  files: PrivateStorage;
  /** Public storage for the company logo once approved (/uploads). */
  publicStorage: Storage;
  phoneSecrets: () => Secrets;
  now?: () => Date;
}

export class AgentError extends Error {
  constructor(
    readonly code: AgentErrorCode,
    /** `requested_unchanged`: the requested items that were not changed. */
    readonly unchanged?: AgentRequestField[],
  ) {
    super(code);
  }
}

export interface AgentContext {
  ipHash?: string | null;
}

export interface UploadedFile {
  kind: AgentDocumentKind;
  data: Buffer;
}

export interface AgentDocumentView {
  id: number;
  kind: AgentDocumentKind;
  contentType: AgentDocumentType;
  byteSize: number;
  uploadedAt: string;
}

/** What the applicant sees of their own application. */
export interface MyApplicationView {
  id: number;
  kind: AgentApplicationKind;
  status: AgentApplicationStatus;
  applicantType: ApplicantType;
  companyNameAr: string;
  companyNameEn: string | null;
  licenseNumber: string;
  licenseExpiresOn: string;
  commercialRegistrationNumber: string | null;
  officeAreaId: number;
  officeArea: { nameAr: string; nameEn: string };
  hasContactPhone: boolean;
  documents: AgentDocumentView[];
  /** The rejection reason or the request for more information. */
  statusReason: string | null;
  requestedFields: AgentRequestField[];
  submittedAt: string;
  decidedAt: string | null;
}

export interface MyAgentStatus {
  role: Role;
  /** Registered as an agent: no listings until approved. */
  agentSignup: boolean;
  /** May start a registration now (an owner with no open one). */
  canApply: boolean;
  registration: MyApplicationView | null;
  company: { id: number; nameAr: string; nameEn: string | null; kind: OrganizationKind; licenseNumber: string | null; license: LicenseStatus; hasOfficeArea: boolean } | null;
  renewal: MyApplicationView | null;
  canRenew: boolean;
}

const OPEN = [...OPEN_AGENT_APPLICATION_STATUSES];
const DAY_MS = 86_400_000;

/** Request fields that apply to a renewal (the rest belong to the registration). */
export const RENEWAL_REQUEST_FIELDS: AgentRequestField[] = [
  "license_number",
  "license_expires_on",
  "commercial_registration_number",
  "office_area",
  "license_document",
  "commercial_registration_document",
  "other_documents",
];

// ── Reading ─────────────────────────────────────────────────────────────────

interface AppRow {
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
  requested_snapshot: Record<string, string> | null;
  assigned_supervisor_id: number | null;
  submitted_at: Date;
  decided_at: Date | null;
}

export const APP_COLUMNS = (db: Db, alias = "a") => [
  `${alias}.id`,
  `${alias}.kind`,
  `${alias}.user_id`,
  `${alias}.organization_id`,
  `${alias}.applicant_type`,
  `${alias}.company_name_ar`,
  `${alias}.company_name_en`,
  `${alias}.license_number`,
  db.raw(`to_char(${alias}.license_expires_on, 'YYYY-MM-DD') AS expires_on`),
  `${alias}.commercial_registration_number`,
  `${alias}.contact_phone_hash`,
  `${alias}.office_admin_area_id`,
  `${alias}.status`,
  `${alias}.status_reason`,
  `${alias}.requested_fields`,
  `${alias}.requested_snapshot`,
  `${alias}.assigned_supervisor_id`,
  `${alias}.submitted_at`,
  `${alias}.decided_at`,
];

export async function activeDocuments(db: Db, applicationId: number): Promise<Array<AgentDocumentView & { storageKey: string }>> {
  const rows = (await db("agent_application_documents")
    .where({ application_id: applicationId })
    .whereNull("removed_at")
    .orderBy("id")
    .select("id", "kind", "content_type", "byte_size", "uploaded_at", "storage_key")) as Array<{
    id: number;
    kind: AgentDocumentKind;
    content_type: AgentDocumentType;
    byte_size: number;
    uploaded_at: Date;
    storage_key: string;
  }>;
  return rows.map((r) => ({ id: r.id, kind: r.kind, contentType: r.content_type, byteSize: r.byte_size, uploadedAt: r.uploaded_at.toISOString(), storageKey: r.storage_key }));
}

async function myView(db: Db, row: AppRow): Promise<MyApplicationView> {
  const [area, docs] = await Promise.all([
    db("admin_areas").where({ id: row.office_admin_area_id }).first("name_ar", "name_en"),
    activeDocuments(db, row.id),
  ]);
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    applicantType: row.applicant_type,
    companyNameAr: row.company_name_ar,
    companyNameEn: row.company_name_en,
    licenseNumber: row.license_number,
    licenseExpiresOn: row.expires_on,
    commercialRegistrationNumber: row.commercial_registration_number,
    officeAreaId: row.office_admin_area_id,
    officeArea: { nameAr: area?.name_ar ?? "", nameEn: area?.name_en ?? "" },
    hasContactPhone: row.contact_phone_hash !== null,
    documents: docs.map(({ storageKey: _k, ...d }) => d),
    statusReason: row.status === "rejected" || row.status === "info_requested" ? row.status_reason : null,
    requestedFields: row.status === "info_requested" ? (row.requested_fields ?? []) : [],
    submittedAt: row.submitted_at.toISOString(),
    decidedAt: row.decided_at?.toISOString() ?? null,
  };
}

/** The applicant's own registration and renewal, and what they may do now. */
export async function getMyAgentStatus(db: Knex, userId: number, today = todayIn()): Promise<MyAgentStatus> {
  const user = await db("users").where({ id: userId }).first("role", "agent_signup_at");
  if (!user) throw new AgentError("not_found");
  const latest = (kind: AgentApplicationKind, extra: (q: Knex.QueryBuilder) => void) => {
    const q = db("agent_applications as a").where("a.kind", kind).orderBy("a.id", "desc").first(...APP_COLUMNS(db));
    extra(q);
    return q as unknown as Promise<AppRow | undefined>;
  };
  const registration = await latest("registration", (q) => q.where("a.user_id", userId));
  let company: MyAgentStatus["company"] = null;
  let renewal: AppRow | undefined;
  const organizationId = user.role === "agent" ? await activeOrganizationId(db, userId) : null;
  if (organizationId !== null) {
    const [c, license] = await Promise.all([
      db("organizations").where({ id: organizationId }).first("id", "name_ar", "name_en", "kind", "license_number", "office_admin_area_id"),
      organizationLicense(db, organizationId, today),
    ]);
    if (c && license) {
      company = { id: c.id, nameAr: c.name_ar, nameEn: c.name_en, kind: c.kind, licenseNumber: c.license_number, license: license.status, hasOfficeArea: c.office_admin_area_id !== null };
    }
    renewal = await latest("renewal", (q) => q.where("a.organization_id", organizationId));
  }
  const openRenewal = renewal && (OPEN as string[]).includes(renewal.status);
  return {
    role: user.role,
    agentSignup: user.agent_signup_at !== null,
    canApply: user.role === "owner" && !(registration && (OPEN as string[]).includes(registration.status)),
    registration: registration ? await myView(db, registration) : null,
    company,
    renewal: renewal ? await myView(db, renewal) : null,
    canRenew: company !== null && !openRenewal,
  };
}

/** Areas an office can be in (phase 1: Jordan), grouped by governorate for the form. */
export interface OfficeAreaGroup {
  id: number;
  nameAr: string;
  nameEn: string;
  areas: Array<{ id: number; nameAr: string; nameEn: string; level: string }>;
}

export async function officeAreaOptions(db: Db, countryCode = "JO"): Promise<OfficeAreaGroup[]> {
  const rows = (await db("admin_areas")
    .where({ country_code: countryCode, is_active: true })
    .orderBy([{ column: "level" }, { column: "name_ar" }])
    .select("id", "parent_id", "level", "name_ar", "name_en")) as Array<{ id: number; parent_id: number | null; level: string; name_ar: string; name_en: string }>;
  const byId = new Map(rows.map((r) => [r.id, r]));
  const top = (r: (typeof rows)[number]) => {
    let cur = r;
    while (cur.parent_id !== null && byId.has(cur.parent_id)) cur = byId.get(cur.parent_id)!;
    return cur;
  };
  const groups = new Map<number, OfficeAreaGroup>();
  for (const r of rows.filter((x) => x.parent_id === null)) groups.set(r.id, { id: r.id, nameAr: r.name_ar, nameEn: r.name_en, areas: [] });
  for (const r of rows) {
    if (r.parent_id === null) continue;
    groups.get(top(r).id)?.areas.push({ id: r.id, nameAr: r.name_ar, nameEn: r.name_en, level: r.level });
  }
  return [...groups.values()].sort((a, b) => a.nameAr.localeCompare(b.nameAr, "ar"));
}

// ── Files ───────────────────────────────────────────────────────────────────

async function prepareAll(files: UploadedFile[]): Promise<PreparedDocument[]> {
  const out: PreparedDocument[] = [];
  for (const f of files) {
    try {
      out.push(await prepareDocument(f.kind, f.data));
    } catch (error) {
      if (error instanceof DocumentError) throw new AgentError(error.code);
      throw error;
    }
  }
  return out;
}

/**
 * Stores the prepared files, runs `work`, and removes the files again if `work` fails, so a
 * refused or failed request leaves nothing behind.
 */
async function withStoredFiles<T>(deps: AgentDeps, prepared: PreparedDocument[], work: () => Promise<T>): Promise<T> {
  const stored: string[] = [];
  try {
    for (const p of prepared) {
      await deps.files.put(p.key, p.data);
      stored.push(p.key);
    }
    return await work();
  } catch (error) {
    await Promise.all(stored.map((k) => deps.files.remove(k).catch(() => undefined)));
    throw error;
  }
}

async function insertDocuments(trx: Knex.Transaction, applicationId: number, userId: number, prepared: PreparedDocument[]): Promise<void> {
  if (!prepared.length) return;
  await trx("agent_application_documents").insert(
    prepared.map((p) => ({
      application_id: applicationId,
      kind: p.kind,
      storage_key: p.key,
      content_type: p.contentType,
      byte_size: p.data.length,
      sha256: p.sha256,
      uploaded_by: userId,
    })),
  );
}

/** Per-kind counts after the change; refuses too many files and missing required ones. */
function checkDocuments(counts: Record<AgentDocumentKind, number>, opts: { requireCrDocument: boolean }): void {
  for (const kind of Object.keys(AGENT_DOCUMENT_LIMITS) as AgentDocumentKind[]) {
    if (counts[kind] > AGENT_DOCUMENT_LIMITS[kind]) throw new AgentError("too_many_documents");
  }
  if (counts.license < 1) throw new AgentError("license_document_required");
  if (opts.requireCrDocument && counts.commercial_registration < 1) throw new AgentError("commercial_registration_document_required");
}

const countKinds = (kinds: AgentDocumentKind[]): Record<AgentDocumentKind, number> => {
  const c: Record<AgentDocumentKind, number> = { license: 0, commercial_registration: 0, other: 0, logo: 0 };
  for (const k of kinds) c[k]++;
  return c;
};

// ── Fingerprints (what a request for more information asks to change) ────────

const sha = (v: string) => createHash("sha256").update(v).digest("hex").slice(0, 32);

/** One fingerprint per request field: hashes only (no licence numbers or phones in the snapshot). */
export function applicationFingerprints(
  row: Pick<AppRow, "applicant_type" | "company_name_ar" | "company_name_en" | "license_number" | "expires_on" | "commercial_registration_number" | "contact_phone_hash" | "office_admin_area_id">,
  docs: Array<{ id: number; kind: AgentDocumentKind }>,
): Record<AgentRequestField, string> {
  const ids = (kind: AgentDocumentKind) =>
    docs
      .filter((d) => d.kind === kind)
      .map((d) => d.id)
      .sort((a, b) => a - b)
      .join(",");
  return {
    company_name: sha(`${row.company_name_ar}\u0000${row.company_name_en ?? ""}`),
    applicant_type: sha(row.applicant_type),
    license_number: sha(row.license_number),
    license_expires_on: sha(row.expires_on),
    commercial_registration_number: sha(row.commercial_registration_number ?? ""),
    contact_phone: sha(row.contact_phone_hash ?? ""),
    office_area: sha(String(row.office_admin_area_id)),
    logo: sha(ids("logo")),
    license_document: sha(ids("license")),
    commercial_registration_document: sha(ids("commercial_registration")),
    other_documents: sha(ids("other")),
  };
}

// ── Shared steps ────────────────────────────────────────────────────────────

const clock = (deps: AgentDeps) => deps.now?.() ?? new Date();

async function checkArea(db: Db, areaId: number): Promise<void> {
  const area = await db("admin_areas").where({ id: areaId, is_active: true, country_code: "JO" }).first("id");
  if (!area) throw new AgentError("area_invalid");
}

async function checkRate(db: Db, userId: number, now: Date): Promise<void> {
  const r = await db("agent_applications").where({ user_id: userId }).where("created_at", ">", new Date(now.getTime() - DAY_MS)).count({ n: "*" }).first();
  if (Number(r?.n ?? 0) >= AGENT_APPLICATIONS_PER_DAY) throw new AgentError("application_rate_limited");
}

/** Staff to tell about an application: its assignee, else every active super_admin (the queue). */
async function staffToNotify(db: Db, assigneeId: number | null): Promise<number[]> {
  if (assigneeId !== null) return [assigneeId];
  return (await db("users").where({ role: "super_admin", status: "active" }).orderBy("id").pluck("id")) as number[];
}

const display = (row: { id: number; company_name_ar: string; company_name_en: string | null; kind: AgentApplicationKind }) => ({
  applicationId: row.id,
  companyNameAr: row.company_name_ar,
  companyNameEn: row.company_name_en,
  applicationKind: row.kind,
});

/** Routes a new application to a supervisor (SPEC §3): audited, and the assignee (or the super_admin) is told. */
async function assignNew(trx: Knex.Transaction, row: { id: number; user_id: number; office_admin_area_id: number; company_name_ar: string; company_name_en: string | null; kind: AgentApplicationKind }) {
  const to = await staffDirectory().findAssignee(trx, { kind: "application", adminAreaId: row.office_admin_area_id, applicantId: row.user_id });
  if (to !== null) {
    await trx("agent_applications").where({ id: row.id }).update({ assigned_supervisor_id: to, assigned_at: trx.fn.now() });
    await recordAudit(trx, { actorUserId: null, action: "agent_application_assigned", entityType: "agent_application", entityId: row.id, after: { assigned_supervisor_id: to } });
  }
  for (const userId of await staffToNotify(trx, to)) await notify(trx, userId, "agent_application_assigned", { type: "agent_application", id: row.id }, display(row));
}

const isUniqueViolation = (error: unknown, index: string) =>
  (error as { code?: string; constraint?: string } | null)?.code === "23505" && (error as { constraint?: string }).constraint === index;

// ── Registration ────────────────────────────────────────────────────────────

/**
 * Registration as an agent (SPEC §3): an owner account (also one created through "I'm an
 * agent"), one open registration at a time. The licence must not have expired. Documents: the
 * office licence (required), the commercial registration (required for a company), others and a
 * logo optional. Returns the application id.
 */
export async function submitRegistration(deps: AgentDeps, userId: number, input: AgentApplicationInput, files: UploadedFile[], ctx: AgentContext = {}): Promise<number> {
  const now = clock(deps);
  if (input.licenseExpiresOn < todayIn(undefined, now)) throw new AgentError("license_expiry_past");
  checkDocuments(countKinds(files.map((f) => f.kind)), { requireCrDocument: input.applicantType === "company" });
  const phone = protectPhone(input.contactPhone, "JO", deps.phoneSecrets());
  const prepared = await prepareAll(files);

  return withStoredFiles(deps, prepared, () =>
    deps.db
      .transaction(async (trx) => {
        const user = await trx("users").where({ id: userId }).forUpdate().first("id", "role", "status");
        if (!user || user.role !== "owner" || user.status !== "active") throw new AgentError("forbidden");
        const open = await trx("agent_applications").where({ user_id: userId, kind: "registration" }).whereIn("status", OPEN).first("id");
        if (open) throw new AgentError("application_open");
        await checkRate(trx, userId, now);
        await checkArea(trx, input.officeAreaId);

        const [row] = await trx("agent_applications")
          .insert({
            kind: "registration",
            user_id: userId,
            applicant_type: input.applicantType,
            company_name_ar: input.companyNameAr,
            company_name_en: input.companyNameEn,
            license_number: input.licenseNumber,
            license_expires_on: input.licenseExpiresOn,
            commercial_registration_number: input.commercialRegistrationNumber,
            contact_phone_encrypted: phone.encrypted,
            contact_phone_hash: phone.hash,
            office_admin_area_id: input.officeAreaId,
            status: "submitted",
            review_started_at: now,
            submitted_at: now,
          })
          .returning(["id", "user_id", "office_admin_area_id", "company_name_ar", "company_name_en", "kind"]);
        await insertDocuments(trx, row.id, userId, prepared);
        await recordStatusChange(trx, { entityType: "agent_application", entityId: row.id, from: null, to: "submitted", actorUserId: userId });
        await recordAudit(trx, {
          actorUserId: userId,
          action: "agent_application_submitted",
          entityType: "agent_application",
          entityId: row.id,
          after: { kind: "registration", applicant_type: input.applicantType, documents: prepared.length },
          ipHash: ctx.ipHash ?? null,
        });
        await assignNew(trx, row);
        return row.id as number;
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error, "agent_applications_open_registration")) throw new AgentError("application_open");
        throw error;
      }),
  );
}

// ── Renewal ─────────────────────────────────────────────────────────────────

/**
 * A renewed office licence (SPEC §3): any agent of the company; one open renewal per company.
 * The new expiry must be later than the recorded one and not in the past. The renewed licence
 * document is required. Routed by the office area like a registration.
 */
export async function submitRenewal(deps: AgentDeps, userId: number, input: LicenseRenewalInput, files: UploadedFile[], ctx: AgentContext = {}): Promise<number> {
  const now = clock(deps);
  const today = todayIn(undefined, now);
  if (input.licenseExpiresOn < today) throw new AgentError("license_expiry_past");
  checkDocuments(countKinds(files.map((f) => f.kind)), { requireCrDocument: false });
  if (files.some((f) => f.kind === "logo")) throw new AgentError("too_many_documents");
  const prepared = await prepareAll(files);

  return withStoredFiles(deps, prepared, () =>
    deps.db
      .transaction(async (trx) => {
        // Any active member of the organization may submit its renewal (SPEC §3.1).
        const user = await trx("users").where({ id: userId }).forUpdate().first("id", "role", "status");
        const organizationId = user?.role === "agent" && user.status === "active" ? await activeOrganizationId(trx, userId) : null;
        if (organizationId === null) throw new AgentError("forbidden");
        const company = await trx("organizations")
          .where({ id: organizationId })
          .first("id", "name_ar", "name_en", "kind", "commercial_registration_number", "office_admin_area_id", trx.raw("to_char(license_expires_on, 'YYYY-MM-DD') AS expires_on"));
        if (!company) throw new AgentError("forbidden");
        if (company.expires_on && input.licenseExpiresOn <= company.expires_on) throw new AgentError("license_expiry_not_later");
        const open = await trx("agent_applications").where({ organization_id: company.id, kind: "renewal" }).whereIn("status", OPEN).first("id");
        if (open) throw new AgentError("renewal_open");
        await checkRate(trx, userId, now);
        const areaId = company.office_admin_area_id ?? input.officeAreaId;
        if (!areaId) throw new AgentError("area_invalid");
        await checkArea(trx, areaId);

        const [row] = await trx("agent_applications")
          .insert({
            kind: "renewal",
            user_id: userId,
            organization_id: company.id,
            // The application's office type: an `office` organization is an individual agent's own office.
            applicant_type: company.kind === "company" ? "company" : "individual",
            company_name_ar: company.name_ar,
            company_name_en: company.name_en,
            license_number: input.licenseNumber,
            license_expires_on: input.licenseExpiresOn,
            commercial_registration_number: input.commercialRegistrationNumber ?? company.commercial_registration_number,
            office_admin_area_id: areaId,
            status: "submitted",
            review_started_at: now,
            submitted_at: now,
          })
          .returning(["id", "user_id", "office_admin_area_id", "company_name_ar", "company_name_en", "kind"]);
        await insertDocuments(trx, row.id, userId, prepared);
        await recordStatusChange(trx, { entityType: "agent_application", entityId: row.id, from: null, to: "submitted", actorUserId: userId });
        await recordAudit(trx, {
          actorUserId: userId,
          action: "agent_application_submitted",
          entityType: "agent_application",
          entityId: row.id,
          after: { kind: "renewal", organization_id: company.id, documents: prepared.length },
          ipHash: ctx.ipHash ?? null,
        });
        await assignNew(trx, row);
        return row.id as number;
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error, "agent_applications_open_renewal")) throw new AgentError("renewal_open");
        throw error;
      }),
  );
}

// ── Answering a request for more information ────────────────────────────────

/**
 * The applicant answers (SPEC §3): the fields are edited in place, files added or removed; every
 * requested item must have changed. Back to `under_review` with the same supervisor, whose review
 * clock starts again; they are told.
 */
export async function answerApplication(
  deps: AgentDeps,
  userId: number,
  id: number,
  input: (AgentAnswerInput & { kind: "registration" }) | (RenewalAnswerInput & { kind: "renewal" }),
  files: UploadedFile[],
  ctx: AgentContext = {},
): Promise<void> {
  const now = clock(deps);
  if (input.licenseExpiresOn < todayIn(undefined, now)) throw new AgentError("license_expiry_past");
  const phone = input.kind === "registration" ? protectPhone(input.contactPhone, "JO", deps.phoneSecrets()) : null;
  const prepared = await prepareAll(files);

  await withStoredFiles(deps, prepared, () =>
    deps.db.transaction(async (trx) => {
      const row = (await trx("agent_applications as a").where({ "a.id": id, "a.user_id": userId }).forUpdate().first(...APP_COLUMNS(trx))) as AppRow | undefined;
      if (!row || row.kind !== input.kind) throw new AgentError("not_found");
      if (row.status !== "info_requested") throw new AgentError("not_editable");
      if (input.kind === "renewal" && files.some((f) => f.kind === "logo")) throw new AgentError("too_many_documents");

      const docs = await activeDocuments(trx, id);
      const remove = docs.filter((d) => input.removeDocuments.includes(d.id));
      if (remove.length !== input.removeDocuments.length) throw new AgentError("invalid_input");
      const kept = docs.filter((d) => !input.removeDocuments.includes(d.id));
      const applicantType = input.kind === "registration" ? input.applicantType : row.applicant_type;
      checkDocuments(countKinds([...kept.map((d) => d.kind), ...prepared.map((p) => p.kind)]), {
        requireCrDocument: input.kind === "registration" && applicantType === "company",
      });

      const areaId = input.kind === "registration" ? input.officeAreaId : (input.officeAreaId ?? row.office_admin_area_id);
      await checkArea(trx, areaId);
      const update =
        input.kind === "registration"
          ? {
              applicant_type: input.applicantType,
              company_name_ar: input.companyNameAr,
              company_name_en: input.companyNameEn,
              license_number: input.licenseNumber,
              license_expires_on: input.licenseExpiresOn,
              commercial_registration_number: input.commercialRegistrationNumber,
              contact_phone_encrypted: phone!.encrypted,
              contact_phone_hash: phone!.hash,
              office_admin_area_id: areaId,
            }
          : {
              license_number: input.licenseNumber,
              license_expires_on: input.licenseExpiresOn,
              commercial_registration_number: input.commercialRegistrationNumber ?? row.commercial_registration_number,
              office_admin_area_id: areaId,
            };

      if (remove.length) {
        await trx("agent_application_documents").whereIn("id", remove.map((d) => d.id)).update({ removed_at: now, removed_by: userId });
        for (const d of remove) {
          await recordAudit(trx, { actorUserId: userId, action: "agent_document_removed", entityType: "agent_application", entityId: id, after: { document_id: d.id, kind: d.kind } });
        }
      }
      await insertDocuments(trx, id, userId, prepared);

      // Every requested item must differ from when it was asked for.
      const after = { ...row, ...update, expires_on: update.license_expires_on, contact_phone_hash: "contact_phone_hash" in update ? update.contact_phone_hash : row.contact_phone_hash } as AppRow;
      const current = applicationFingerprints(after, await activeDocuments(trx, id));
      const unchanged = (row.requested_fields ?? []).filter((f) => row.requested_snapshot?.[f] === current[f]);
      if (unchanged.length) throw new AgentError("requested_unchanged", unchanged);

      await trx("agent_applications")
        .where({ id })
        .update({
          ...update,
          status: "under_review",
          status_reason: null,
          requested_fields: null,
          requested_snapshot: null,
          answered_at: now,
          review_started_at: now,
          updated_at: now,
        });
      await recordStatusChange(trx, { entityType: "agent_application", entityId: id, from: "info_requested", to: "under_review", actorUserId: userId });
      await recordAudit(trx, {
        actorUserId: userId,
        action: "agent_application_answered",
        entityType: "agent_application",
        entityId: id,
        after: { fields: row.requested_fields ?? [], added: prepared.length, removed: remove.length },
        ipHash: ctx.ipHash ?? null,
      });
      const names = input.kind === "registration" ? { ar: input.companyNameAr, en: input.companyNameEn } : { ar: row.company_name_ar, en: row.company_name_en };
      for (const staffId of await staffToNotify(trx, row.assigned_supervisor_id)) {
        await notify(trx, staffId, "agent_application_answered", { type: "agent_application", id }, display({ id, kind: row.kind, company_name_ar: names.ar, company_name_en: names.en }));
      }
    }),
  );
}
