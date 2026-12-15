import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import type { Knex } from "knex";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Role } from "../../../../app/kernel/shared";
import { seed, TEST_SEED } from "../../../db/seeds/01_dev_data";
import { createTestDb } from "../../../db/test/testDb";
import { requireSecrets } from "../../../kernel/env";
import { EncryptedDiskStorage } from "../../../kernel/services/privateStorage";
import { referenceDealsRouter } from "./api";
import { approvedDeals, issueFormNumber, runReferenceReminders } from "./batchService";
import { writeXlsx } from "./xlsxWriter";

/**
 * Milestone 12a (SPEC §28.9): partner offices and their reference deals, staff only. The API gate (flag, roles,
 * no-store), scope by the office's area, printed form numbers, deal checks, duplicate and outlier flags, the Excel
 * import with its unmatched report, the encrypted scan, two-step approval without self-approval, return, rollback
 * (excluded from the approved view), the 48 h reminder, and no personal or parcel details in plain text.
 */

let db: Knex;
let scanDir: string;
let as: { id: number; role: Role } | null = null;
const users: Record<string, { id: number; role: Role }> = {};
const areas = { abdoun: 0, irbid: 0 };

function buildApp(enabled = true) {
  const files = new EncryptedDiskStorage(scanDir, () => requireSecrets().encryptionKey);
  const a = express();
  a.use(express.json());
  a.use((_req, res, next) => {
    res.locals.session = as ? { familyId: "f", user: { id: as.id, name: "x", email: "x@aqar.test", role: as.role, locale: "ar", mustChangePassword: false } } : undefined;
    next();
  });
  a.use("/rd", referenceDealsRouter({ db, ipHashSecret: Buffer.alloc(32, 1), secrets: () => requireSecrets(), files, enabled }));
  return a;
}
let app: express.Express;
/** audit_log is append-only and ids restart per test: count only the rows a test wrote. */
let auditFrom = 0;
const audits = (action: string, entityId: number) => db("audit_log").where({ action, entity_id: entityId }).where("id", ">", auditFrom).count({ n: "*" }).first();

const login = (who: keyof typeof users | null) => {
  as = who ? users[who]! : null;
};
const ctx = { ipHash: null };
const pdf = () => Buffer.from(`%PDF-1.4\n1 0 obj << >> endobj\n% signed ${"-".repeat(64)}\ntrailer << >>\n%%EOF\n`);
const deal = (o: Record<string, unknown> = {}) => ({
  dealType: "sale",
  dealDate: "2026-03-10",
  propertyType: "apartment",
  adminAreaId: areas.abdoun,
  finalPrice: "100000",
  areaSqm: "150",
  evidenceType: "sale_contract_or_title_deed",
  ...o,
});

async function office(who: keyof typeof users = "amman", areaId = areas.abdoun, extra: Record<string, unknown> = {}): Promise<number> {
  login(who);
  const res = await request(app).post("/rd/offices").send({ nameAr: "مكتب الاختبار", officeAdminAreaId: areaId, ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.office.id as number;
}

async function batch(officeId: number, who: keyof typeof users = "amman", source: "form" | "excel" = "excel"): Promise<number> {
  const formNumber = await issueFormNumber(db, users[who]!, officeId, ctx);
  login(who);
  const res = await request(app).post("/rd/batches").send({ officeId, formNumber, source, periodFrom: "2026-01-01", periodTo: "2026-06-30" });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id as number;
}

async function addDeals(id: number, ...deals: Array<Record<string, unknown>>): Promise<number[]> {
  const ids: number[] = [];
  for (const d of deals) {
    const res = await request(app).post(`/rd/batches/${id}/deals`).send(deal(d));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    ids.push(res.body.id as number);
  }
  return ids;
}

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  for (const [k, email] of Object.entries({ admin: "admin@aqar.test", amman: "sup.amman@aqar.test", regions: "sup.regions@aqar.test", agent: "agent1@aqar.test", owner: "owner1@aqar.test" })) {
    const u = await db("users").where({ email }).first("id", "role");
    users[k] = { id: Number(u.id), role: u.role as Role };
  }
  const second = await db("users").where({ role: "super_admin" }).whereNot({ id: users.admin!.id }).first("id");
  if (second) users.admin2 = { id: Number(second.id), role: "super_admin" };
  areas.abdoun = Number((await db("admin_areas").where({ country_code: "JO", level: "area", name_ar: "عبدون" }).first("id")).id);
  areas.irbid = Number((await db("admin_areas").where({ country_code: "JO", level: "city", name_ar: "إربد" }).first("id")).id);
  scanDir = mkdtempSync(path.join(tmpdir(), "aqar-reference-scans-"));
  app = buildApp();
});

