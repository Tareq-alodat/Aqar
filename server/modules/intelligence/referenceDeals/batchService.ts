import { createHash, createHmac, randomBytes } from "node:crypto";
import type { Knex } from "knex";
import { MAX_UPLOAD_BYTES, toWesternDigits } from "../../../../app/kernel/shared";
import {
  BATCH_MAX_DEALS,
  DUPLICATE_DAYS,
  DUPLICATE_PRICE_TOLERANCE,
  EDITABLE_BATCH_STATUSES,
  FORM_NUMBER,
  OUTLIER_IQR_FACTOR,
  OUTLIER_MIN_DEALS,
  dealInputSchema,
  dealIssueCodes,
  formatFormNumber,
  type BatchInput,
  type BatchStatus,
  type DealInput,
} from "../../../../app/modules/intelligence/shared";
import {
  allQueries,
  decrypt,
  encrypt,
  getCountry,
  ImageError,
  isAreaInScope,
  notify,
  processDocumentImage,
  readStatusHistory,
  recordAudit,
  recordStatusChange,
  userDirectory,
  whereAreaInScope,
  type Actor,
  type AuditScopeProvider,
  type PrivateStorage,
  type Secrets,
  type StatusHistoryEntry,
} from "../../../kernel";
import { areaRefs, createAreaMatcher, type AreaMatcher } from "../../geo";
import { activeSuperAdminIds, userRole } from "../../identity";
import { listApplicationAssignees } from "../../../kernel";
import { ReferenceDealsError } from "./errors";
import { referenceDealsEnabled } from "./flag";
import { ExcelReadError, readDealWorkbook } from "./excel";
import { getOffice, officePhone, type OfficeView } from "./officeService";

/**
 * Reference-deal batches (SPEC §28.9, milestone 12a): one paper form or Excel file from a partner office, its deals,
 * the signed scan, the duplicate and outlier flags, and the two-step approval. Staff only, never public.
 *
 * - **Scope:** a supervisor sees the batches of offices in their areas (the office's area, descendants included); the
 *   super_admin sees all. Anything else is "not found".
 * - **Editing:** only whoever created the batch, while it is `draft` or `returned`.
 * - **No self-approval:** a batch submitted by a supervisor is decided by a super_admin; one submitted by the
 *   super_admin by a supervisor whose scope contains the office's area — or, when no such supervisor is available,
 *   by another super_admin. The submitter never decides (also a CHECK in the database).
 * - Every status change → `status_history`, every action → `audit_log`, decisions and returns → a notification, all
 *   in one transaction. The 48 h reminder runs in the 15-minute job (`runReferenceReminders`).
 * - **Rollback** (super_admin, reason required): the batch becomes `rolled_back` and every deal gets `rolled_back_at`,
 *   so it leaves `market_transactions_approved`, the only source 12b may read.
 */

type Db = Knex | Knex.Transaction;

export const BATCH_PAGE_SIZE = 30;
const ENTITY = "market_transaction_batch" as const;

export interface ReferenceDeps {
  db: Knex;
  files: PrivateStorage;
  secrets: () => Secrets;
}

export interface Ctx {
  ipHash: string | null;
}

// ── Form numbers ─────────────────────────────────────────────────────────────

/** The next printed form number (a form download uses one up). Audited. */
export async function issueFormNumber(db: Knex, actor: Actor, officeId: number | null, ctx: Ctx): Promise<string> {
  return db.transaction(async (trx) => {
    const r = await trx.raw<{ rows: Array<{ n: string }> }>("SELECT nextval('market_transaction_form_seq') AS n");
    const formNumber = formatFormNumber(Number(r.rows[0]!.n));
    await recordAudit(trx, { actorUserId: actor.id, action: "reference_form_downloaded", entityType: "partner_office", entityId: officeId, after: { form_number: formNumber }, ipHash: ctx.ipHash });
    return formNumber;
  });
}

/** Whether `formNumber` was printed (issued by a download) — entry accepts only those. */
async function wasIssued(db: Db, formNumber: string): Promise<boolean> {
  const n = Number(formNumber.replace("TX-FORM-", ""));
  const r = await db.raw<{ rows: Array<{ last_value: string; is_called: boolean }> }>("SELECT last_value, is_called FROM market_transaction_form_seq");
  const row = r.rows[0]!;
  return n >= 1 && (row.is_called ? n <= Number(row.last_value) : n < Number(row.last_value));
}

// ── Views ────────────────────────────────────────────────────────────────────

export interface BatchSummary {
  id: number;
  formNumber: string;
  officeId: number;
  officeNameAr: string;
  officeNameEn: string | null;
  source: string;
  status: BatchStatus;
  periodFrom: string;
  periodTo: string;
  dealCount: number;
  flaggedCount: number;
  createdBy: number;
  submittedAt: string | null;
  /** Waiting for a decision for more than 48 hours. */
  overdue: boolean;
}

export interface DealView {
  id: number;
  dealType: string;
  dealDate: string;
  propertyType: string;
  adminAreaId: number;
  areaNameAr: string;
  areaNameEn: string;
  governorateId: number;
  cityId: number | null;
  finalPrice: string;
  askingPrice: string | null;
  currency: string;
  areaSqm: number | null;
  landAreaSqm: number | null;
  landZoning: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  floorNumber: number | null;
  buildingAgeYears: number | null;
  finishing: string | null;
  furnished: string | null;
  daysOnMarket: number | null;
  paymentMethod: string;
  buyerCategory: string;
  evidenceType: string;
  /** Village / basin / parcel (staff only, decrypted for this back-office view). */
  parcel: { village: string; basin: string; parcel: string } | null;
  notes: string | null;
  verificationStatus: string;
  approvalStatus: string;
  rejectionReason: string | null;
  duplicateOf: number | null;
  /** The possible duplicate's batch form number (it may be in another batch). */
  duplicateFormNumber: string | null;
  isOutlier: boolean;
  rolledBackAt: string | null;
}