afterAll(async () => {
  rmSync(scanDir, { recursive: true, force: true });
  await db?.destroy();
});

beforeEach(async () => {
  await db.raw("TRUNCATE market_transactions, market_transaction_batches, partner_offices RESTART IDENTITY CASCADE");
  await db("notifications").where("kind", "like", "reference_batch_%").delete();
  auditFrom = Number((await db("audit_log").max({ m: "id" }).first())?.m ?? 0);
  login("amman");
});

describe("reference deals API gate", () => {
  it("answers 404 with the flag off, 401 without a session and 403 to listers, always no-store", async () => {
    const off = buildApp(false);
    expect((await request(off).get("/rd/batches")).status).toBe(404);
    login(null);
    expect((await request(app).get("/rd/batches")).status).toBe(401);
    for (const who of ["agent", "owner"] as const) {
      login(who);
      const res = await request(app).get("/rd/offices");
      expect(res.status).toBe(403);
      expect(res.headers["cache-control"]).toBe("private, no-store");
    }
    login("amman");
    const ok = await request(app).get("/rd/batches");
    expect(ok.status).toBe(200);
    expect(ok.headers["cache-control"]).toBe("private, no-store");
  });
});

describe("offices and scope", () => {
  it("creates offices only in the supervisor's areas, keeps the phone encrypted, and hides other areas' offices", async () => {
    login("amman");
    expect((await request(app).post("/rd/offices").send({ nameAr: "مكتب إربد", officeAdminAreaId: areas.irbid })).body).toMatchObject({ error: "office_area_invalid" });
    const id = await office("amman", areas.abdoun, { contactPhone: "0791234567", sharingConsentOn: "2026-12-01" });
    const row = await db("partner_offices").where({ id }).first();
    expect(row.contact_phone_encrypted).toBeTruthy();
    expect(JSON.stringify(row)).not.toContain("791234567");
    expect(row.sharing_terms_version).toBe("2026-12");

    const irbidOffice = await office("regions", areas.irbid);
    login("amman");
    expect(((await request(app).get("/rd/offices")).body.offices as Array<{ id: number }>).map((o) => o.id)).toEqual([id]);
    login("admin");
    expect((await request(app).get("/rd/offices")).body.offices).toHaveLength(2);

    const b = await batch(irbidOffice, "regions");
    login("amman");
    expect((await request(app).get(`/rd/batches/${b}`)).status).toBe(404);
    expect((await request(app).get("/rd/batches")).body.total).toBe(0);
    login("regions");
    const detail = (await request(app).get(`/rd/batches/${b}`)).body;
    expect(detail).toMatchObject({ id: b, status: "draft", can: { edit: true, submit: false } });
  });
});