export interface BatchDetail extends Omit<BatchSummary, "officeNameAr" | "officeNameEn"> {
  office: OfficeView & { phone: string | null };
  note: string | null;
  hasScan: boolean;
  scanContentType: string | null;
  submittedBy: number | null;
  decidedBy: number | null;
  decidedAt: string | null;
  createdByName: string | null;
  submittedByName: string | null;
  decidedByName: string | null;
  deals: DealView[];
  history: StatusHistoryEntry[];
  can: { edit: boolean; submit: boolean; decide: boolean; rollback: boolean };
  /** Why the actor can't decide while the batch awaits approval (shown as a hint). */
  decideBlock: "self_approval" | "not_approver" | null;
}

const OVERDUE_HOURS = 48;
const iso = (v: unknown) => (v ? new Date(v as Date).toISOString() : null);
const date = (v: unknown): string => (v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}` : String(v).slice(0, 10));
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** The batches the actor may see, newest first. */
export async function listBatches(db: Knex, actor: Actor, opts: { status: BatchStatus | "all"; page: number }): Promise<{ items: BatchSummary[]; total: number; pageSize: number; counts: Record<string, number> }> {
  const base = () => {
    const q = db("market_transaction_batches as b").join("partner_offices as o", "o.id", "b.office_id");
    return whereAreaInScope(q, actor, "o.office_admin_area_id");
  };
  const filtered = () => (opts.status === "all" ? base() : base().where("b.status", opts.status));
  const [rows, total, counts] = await allQueries(db, [
    () =>
      filtered()
        .select(
          "b.id",
          "b.form_number",
          "b.office_id",
          "o.name_ar as office_name_ar",
          "o.name_en as office_name_en",
          "b.source",
          "b.status",
          "b.period_from",
          "b.period_to",
          "b.created_by",
          "b.submitted_at",
          db.raw("(SELECT count(*) FROM market_transactions t WHERE t.batch_id = b.id) AS deal_count"),
          db.raw("(SELECT count(*) FROM market_transactions t WHERE t.batch_id = b.id AND (t.duplicate_of IS NOT NULL OR t.is_outlier)) AS flagged_count"),
          db.raw(`(b.status = 'awaiting_approval' AND b.submitted_at <= now() - interval '${OVERDUE_HOURS} hours') AS overdue`),
        )
        .orderBy([{ column: "b.updated_at", order: "desc" }, { column: "b.id", order: "desc" }])
        .limit(BATCH_PAGE_SIZE)
        .offset((opts.page - 1) * BATCH_PAGE_SIZE),
    () => filtered().count<Array<{ n: string }>>({ n: "*" }),
    () => base().select("b.status").count({ n: "*" }).groupBy("b.status"),
  ] as const);
  return {
    items: (rows as Array<Record<string, unknown>>).map((r) => ({
      id: Number(r.id),
      formNumber: String(r.form_number),
      officeId: Number(r.office_id),
      officeNameAr: String(r.office_name_ar),
      officeNameEn: (r.office_name_en as string | null) ?? null,
      source: String(r.source),
      status: r.status as BatchStatus,
      periodFrom: date(r.period_from),
      periodTo: date(r.period_to),
      dealCount: Number(r.deal_count),
      flaggedCount: Number(r.flagged_count),
      createdBy: Number(r.created_by),
      submittedAt: iso(r.submitted_at),
      overdue: Boolean(r.overdue),
    })),
    total: Number(total[0]!.n),
    pageSize: BATCH_PAGE_SIZE,
    counts: Object.fromEntries((counts as Array<{ status: string; n: string }>).map((c) => [c.status, Number(c.n)])),
  };
}

/** The batch row if the actor may see it (locked for update inside a transaction when `lock`), else `not_found`. */
async function loadBatch(db: Db, actor: Actor, id: number, lock = false): Promise<Record<string, unknown> & { office_admin_area_id: number }> {
  const q = db("market_transaction_batches as b").join("partner_offices as o", "o.id", "b.office_id").where("b.id", id).select("b.*", "o.office_admin_area_id", "o.country_code");
  if (lock) q.forUpdate("b");
  const [row] = await whereAreaInScope(q, actor, "o.office_admin_area_id");
  if (!row) throw new ReferenceDealsError("not_found");
  return row;
}

/** Who may decide a batch now (user ids): see the module comment. Never the submitter. */
export async function approversFor(db: Db, batch: { submitted_by: unknown; office_admin_area_id: number }): Promise<number[]> {
  const submitter = Number(batch.submitted_by);
  const role = await userRole(db, submitter);
  const admins = (await activeSuperAdminIds(db)).filter((id) => id !== submitter);
  if (role !== "super_admin") return admins;
  const supervisors = (await listApplicationAssignees(db, batch.office_admin_area_id, submitter)).map((s) => s.id);
  return supervisors.length ? supervisors : admins;
}

async function decideBlock(db: Db, actor: Actor, batch: Record<string, unknown> & { office_admin_area_id: number }): Promise<"self_approval" | "not_approver" | null> {
  if (Number(batch.submitted_by) === actor.id) return "self_approval";
  const role = await userRole(db, Number(batch.submitted_by));
  if (role !== "super_admin") return actor.role === "super_admin" ? null : "not_approver";
  // Entered by the super_admin: a supervisor in scope decides; another super_admin only when none is available.
  if (actor.role === "supervisor") return (await isAreaInScope(db, actor.id, batch.office_admin_area_id)) ? null : "not_approver";
  if (actor.role === "super_admin") return (await listApplicationAssignees(db, batch.office_admin_area_id, Number(batch.submitted_by))).length ? "not_approver" : null;
  return "not_approver";
}

function parcelKey(secrets: () => Secrets, countryCode: string, p: { village: string; basin: string; parcel: string }): string {
  const norm = (s: string) => toWesternDigits(s).trim().toLowerCase().replace(/\s+/g, " ");
  return createHmac("sha256", secrets().phoneHashKey).update(`parcel:v1:${countryCode}|${norm(p.village)}|${norm(p.basin)}|${norm(p.parcel)}`).digest("hex");
}

function toDealView(r: Record<string, unknown>, areas: Map<number, { nameAr: string; nameEn: string }>, secrets: () => Secrets, dupForms: Map<number, string>): DealView {
  let parcel: DealView["parcel"] = null;
  if (r.parcel_encrypted) {
    try {
      parcel = JSON.parse(decrypt(String(r.parcel_encrypted), secrets().encryptionKey)) as DealView["parcel"];
    } catch {
      parcel = null;
    }
  }
  const area = areas.get(Number(r.admin_area_id));
  return {
    id: Number(r.id),
    dealType: String(r.deal_type),
    dealDate: date(r.deal_date),
    propertyType: String(r.property_type),
    adminAreaId: Number(r.admin_area_id),
    areaNameAr: area?.nameAr ?? "",
    areaNameEn: area?.nameEn ?? "",
    governorateId: Number(r.governorate_id),
    cityId: num(r.city_id),
    finalPrice: String(r.final_price),
    askingPrice: r.asking_price === null ? null : String(r.asking_price),
    currency: String(r.currency),
    areaSqm: num(r.area_sqm),
    landAreaSqm: num(r.land_area_sqm),
    landZoning: (r.land_zoning as string | null) ?? null,
    bedrooms: num(r.bedrooms),
    bathrooms: num(r.bathrooms),
    floorNumber: num(r.floor_number),
    buildingAgeYears: num(r.building_age_years),
    finishing: (r.finishing as string | null) ?? null,
    furnished: (r.furnished as string | null) ?? null,
    daysOnMarket: num(r.days_on_market),
    paymentMethod: String(r.payment_method),
    buyerCategory: String(r.buyer_category),
    evidenceType: String(r.evidence_type),
    parcel,
    notes: (r.notes as string | null) ?? null,
    verificationStatus: String(r.verification_status),
    approvalStatus: String(r.approval_status),
    rejectionReason: (r.rejection_reason as string | null) ?? null,
    duplicateOf: num(r.duplicate_of),
    duplicateFormNumber: r.duplicate_of === null ? null : (dupForms.get(Number(r.duplicate_of)) ?? null),
    isOutlier: Boolean(r.is_outlier),
    rolledBackAt: iso(r.rolled_back_at),
  };
}

export async function getBatch(deps: Pick<ReferenceDeps, "db" | "secrets">, actor: Actor, id: number): Promise<BatchDetail> {
  const { db } = deps;
  const b = await loadBatch(db, actor, id);
  const [office, dealRows] = await allQueries(db, [() => getOffice(db, actor, Number(b.office_id)), () => db("market_transactions").where({ batch_id: id }).orderBy("id")] as const);
  const deals = dealRows as Array<Record<string, unknown>>;
  const dupIds = deals.map((d) => d.duplicate_of).filter((v) => v !== null && v !== undefined).map(Number);
  const dupForms = new Map<number, string>(
    dupIds.length ? ((await db("market_transactions").whereIn("id", dupIds).select("id", "form_number")) as Array<{ id: string | number; form_number: string }>).map((r) => [Number(r.id), r.form_number]) : [],
  );
  const areas = await areaRefs(
    db,
    deals.map((d) => Number(d.admin_area_id)),
  );
  const userIds = [b.created_by, b.submitted_by, b.decided_by].filter((v) => v !== null).map(Number);
  const names = await userDirectory().displayNames(db, userIds);
  const status = b.status as BatchStatus;
  const mine = Number(b.created_by) === actor.id;
  const editable = EDITABLE_BATCH_STATUSES.includes(status) && mine;
  const block = status === "awaiting_approval" ? await decideBlock(db, actor, b) : null;
  return {
    id,
    formNumber: String(b.form_number),
    officeId: Number(b.office_id),
    source: String(b.source),
    status,
    periodFrom: date(b.period_from),
    periodTo: date(b.period_to),
    dealCount: deals.length,
    flaggedCount: deals.filter((d) => d.duplicate_of !== null || d.is_outlier).length,
    createdBy: Number(b.created_by),
    submittedAt: iso(b.submitted_at),
    overdue: status === "awaiting_approval" && b.submitted_at !== null && Date.now() - new Date(b.submitted_at as Date).getTime() > OVERDUE_HOURS * 3_600_000,
    office: { ...office, phone: officePhone(office.contactPhoneEncrypted, deps.secrets), contactPhoneEncrypted: undefined } as OfficeView & { phone: string | null },
    note: (b.note as string | null) ?? null,
    hasScan: b.scan_storage_key !== null,
    scanContentType: (b.scan_content_type as string | null) ?? null,
    submittedBy: num(b.submitted_by),
    decidedBy: num(b.decided_by),
    decidedAt: iso(b.decided_at),
    createdByName: names.get(Number(b.created_by)) ?? null,
    submittedByName: b.submitted_by === null ? null : (names.get(Number(b.submitted_by)) ?? null),
    decidedByName: b.decided_by === null ? null : (names.get(Number(b.decided_by)) ?? null),
    deals: deals.map((d) => toDealView(d, areas, deps.secrets, dupForms)),
    history: await readStatusHistory(db, ENTITY, id),
    can: {
      edit: editable,
      submit: editable && deals.length > 0,
      decide: status === "awaiting_approval" && block === null,
      rollback: actor.role === "super_admin" && (status === "approved" || status === "partially_approved"),
    },
    decideBlock: block,
  };
}

// ── Creating and editing ─────────────────────────────────────────────────────

export async function createBatch(db: Knex, actor: Actor, input: BatchInput, ctx: Ctx): Promise<{ id: number }> {
  return db.transaction(async (trx) => {
    await getOffice(trx, actor, input.officeId); // in scope, else not_found
    if (!FORM_NUMBER.test(input.formNumber) || !(await wasIssued(trx, input.formNumber))) throw new ReferenceDealsError("form_number_unknown");
    if (await trx("market_transaction_batches").where({ form_number: input.formNumber }).first("id")) throw new ReferenceDealsError("form_number_used");
    const [row] = await trx("market_transaction_batches")
      .insert({ office_id: input.officeId, form_number: input.formNumber, source: input.source, period_from: input.periodFrom, period_to: input.periodTo, note: input.note ?? null, created_by: actor.id })
      .returning("id");
    const id = Number(row.id);
    await recordStatusChange(trx, { entityType: ENTITY, entityId: id, from: null, to: "draft", actorUserId: actor.id });
    await recordAudit(trx, { actorUserId: actor.id, action: "reference_batch_created", entityType: ENTITY, entityId: id, after: { office_id: input.officeId, form_number: input.formNumber, source: input.source }, ipHash: ctx.ipHash });
    return { id };
  });
}

/** The batch, locked, if the actor created it and it can still be edited. */
async function editableBatch(trx: Knex.Transaction, actor: Actor, id: number) {
  const b = await loadBatch(trx, actor, id, true);
  if (Number(b.created_by) !== actor.id || !EDITABLE_BATCH_STATUSES.includes(b.status as BatchStatus)) throw new ReferenceDealsError("not_editable");
  return b;
}

async function touch(trx: Knex.Transaction, id: number) {
  await trx("market_transaction_batches").where({ id }).update({ updated_at: trx.fn.now() });
}

/** The DB row of a validated deal (areas from the matcher, currency from the office's country, parcel encrypted). */
function dealRow(d: DealInput, b: Record<string, unknown>, path: { governorateId: number; cityId: number | null }, currency: string, secrets: () => Secrets, actor: Actor) {
  const hasParcel = d.parcelVillage !== undefined && d.parcelBasin !== undefined && d.parcelNumber !== undefined;
  const parcel = hasParcel ? { village: d.parcelVillage!, basin: d.parcelBasin!, parcel: d.parcelNumber! } : null;
  return {
    source: "office_survey",
    office_id: b.office_id,
    batch_id: b.id,
    form_number: b.form_number,
    deal_type: d.dealType,
    deal_date: d.dealDate,
    property_type: d.propertyType,
    governorate_id: path.governorateId,
    city_id: path.cityId,
    admin_area_id: d.adminAreaId,
    final_price: d.finalPrice,
    asking_price: d.askingPrice ?? null,
    currency,
    area_sqm: d.areaSqm ?? null,
    land_area_sqm: d.landAreaSqm ?? null,
    land_zoning: d.landZoning ?? null,
    bedrooms: d.bedrooms ?? null,
    bathrooms: d.bathrooms ?? null,
    floor_number: d.floorNumber ?? null,
    building_age_years: d.buildingAgeYears ?? null,
    finishing: d.finishing ?? null,
    furnished: d.furnished ?? null,
    days_on_market: d.daysOnMarket ?? null,
    payment_method: d.paymentMethod,
    buyer_category: d.buyerCategory,
    evidence_type: d.evidenceType,
    parcel_encrypted: parcel ? encrypt(JSON.stringify(parcel), secrets().encryptionKey) : null,
    parcel_hash: parcel ? parcelKey(secrets, String(b.country_code).trim(), parcel) : null,
    notes: d.notes ?? null,
    verification_status: d.verificationStatus,
    created_by: actor.id,
  };
}

async function currencyOf(trx: Knex.Transaction, countryCode: string): Promise<string> {
  const c = await getCountry(trx as unknown as Knex, countryCode.trim());
  if (!c) throw new ReferenceDealsError("area_invalid");
  return c.currency;
}

function checkPeriod(d: DealInput, b: Record<string, unknown>) {
  if (d.dealDate < date(b.period_from) || d.dealDate > date(b.period_to)) throw new ReferenceDealsError("out_of_period", { fields: { dealDate: "out_of_period" } });
}

/** Validates a deal against the schema; throws `invalid_input`-style details through the router. */
export function parseDeal(raw: unknown): { ok: true; deal: DealInput } | { ok: false; fields: Record<string, string> } {
  const r = dealInputSchema.safeParse(raw);
  return r.success ? { ok: true, deal: r.data } : { ok: false, fields: dealIssueCodes(r.error) };
}

export async function addDeal(deps: Pick<ReferenceDeps, "db" | "secrets">, actor: Actor, batchId: number, d: DealInput, ctx: Ctx): Promise<{ id: number }> {
  return deps.db.transaction(async (trx) => {
    const b = await editableBatch(trx, actor, batchId);
    const count = Number((await trx("market_transactions").where({ batch_id: batchId }).count<Array<{ n: string }>>({ n: "*" }))[0]!.n);
    if (count >= BATCH_MAX_DEALS) throw new ReferenceDealsError("too_many_deals");
    checkPeriod(d, b);
    const matcher = await createAreaMatcher(trx, String(b.country_code).trim());
    const path = matcher.pathOf(d.adminAreaId);
    if (!path) throw new ReferenceDealsError("area_invalid", { fields: { adminAreaId: "invalid" } });
    const [row] = await trx("market_transactions")
      .insert(dealRow(d, b, path, await currencyOf(trx, String(b.country_code)), deps.secrets, actor))
      .returning("id");
    await recomputeFlags(trx, batchId);
    await touch(trx, batchId);
    await recordAudit(trx, { actorUserId: actor.id, action: "reference_deal_added", entityType: ENTITY, entityId: batchId, after: { deal_id: Number(row.id) }, ipHash: ctx.ipHash });
    return { id: Number(row.id) };
  });
}

export async function updateDeal(deps: Pick<ReferenceDeps, "db" | "secrets">, actor: Actor, batchId: number, dealId: number, d: DealInput, ctx: Ctx): Promise<void> {
  await deps.db.transaction(async (trx) => {
    const b = await editableBatch(trx, actor, batchId);
    if (!(await trx("market_transactions").where({ id: dealId, batch_id: batchId }).first("id"))) throw new ReferenceDealsError("not_found");
    checkPeriod(d, b);
    const matcher = await createAreaMatcher(trx, String(b.country_code).trim());
    const path = matcher.pathOf(d.adminAreaId);
    if (!path) throw new ReferenceDealsError("area_invalid", { fields: { adminAreaId: "invalid" } });
    const { created_by: _createdBy, ...row } = dealRow(d, b, path, await currencyOf(trx, String(b.country_code)), deps.secrets, actor);
    await trx("market_transactions").where({ id: dealId }).update({ ...row, updated_at: trx.fn.now() });
    await recomputeFlags(trx, batchId);
    await touch(trx, batchId);
    await recordAudit(trx, { actorUserId: actor.id, action: "reference_deal_changed", entityType: ENTITY, entityId: batchId, after: { deal_id: dealId }, ipHash: ctx.ipHash });
  });
}

export async function removeDeal(db: Knex, actor: Actor, batchId: number, dealId: number, ctx: Ctx): Promise<void> {
  await db.transaction(async (trx) => {
    await editableBatch(trx, actor, batchId);
    const n = await trx("market_transactions").where({ id: dealId, batch_id: batchId }).delete();
    if (!n) throw new ReferenceDealsError("not_found");
    await recomputeFlags(trx, batchId);
    await touch(trx, batchId);
    await recordAudit(trx, { actorUserId: actor.id, action: "reference_deal_removed", entityType: ENTITY, entityId: batchId, after: { deal_id: dealId }, ipHash: ctx.ipHash });
  });
}

// ── Excel import ─────────────────────────────────────────────────────────────

export interface ImportRowReport {
  line: number;
  ok: boolean;
  /** Field → error code. */
  errors: Record<string, string>;
  /** The area match: the matched area's name, or why it failed. */
  area: { nameAr: string; nameEn: string; approximate: boolean } | null;
  areaProblem: string | null;
}

export interface ImportReport {
  dryRun: boolean;
  total: number;
  valid: number;
  inserted: number;
  rows: ImportRowReport[];
  /** Area names that did not match (with their rows), for the unmatched report. */
  unmatched: Array<{ names: string; lines: number[]; reason: string }>;
}

/**
 * Reads the office's Excel file into the batch. `dryRun`: the per-row report only. Otherwise every valid row is
 * inserted (the invalid ones stay in the report to be fixed by hand or in a corrected file). Same checks as manual
 * entry, plus area matching by name (SPEC §17, §28.1).
 */
export async function importExcel(deps: Pick<ReferenceDeps, "db" | "secrets">, actor: Actor, batchId: number, bytes: Buffer, opts: { dryRun: boolean }, ctx: Ctx): Promise<ImportReport> {
  return deps.db.transaction(async (trx) => {
    const b = await editableBatch(trx, actor, batchId);
    let rows;
    try {
      rows = readDealWorkbook(bytes);
    } catch (error) {
      if (error instanceof ExcelReadError) throw new ReferenceDealsError("excel_invalid", { reason: error.reason });
      throw error;
    }
    const country = String(b.country_code).trim();
    const matcher: AreaMatcher = await createAreaMatcher(trx, country);
    const matches = await matcher.matchMany(rows.map((r) => ({ governorate: r.values.governorate ?? "", city: r.values.city ?? null, area: r.values.area ?? null })));
    const matchedIds = matches.filter((m) => m.ok).map((m) => (m as { adminAreaId: number }).adminAreaId);
    const areas = await areaRefs(trx, matchedIds);
    const report: ImportReport = { dryRun: opts.dryRun, total: rows.length, valid: 0, inserted: 0, rows: [], unmatched: [] };
    const unmatched = new Map<string, { lines: number[]; reason: string }>();
    const valid: Array<{ deal: DealInput; path: { governorateId: number; cityId: number | null } }> = [];
    rows.forEach((r, i) => {
      const m = matches[i]!;
      const errors: Record<string, string> = { ...r.errors };
      let area: ImportRowReport["area"] = null;
      if (m.ok) {
        const a = areas.get(m.adminAreaId);
        area = { nameAr: a?.nameAr ?? "", nameEn: a?.nameEn ?? "", approximate: m.approximate };
      } else {
        errors.area = m.reason;
        const names = [r.values.governorate, r.values.city, r.values.area].filter(Boolean).join(" / ") || "—";
        const entry = unmatched.get(names) ?? { lines: [], reason: m.reason };
        entry.lines.push(r.line);
        unmatched.set(names, entry);
      }
      const { governorate: _g, city: _c, area: _a, ...fields } = r.values;
      const parsed = dealInputSchema.safeParse({ ...fields, adminAreaId: m.ok ? m.adminAreaId : 1 });
      if (!parsed.success) for (const [k, v] of Object.entries(dealIssueCodes(parsed.error))) errors[k] ??= v;
      if (parsed.success && (parsed.data.dealDate < date(b.period_from) || parsed.data.dealDate > date(b.period_to))) errors.dealDate ??= "out_of_period";
      const ok = Object.keys(errors).length === 0;
      if (ok && parsed.success && m.ok) valid.push({ deal: parsed.data, path: { governorateId: m.governorateId, cityId: m.cityId } });
      report.rows.push({ line: r.line, ok, errors, area, areaProblem: m.ok ? m.note : m.reason });
    });
    report.valid = valid.length;
    report.unmatched = [...unmatched.entries()].map(([names, v]) => ({ names, ...v }));
    if (opts.dryRun || valid.length === 0) return report;

    const existing = Number((await trx("market_transactions").where({ batch_id: batchId }).count<Array<{ n: string }>>({ n: "*" }))[0]!.n);
    if (existing + valid.length > BATCH_MAX_DEALS) throw new ReferenceDealsError("too_many_deals");
    const currency = await currencyOf(trx, country);
    await trx("market_transactions").insert(valid.map((v) => dealRow(v.deal, b, v.path, currency, deps.secrets, actor)));
    report.inserted = valid.length;
    await recomputeFlags(trx, batchId);
    await touch(trx, batchId);
    await recordAudit(trx, {
      actorUserId: actor.id,
      action: "reference_excel_imported",
      entityType: ENTITY,
      entityId: batchId,
      after: { rows: report.total, inserted: report.inserted, invalid: report.total - report.valid, sha256: createHash("sha256").update(bytes).digest("hex") },
      ipHash: ctx.ipHash,
    });
    return report;
  });
}

// ── The signed scan (private, encrypted) ─────────────────────────────────────

const PDF_HEAD = Buffer.from("%PDF-", "ascii");
const PDF_EOF = Buffer.from("%%EOF", "ascii");
const SCAN_MAX_EDGE = 3000;

/** A PDF (checked by its signature, kept byte for byte) or an image re-encoded to WebP (no metadata survives). */
export async function prepareScan(input: Buffer): Promise<{ data: Buffer; contentType: "application/pdf" | "image/webp" }> {
  if (input.length === 0) throw new ReferenceDealsError("document_invalid");
  if (input.length > MAX_UPLOAD_BYTES) throw new ReferenceDealsError("document_too_large");
  if (input.subarray(0, PDF_HEAD.length).equals(PDF_HEAD)) {
    if (input.length < 64 || !input.subarray(Math.max(0, input.length - 1024)).includes(PDF_EOF)) throw new ReferenceDealsError("document_invalid");
    return { data: input, contentType: "application/pdf" };
  }
  try {
    return { data: (await processDocumentImage(input, SCAN_MAX_EDGE)).data, contentType: "image/webp" };
  } catch (error) {
    if (error instanceof ImageError) throw new ReferenceDealsError(error.code === "too_large" ? "document_too_large" : error.code === "unsupported" ? "document_unsupported" : "document_invalid");
    throw error;
  }
}

export async function uploadScan(deps: ReferenceDeps, actor: Actor, batchId: number, input: Buffer, ctx: Ctx): Promise<void> {
  const scan = await prepareScan(input);
  const key = `reference-scans/${randomBytes(16).toString("hex")}.bin`;
  await deps.files.put(key, scan.data);
  let previous: string | null = null;
  try {
    await deps.db.transaction(async (trx) => {
      const b = await editableBatch(trx, actor, batchId);
      previous = (b.scan_storage_key as string | null) ?? null;
      await trx("market_transaction_batches").where({ id: batchId }).update({ scan_storage_key: key, scan_content_type: scan.contentType, updated_at: trx.fn.now() });
      await recordAudit(trx, {
        actorUserId: actor.id,
        action: "reference_scan_uploaded",
        entityType: ENTITY,
        entityId: batchId,
        after: { content_type: scan.contentType, sha256: createHash("sha256").update(scan.data).digest("hex"), replaced: previous !== null },
        ipHash: ctx.ipHash,
      });
    });
  } catch (error) {
    await deps.files.remove(key);
    throw error;
  }
  if (previous) await deps.files.remove(previous);
}

/** The scan, for staff who may see the batch (every view audited). */
export async function readScan(deps: ReferenceDeps, actor: Actor, batchId: number, ctx: Ctx): Promise<{ data: Buffer; contentType: string; formNumber: string }> {
  const b = await loadBatch(deps.db, actor, batchId);
  if (!b.scan_storage_key) throw new ReferenceDealsError("no_scan");
  const data = await deps.files.get(String(b.scan_storage_key));
  await recordAudit(deps.db, { actorUserId: actor.id, action: "reference_scan_viewed", entityType: ENTITY, entityId: batchId, ipHash: ctx.ipHash });
  return { data, contentType: String(b.scan_content_type), formNumber: String(b.form_number) };
}

// ── Duplicate and outlier flags ──────────────────────────────────────────────

const SIZE_SQL = (a: string) => `CASE WHEN ${a}.property_type = 'land' THEN ${a}.land_area_sqm ELSE ${a}.area_sqm END`;

/**
 * Recomputes the flags of a batch's deals (SPEC §28.9), never deleting anything:
 * - **duplicate_of:** another live deal (not rejected, not rolled back) with the same parcel, or the same area, type,
 *   deal type and size (whole m²) with the price within 2 % and the date within 30 days; inside one batch only an
 *   earlier row counts. The lowest such id.
 * - **is_outlier:** price per m² outside 1.5 × IQR for the area, type and deal type, over the approved deals that may
 *   feed indicators plus this batch's live deals, once the group has at least 4.
 */
export async function recomputeFlags(trx: Knex.Transaction, batchId: number): Promise<void> {
  await trx.raw(
    `UPDATE market_transactions t SET duplicate_of = (
       SELECT o.id FROM market_transactions o
         LEFT JOIN market_transaction_batches ob ON ob.id = o.batch_id
        WHERE o.id <> t.id
          AND o.approval_status <> 'rejected' AND o.rolled_back_at IS NULL
          AND (ob.id IS NULL OR ob.status <> 'rolled_back')
          AND (o.batch_id IS DISTINCT FROM t.batch_id OR o.id < t.id)
          AND ((t.parcel_hash IS NOT NULL AND o.parcel_hash = t.parcel_hash)
            OR (o.admin_area_id = t.admin_area_id AND o.property_type = t.property_type AND o.deal_type = t.deal_type
                AND round(${SIZE_SQL("o")}) = round(${SIZE_SQL("t")})
                AND abs(o.final_price - t.final_price) <= ? * greatest(o.final_price, t.final_price)
                AND abs(o.deal_date - t.deal_date) <= ?))
        ORDER BY o.id LIMIT 1)
     WHERE t.batch_id = ?`,
    [DUPLICATE_PRICE_TOLERANCE, DUPLICATE_DAYS, batchId],
  );
  await trx.raw(
    `WITH ppm AS (
       SELECT t.id, t.batch_id, t.admin_area_id, t.property_type, t.deal_type, t.final_price / NULLIF(${SIZE_SQL("t")}, 0) AS v
         FROM market_transactions t
        WHERE (t.batch_id = ? AND t.approval_status <> 'rejected')
           OR t.id IN (SELECT a.id FROM market_transactions_approved a)
     ),
     g AS (
       SELECT admin_area_id, property_type, deal_type, count(*) AS n,
              percentile_cont(0.25) WITHIN GROUP (ORDER BY v) AS q1,
              percentile_cont(0.75) WITHIN GROUP (ORDER BY v) AS q3
         FROM ppm WHERE v IS NOT NULL GROUP BY admin_area_id, property_type, deal_type
     )
     UPDATE market_transactions t
        SET is_outlier = COALESCE(g.n >= ? AND p.v IS NOT NULL AND (p.v < g.q1 - ? * (g.q3 - g.q1) OR p.v > g.q3 + ? * (g.q3 - g.q1)), false)
       FROM ppm p LEFT JOIN g ON g.admin_area_id = p.admin_area_id AND g.property_type = p.property_type AND g.deal_type = p.deal_type
      WHERE t.id = p.id AND t.batch_id = ?`,
    [batchId, OUTLIER_MIN_DEALS, OUTLIER_IQR_FACTOR, OUTLIER_IQR_FACTOR, batchId],
  );
}

// ── Submitting, deciding, returning, rolling back ────────────────────────────

const notifyAll = async (trx: Knex.Transaction, ids: number[], kind: string, batchId: number, data: Record<string, unknown>) => {
  // The form number is the notification's display title (no office or deal details in notifications).
  const title = String(data.formNumber ?? "");
  for (const userId of [...new Set(ids)]) await notify(trx, userId, kind, { type: ENTITY, id: batchId }, { batchId, titleAr: title, titleEn: title, ...data });
};

export async function submitBatch(deps: Pick<ReferenceDeps, "db">, actor: Actor, batchId: number, ctx: Ctx): Promise<void> {
  await deps.db.transaction(async (trx) => {
    const b = await editableBatch(trx, actor, batchId);
    const n = Number((await trx("market_transactions").where({ batch_id: batchId }).count<Array<{ n: string }>>({ n: "*" }))[0]!.n);
    if (n === 0) throw new ReferenceDealsError("no_deals");
    // The signed paper is the evidence of a form batch; an Excel batch carries the office's file instead.
    if (b.source === "form" && !b.scan_storage_key) throw new ReferenceDealsError("scan_required");
    await recomputeFlags(trx, batchId);
    await trx("market_transaction_batches").where({ id: batchId }).update({ status: "awaiting_approval", submitted_by: actor.id, submitted_at: trx.fn.now(), reminded_at: null, updated_at: trx.fn.now() });
    await recordStatusChange(trx, { entityType: ENTITY, entityId: batchId, from: String(b.status), to: "awaiting_approval", actorUserId: actor.id });
    await recordAudit(trx, { actorUserId: actor.id, action: "reference_batch_submitted", entityType: ENTITY, entityId: batchId, after: { deals: n }, ipHash: ctx.ipHash });
    const approvers = await approversFor(trx, { submitted_by: actor.id, office_admin_area_id: b.office_admin_area_id });
    await notifyAll(trx, approvers, "reference_batch_submitted", batchId, { formNumber: b.form_number, count: n });
  });
}

async function awaitingForDecision(trx: Knex.Transaction, actor: Actor, batchId: number) {
  const b = await loadBatch(trx, actor, batchId, true);
  if (b.status !== "awaiting_approval") throw new ReferenceDealsError("not_awaiting");
  const block = await decideBlock(trx, actor, b);
  if (block) throw new ReferenceDealsError(block);
  return b;
}

export interface Decision {
  id: number;
  outcome: "approve" | "reject";
  reason?: string;
  verification?: "unverified" | "evidence_seen" | "dls_matched";
}

/** Approve all, or approve some and reject the rest (a reason each). Every pending deal must be decided. */
export async function decideBatch(db: Knex, actor: Actor, batchId: number, decisions: Decision[], ctx: Ctx): Promise<{ status: "approved" | "partially_approved"; approved: number; rejected: number }> {
  return db.transaction(async (trx) => {
    const b = await awaitingForDecision(trx, actor, batchId);
    const pending = (await trx("market_transactions").where({ batch_id: batchId, approval_status: "pending" }).pluck("id")).map(Number);
    const byId = new Map(decisions.map((d) => [d.id, d]));
    if (byId.size !== decisions.length || pending.length !== byId.size || pending.some((id) => !byId.has(id))) throw new ReferenceDealsError("decisions_incomplete");
    const approved = decisions.filter((d) => d.outcome === "approve");
    if (approved.length === 0) throw new ReferenceDealsError("none_approved");
    for (const d of decisions) {
      if (d.outcome === "approve") {
        await trx("market_transactions")
          .where({ id: d.id })
          .update({ approval_status: "approved", ...(d.verification ? { verification_status: d.verification } : {}), updated_at: trx.fn.now() });
      } else {
        await trx("market_transactions").where({ id: d.id }).update({ approval_status: "rejected", verification_status: "rejected", rejection_reason: d.reason!, updated_at: trx.fn.now() });
      }
    }
    const rejected = decisions.length - approved.length;
    const status = rejected === 0 ? "approved" : "partially_approved";
    await trx("market_transaction_batches").where({ id: batchId }).update({ status, decided_by: actor.id, decided_at: trx.fn.now(), updated_at: trx.fn.now() });
    await recordStatusChange(trx, { entityType: ENTITY, entityId: batchId, from: "awaiting_approval", to: status, actorUserId: actor.id, reason: rejected ? `${rejected} rejected` : null });
    await recordAudit(trx, {
      actorUserId: actor.id,
      action: status === "approved" ? "reference_batch_approved" : "reference_batch_partially_approved",
      entityType: ENTITY,
      entityId: batchId,
      after: { approved: approved.length, rejected, rejected_ids: decisions.filter((d) => d.outcome === "reject").map((d) => d.id) },
      ipHash: ctx.ipHash,
    });
    await notifyAll(trx, [Number(b.created_by)], "reference_batch_decided", batchId, { formNumber: b.form_number, status, approved: approved.length, rejected });
    return { status, approved: approved.length, rejected };
  });
}

export async function returnBatch(db: Knex, actor: Actor, batchId: number, note: string, ctx: Ctx): Promise<void> {
  await db.transaction(async (trx) => {
    const b = await awaitingForDecision(trx, actor, batchId);
    await trx("market_transaction_batches").where({ id: batchId }).update({ status: "returned", note, reminded_at: null, updated_at: trx.fn.now() });
    await recordStatusChange(trx, { entityType: ENTITY, entityId: batchId, from: "awaiting_approval", to: "returned", actorUserId: actor.id, reason: note });
    await recordAudit(trx, { actorUserId: actor.id, action: "reference_batch_returned", entityType: ENTITY, entityId: batchId, reason: note, ipHash: ctx.ipHash });
    await notifyAll(trx, [Number(b.created_by)], "reference_batch_returned", batchId, { formNumber: b.form_number, reason: note });
  });
}

/** Whole-batch rollback (super_admin, reason required): its deals stop feeding indicators. Nothing is deleted. */
export async function rollbackBatch(db: Knex, actor: Actor, batchId: number, reason: string, ctx: Ctx): Promise<{ deals: number }> {
  if (actor.role !== "super_admin") throw new ReferenceDealsError("forbidden");
  return db.transaction(async (trx) => {
    const b = await loadBatch(trx, actor, batchId, true);
    if (b.status !== "approved" && b.status !== "partially_approved") throw new ReferenceDealsError("not_decided");
    const deals = await trx("market_transactions").where({ batch_id: batchId }).whereNull("rolled_back_at").update({ rolled_back_at: trx.fn.now(), updated_at: trx.fn.now() });
    await trx("market_transaction_batches").where({ id: batchId }).update({ status: "rolled_back", updated_at: trx.fn.now() });
    await recordStatusChange(trx, { entityType: ENTITY, entityId: batchId, from: String(b.status), to: "rolled_back", actorUserId: actor.id, reason });
    await recordAudit(trx, { actorUserId: actor.id, action: "reference_batch_rolled_back", entityType: ENTITY, entityId: batchId, after: { deals }, reason, ipHash: ctx.ipHash });
    await notifyAll(trx, [Number(b.created_by), ...(b.submitted_by ? [Number(b.submitted_by)] : [])].filter((id) => id !== actor.id), "reference_batch_rolled_back", batchId, { formNumber: b.form_number, reason });
    return { deals };
  });
}

// ── The 48 h reminder ────────────────────────────────────────────────────────

const JOB_LOCK = 0x5e_f0_12_a0;

/**
 * Batches awaiting approval for 48 hours: one reminder to whoever may decide (SPEC §26, §28.9), once per submission
 * (`reminded_at`; a resubmission clears it). Under an advisory lock, so two processes never remind twice.
 */
export async function runReferenceReminders(db: Knex): Promise<{ skipped: boolean; reminded: number }> {
  return db.transaction(async (trx) => {
    const lock = await trx.raw<{ rows: Array<{ ok: boolean }> }>("SELECT pg_try_advisory_xact_lock(?) AS ok", [JOB_LOCK]);
    if (!lock.rows[0]?.ok) return { skipped: true, reminded: 0 };
    const due = (await trx("market_transaction_batches as b")
      .join("partner_offices as o", "o.id", "b.office_id")
      .where("b.status", "awaiting_approval")
      .whereNull("b.reminded_at")
      .whereRaw(`b.submitted_at <= now() - interval '${OVERDUE_HOURS} hours'`)
      .orderBy("b.id")
      .forUpdate("b")
      .skipLocked()
      .select("b.id", "b.form_number", "b.submitted_by", "o.office_admin_area_id")) as Array<{ id: number; form_number: string; submitted_by: number; office_admin_area_id: number }>;
    for (const b of due) {
      await notifyAll(trx, await approversFor(trx, b), "reference_batch_overdue", b.id, { formNumber: b.form_number });
      await trx("market_transaction_batches").where({ id: b.id }).update({ reminded_at: trx.fn.now() });
    }
    return { skipped: false, reminded: due.length };
  });
}

/**
 * Runs the reminder every `intervalMs` (default 15 minutes, like the availability job); a run does nothing while the
 * `reference_deals` flag is off. Returns a stop function.
 */
export function startReferenceReminderScheduler(db: Knex, opts: { intervalMs?: number; firstDelayMs?: number; log?: (m: string) => void } = {}): () => void {
  const log = opts.log ?? ((m: string) => console.log(m));
  let running = false;
  const tick = async () => {
    if (running || !referenceDealsEnabled()) return;
    running = true;
    try {
      const r = await runReferenceReminders(db);
      if (r.reminded) log(`Reference deals: ${r.reminded} overdue batch reminders`);
    } catch (error) {
      log(`Reference deal reminders failed: ${(error as Error).message}`);
    } finally {
      running = false;
    }
  };
  const first = setTimeout(() => void tick(), opts.firstDelayMs ?? 45_000);
  const every = setInterval(() => void tick(), opts.intervalMs ?? 15 * 60_000);
  first.unref();
  every.unref();
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
}

// ── For the audit browser and for 12b ────────────────────────────────────────

/** The audit browser (SPEC §9): a supervisor sees entries about offices and batches in their areas. */
export const referenceAuditScopes: AuditScopeProvider[] = [
  {
    entityType: "partner_office",
    inScopeIds: (db, actor) => whereAreaInScope(db("partner_offices as o").select("o.id"), actor, "o.office_admin_area_id"),
  },
  {
    entityType: ENTITY,
    inScopeIds: (db, actor) => whereAreaInScope(db("market_transaction_batches as b").join("partner_offices as o", "o.id", "b.office_id").select("b.id"), actor, "o.office_admin_area_id"),
  },
];

/**
 * The deals that may feed indicators (milestone 12b): approved, not rolled back, in an approved or partially approved
 * batch — the view `market_transactions_approved`. Staff-side only; public figures must be aggregates of at least
 * `PUBLIC_MIN_DEALS` deals from `PUBLIC_MIN_OFFICES` offices.
 */
export function approvedDeals(db: Db): Knex.QueryBuilder {
  return db("market_transactions_approved");
}