describe("linking a partner office to a registered organization (SPEC §28.9, §3.1)", () => {
  it("stores organization_id, allows one partner office per organization in scope, and lists only unlinked ones", async () => {
    const insertOrg = async (slug: string, areaId: number) =>
      Number((await db("organizations").insert({ name_ar: `مكتب ${slug}`, slug, kind: "office", license_number: slug.toUpperCase(), office_admin_area_id: areaId }).returning("id"))[0].id);
    const abdounOrg = await insertOrg("rd-org-abdoun", areas.abdoun);
    const irbidOrg = await insertOrg("rd-org-irbid", areas.irbid);
    try {
      login("amman");
      const listed = (await request(app).get("/rd/offices")).body as { organizations: Array<{ id: number }> };
      expect(listed.organizations.map((o) => o.id)).toContain(abdounOrg);
      expect(listed.organizations.map((o) => o.id)).not.toContain(irbidOrg);
      expect((await request(app).post("/rd/offices").send({ nameAr: "مكتب إربد", officeAdminAreaId: areas.abdoun, organizationId: irbidOrg })).body).toMatchObject({ error: "organization_unknown" });

      const id = await office("amman", areas.abdoun, { organizationId: abdounOrg });
      expect(await db("partner_offices").where({ id }).first("organization_id")).toEqual({ organization_id: abdounOrg });
      expect(((await request(app).get("/rd/offices")).body.offices as Array<{ id: number; organizationId: number | null }>).find((o) => o.id === id)).toMatchObject({ organizationId: abdounOrg });
      expect(((await request(app).get("/rd/offices")).body.organizations as Array<{ id: number }>).map((o) => o.id)).not.toContain(abdounOrg);
      const again = await request(app).post("/rd/offices").send({ nameAr: "مكتب ثان", officeAdminAreaId: areas.abdoun, organizationId: abdounOrg });
      expect(again.status).toBe(409);
      expect(again.body).toMatchObject({ error: "organization_taken" });
      const audit = await db("audit_log").where({ action: "reference_office_created", entity_id: id }).where("id", ">", auditFrom).orderBy("id", "desc").first("after");
      expect(audit.after).toMatchObject({ organization_id: abdounOrg });
    } finally {
      await db.raw("TRUNCATE market_transactions, market_transaction_batches, partner_offices RESTART IDENTITY CASCADE");
      await db("organizations").whereIn("id", [abdounOrg, irbidOrg]).delete();
    }
  });
});

describe("form numbers and deal entry", () => {
  it("accepts only issued, unused form numbers", async () => {
    const id = await office();
    login("amman");
    expect((await request(app).post("/rd/batches").send({ officeId: id, formNumber: "TX-FORM-999999", source: "form", periodFrom: "2026-01-01", periodTo: "2026-06-30" })).body).toMatchObject({ error: "form_number_unknown" });
    const formNumber = await issueFormNumber(db, users.amman!, id, ctx);
    expect(formNumber).toMatch(/^TX-FORM-\d{6}$/);
    const body = { officeId: id, formNumber: formNumber.toLowerCase(), source: "form", periodFrom: "2026-01-01", periodTo: "2026-06-30" };
    expect((await request(app).post("/rd/batches").send(body)).status).toBe(201);
    expect((await request(app).post("/rd/batches").send(body)).status).toBe(409);
    expect(await audits("reference_form_downloaded", id)).toEqual({ n: "1" });
  });

  it("checks every deal, keeps the parcel encrypted, and lets only the creator edit", async () => {
    const b = await batch(await office());
    const bad = await request(app).post(`/rd/batches/${b}/deals`).send(deal({ dealDate: "2026-08-01" }));
    expect(bad.body).toMatchObject({ error: "out_of_period", fields: { dealDate: "out_of_period" } });
    expect((await request(app).post(`/rd/batches/${b}/deals`).send(deal({ areaSqm: "", evidenceType: "lease_contract" }))).body).toMatchObject({
      error: "invalid_input",
      fields: { areaSqm: "required", evidenceType: "not_for_deal" },
    });
    expect((await request(app).post(`/rd/batches/${b}/deals`).send(deal({ notes: "call 0791234567" }))).body.fields).toMatchObject({ notes: "contact_details" });

    const [dealId] = await addDeals(b, { parcelVillage: "12", parcelBasin: "3", parcelNumber: "456" });
    const row = await db("market_transactions").where({ id: dealId }).first();
    expect(row).toMatchObject({ currency: "JOD", approval_status: "pending", verification_status: "unverified" });
    expect(row.parcel_encrypted).toBeTruthy();
    expect(row.parcel_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain("456");
    const view = (await request(app).get(`/rd/batches/${b}`)).body;
    expect(view.deals[0]).toMatchObject({ parcel: { village: "12", basin: "3", parcel: "456" }, finalPrice: "100000.000" });

    login("admin");
    expect((await request(app).put(`/rd/batches/${b}/deals/${dealId}`).send(deal())).body).toMatchObject({ error: "not_editable" });
    login("amman");
    expect((await request(app).put(`/rd/batches/${b}/deals/${dealId}`).send(deal({ finalPrice: "99000" }))).status).toBe(200);
    expect((await request(app).delete(`/rd/batches/${b}/deals/${dealId}`)).status).toBe(200);
    expect(await db("market_transactions").where({ batch_id: b }).count({ n: "*" }).first()).toEqual({ n: "0" });
  });
});

describe("flags", () => {
  it("flags duplicates (same parcel, or same area/type/size with price within 2 % and date within 30 days) and IQR outliers, deleting nothing", async () => {
    const b = await batch(await office());
    const parcel = { parcelVillage: "1", parcelBasin: "2", parcelNumber: "3" };
    const [first, sameParcel, near, farPrice, , , , outlier] = await addDeals(
      b,
      { ...parcel },
      { ...parcel, areaSqm: "300", finalPrice: "250000", dealDate: "2026-05-01" },
      { finalPrice: "101500", dealDate: "2026-03-30" },
      { finalPrice: "110000" },
      { areaSqm: "160", finalPrice: "105000" },
      { areaSqm: "140", finalPrice: "95000" },
      { areaSqm: "155", finalPrice: "102000" },
      { areaSqm: "150", finalPrice: "600000" },
    );
    const rows = new Map((await db("market_transactions").where({ batch_id: b }).select("id", "duplicate_of", "is_outlier")).map((r) => [Number(r.id), r]));
    expect(rows.get(first!)!.duplicate_of).toBeNull();
    expect(Number(rows.get(sameParcel!)!.duplicate_of)).toBe(first);
    expect(Number(rows.get(near!)!.duplicate_of)).toBe(first);
    expect(rows.get(farPrice!)!.duplicate_of).toBeNull();
    expect(rows.get(outlier!)!.is_outlier).toBe(true);
    expect(rows.get(first!)!.is_outlier).toBe(false);
    expect(rows.size).toBe(8);
    expect((await request(app).get(`/rd/batches/${b}`)).body.flaggedCount).toBe(3);
  });
});

describe("Excel import", () => {
  const workbook = () =>
    writeXlsx([
      {
        name: "Deals",
        rows: [
          ["deal_type", "deal_date", "property_type", "governorate", "city", "area", "final_price", "area_sqm", "evidence_type"],
          ["sale", "2026-02-01", "apartment", "عمان", "", "عبدون", "90000", "120", "sale_contract_or_title_deed"],
          ["sale", "2026-02-02", "apartment", "عمان", "", "حي لا يوجد", "91000", "120", "sale_contract_or_title_deed"],
          ["sale", "2026-09-02", "apartment", "عمان", "", "عبدون", "92000", "120", "sale_contract_or_title_deed"],
          ["annual_lease", "2026-03-02", "apartment", "عمان", "", "عبدون", "6000", "110", "lease_contract"],
        ],
      },
    ]);

  it("reports per row on a dry run, then imports the valid rows and lists the unmatched areas", async () => {
    const b = await batch(await office());
    const dry = await request(app).post(`/rd/batches/${b}/excel?dryRun=1`).attach("file", workbook(), "deals.xlsx");
    expect(dry.status, JSON.stringify(dry.body)).toBe(200);
    expect(dry.body).toMatchObject({ dryRun: true, total: 4, valid: 2, inserted: 0 });
    expect(dry.body.rows.map((r: { line: number; ok: boolean }) => [r.line, r.ok])).toEqual([
      [2, true],
      [3, false],
      [4, false],
      [5, true],
    ]);
    expect(dry.body.rows[2].errors).toMatchObject({ dealDate: "out_of_period" });
    expect(dry.body.unmatched).toHaveLength(1);
    expect(dry.body.unmatched[0]).toMatchObject({ lines: [3] });
    expect(await db("market_transactions").where({ batch_id: b }).count({ n: "*" }).first()).toEqual({ n: "0" });

    const imp = await request(app).post(`/rd/batches/${b}/excel`).attach("file", workbook(), "deals.xlsx");
    expect(imp.body).toMatchObject({ dryRun: false, inserted: 2 });
    const stored = await db("market_transactions").where({ batch_id: b }).orderBy("id").select("admin_area_id", "governorate_id", "deal_type");
    expect(stored.map((r) => Number(r.admin_area_id))).toEqual([areas.abdoun, areas.abdoun]);
    expect(await audits("reference_excel_imported", b)).toEqual({ n: "1" });

    expect((await request(app).post(`/rd/batches/${b}/excel`).attach("file", Buffer.from("not a workbook at all, really not"), "x.xlsx")).body).toMatchObject({ error: "excel_invalid" });
  });
});

describe("scan, submission and approval", () => {
  it("needs the signed scan for a form batch; a supervisor's batch goes to the super_admin; partial approval; rollback leaves the approved view", async () => {
    // status_history and audit_log are append-only and batch ids restart per test: read only this test's rows.
    const since = Number((await db("status_history").max({ m: "id" }).first())?.m ?? 0);
    const auditSince = Number((await db("audit_log").max({ m: "id" }).first())?.m ?? 0);
    const b = await batch(await office(), "amman", "form");
    expect((await request(app).post(`/rd/batches/${b}/submit`)).body).toMatchObject({ error: "no_deals" });
    const [keep, drop] = await addDeals(b, {}, { finalPrice: "300000", areaSqm: "400" });
    expect((await request(app).post(`/rd/batches/${b}/submit`)).body).toMatchObject({ error: "scan_required" });
    expect((await request(app).post(`/rd/batches/${b}/scan`).attach("file", Buffer.from("plain text"), "x.txt")).status).toBeGreaterThanOrEqual(400);
    expect((await request(app).post(`/rd/batches/${b}/scan`).attach("file", pdf(), "scan.pdf")).status).toBe(200);
    const scan = await request(app).get(`/rd/batches/${b}/scan`).buffer(true);
    expect(scan.status).toBe(200);
    expect(scan.headers["content-disposition"]).toMatch(/^attachment;/);
    expect(await audits("reference_scan_viewed", b)).toEqual({ n: "1" });

    expect((await request(app).post(`/rd/batches/${b}/submit`)).status).toBe(200);
    expect(await db("notifications").where({ user_id: users.admin!.id, kind: "reference_batch_submitted", entity_id: b }).count({ n: "*" }).first()).toEqual({ n: "1" });
    expect((await request(app).post(`/rd/batches/${b}/deals`).send(deal())).body).toMatchObject({ error: "not_editable" });

    // The creator never decides their own batch; another area's supervisor doesn't even see it.
    expect((await request(app).post(`/rd/batches/${b}/decide`).send({ decisions: [{ id: keep, outcome: "approve" }, { id: drop, outcome: "approve" }] })).body).toMatchObject({ error: "self_approval" });
    expect((await request(app).get(`/rd/batches/${b}`)).body).toMatchObject({ decideBlock: "self_approval", can: { decide: false } });
    login("regions");
    expect((await request(app).post(`/rd/batches/${b}/decide`).send({ decisions: [{ id: keep, outcome: "approve" }] })).status).toBe(404);

    login("admin");
    expect((await request(app).post(`/rd/batches/${b}/decide`).send({ decisions: [{ id: keep, outcome: "approve" }] })).body).toMatchObject({ error: "decisions_incomplete" });
    expect((await request(app).post(`/rd/batches/${b}/decide`).send({ decisions: [{ id: keep, outcome: "reject" }, { id: drop, outcome: "reject", reason: "x" }] })).status).toBe(400);
    expect((await request(app).post(`/rd/batches/${b}/decide`).send({ decisions: [{ id: keep, outcome: "reject", reason: "no evidence" }, { id: drop, outcome: "reject", reason: "x" }] })).body).toMatchObject({
      error: "none_approved",
    });
    const decided = await request(app)
      .post(`/rd/batches/${b}/decide`)
      .send({ decisions: [{ id: keep, outcome: "approve", verification: "evidence_seen" }, { id: drop, outcome: "reject", reason: "no evidence" }] });
    expect(decided.body).toMatchObject({ status: "partially_approved", approved: 1, rejected: 1 });
    expect(await db("market_transactions").where({ id: drop }).first("approval_status", "verification_status", "rejection_reason")).toEqual({
      approval_status: "rejected",
      verification_status: "rejected",
      rejection_reason: "no evidence",
    });
    expect(((await approvedDeals(db).select("id")) as Array<{ id: number }>).map((r) => Number(r.id))).toEqual([keep]);
    expect(await db("notifications").where({ user_id: users.amman!.id, kind: "reference_batch_decided", entity_id: b }).count({ n: "*" }).first()).toEqual({ n: "1" });

    login("amman");
    expect((await request(app).post(`/rd/batches/${b}/rollback`).send({ reason: "wrong office" })).status).toBe(403);
    login("admin");
    expect((await request(app).post(`/rd/batches/${b}/rollback`).send({ reason: " " })).status).toBe(400);
    expect((await request(app).post(`/rd/batches/${b}/rollback`).send({ reason: "office sent another office's deals" })).body).toMatchObject({ deals: 2 });
    expect(await approvedDeals(db).count({ n: "*" }).first()).toEqual({ n: "0" });
    expect(await db("market_transactions").where({ batch_id: b }).count({ n: "*" }).first()).toEqual({ n: "2" });

    const history = (await db("status_history").where({ entity_type: "market_transaction_batch", entity_id: b }).where("id", ">", since).orderBy("id").select("to_status")).map((r) => r.to_status);
    expect(history).toEqual(["draft", "awaiting_approval", "partially_approved", "rolled_back"]);
    const audit = await db("audit_log").where({ entity_type: "market_transaction_batch", entity_id: b }).where("id", ">", auditSince).select("after", "before", "reason");
    expect(JSON.stringify(audit)).not.toMatch(/"village"|parcel_encrypted/);
  });

  it("a super_admin's batch is decided by a supervisor in scope, not by a super_admin; return sends it back for edits", async () => {
    const b = await batch(await office("admin"), "admin");
    await addDeals(b, {});
    expect((await request(app).post(`/rd/batches/${b}/submit`)).status).toBe(200);
    expect(await db("notifications").where({ user_id: users.amman!.id, kind: "reference_batch_submitted", entity_id: b }).count({ n: "*" }).first()).toEqual({ n: "1" });
    if (users.admin2) {
      login("admin2");
      expect((await request(app).get(`/rd/batches/${b}`)).body.decideBlock).toBe("not_approver");
    }
    login("regions");
    expect((await request(app).post(`/rd/batches/${b}/return`).send({ note: "x" })).status).toBe(404);
    login("amman");
    expect((await request(app).post(`/rd/batches/${b}/return`).send({ note: "Attach the signed page 2" })).status).toBe(200);
    expect(await db("market_transaction_batches").where({ id: b }).first("status", "note")).toEqual({ status: "returned", note: "Attach the signed page 2" });
    expect(await db("notifications").where({ user_id: users.admin!.id, kind: "reference_batch_returned", entity_id: b }).count({ n: "*" }).first()).toEqual({ n: "1" });

    login("admin");
    expect((await request(app).get(`/rd/batches/${b}`)).body.can).toMatchObject({ edit: true, submit: true });
    expect((await request(app).post(`/rd/batches/${b}/submit`)).status).toBe(200);
    expect((await request(app).post(`/rd/batches/${b}/decide`).send({ decisions: [{ id: 1, outcome: "approve" }] })).body).toMatchObject({ error: "self_approval" });
    login("amman");
    const dealId = (await db("market_transactions").where({ batch_id: b }).first("id")).id;
    expect((await request(app).post(`/rd/batches/${b}/decide`).send({ decisions: [{ id: dealId, outcome: "approve" }] })).body).toMatchObject({ status: "approved" });
    expect(await db("market_transaction_batches").where({ id: b }).first("decided_by")).toEqual({ decided_by: users.amman!.id });
  });
});

describe("48 h reminder", () => {
  it("reminds the approvers once per submission", async () => {
    const b = await batch(await office());
    await addDeals(b, {});
    expect((await request(app).post(`/rd/batches/${b}/submit`)).status).toBe(200);
    expect(await runReferenceReminders(db)).toEqual({ skipped: false, reminded: 0 });
    await db("market_transaction_batches").where({ id: b }).update({ submitted_at: db.raw("now() - interval '49 hours'") });
    expect((await request(app).get("/rd/batches")).body.items[0]).toMatchObject({ id: b, overdue: true });
    expect(await runReferenceReminders(db)).toEqual({ skipped: false, reminded: 1 });
    expect(await runReferenceReminders(db)).toEqual({ skipped: false, reminded: 0 });
    expect(await db("notifications").where({ user_id: users.admin!.id, kind: "reference_batch_overdue", entity_id: b }).count({ n: "*" }).first()).toEqual({ n: "1" });
    expect(await db("notifications").where({ user_id: users.amman!.id, kind: "reference_batch_overdue" }).count({ n: "*" }).first()).toEqual({ n: "0" });
  });
});
