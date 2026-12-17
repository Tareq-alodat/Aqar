import { randomBytes } from "node:crypto";
import { syncListings } from "../../db/test/listingCopy";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import express from "express";
import type { Knex } from "knex";
import { RateLimiterMemory } from "rate-limiter-flexible";
import sharp from "sharp";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addDays, todayIn } from "../../../app/modules/organizations/license";
import { COMMISSION_TERMS_VERSION } from "../../../app/modules/deals/shared";
import { DEV_PASSWORD, seed, TEST_SEED } from "../../db/seeds/01_dev_data";
import { createTestDb } from "../../db/test/testDb";
import { env, requireSecrets } from "../../kernel/env";
import { createAuthCookies } from "../../kernel/services/authCookies";
import { createAuthService } from "../../kernel/services/authService";
import { runAvailabilityJob } from "../moderation/services/availabilityService";
import { listingSubmitBlock } from "./services/licenseService";
import { refreshListingRisk } from "../listings/services/riskChecks";
import { EncryptedDiskStorage } from "../../kernel/services/privateStorage";
import { createLimiters } from "../../kernel/services/rateLimitService";
import { LocalDiskStorage } from "../../kernel/services/storageService";
import { createApiRouter } from "../../app/api";

/**
 * Milestone 7c: agent registration and office licences (SPEC §3, §9, §26). Registration and
 * routing by office area, the review queue and screen (scope, 404 outside it), decisions with
 * history, audit and notifications, requests for more information and answers, approval
 * (company created or linked, role change, session revocation, logo published), private
 * documents (encrypted, audited, PDFs as downloads), the pending-agent and licence submission
 * blocks, renewal, the grace period and the reminder job, and privacy of public output.
 */

let db: Knex;
let app: express.Express;
const files = new EncryptedDiskStorage(env.PRIVATE_UPLOAD_DIR, () => requireSecrets().encryptionKey);

function buildApp() {
  const limiters = createLimiters();
  for (const k of ["api", "uploads", "authIp", "loginEmail"] as const) limiters[k] = new RateLimiterMemory({ keyPrefix: `${k}_agents`, points: 1_000_000, duration: 60 });
  const auth = createAuthService({ db, secrets: { jwtSecret: randomBytes(32), refreshTokenSecret: randomBytes(32) }, limiters, phoneSecrets: () => requireSecrets() });
  const storage = new LocalDiskStorage("./uploads");
  const agents = { db, files, publicStorage: storage, phoneSecrets: () => requireSecrets() };
  const a = express();
  a.use(
    "/api/v1",
    createApiRouter({
      isProduction: true,
      checkDatabase: vi.fn().mockResolvedValue("ok" as const),
      auth: { service: auth, cookies: createAuthCookies({ secure: false }) },
      limiters,
      db,
      views: { secret: randomBytes(32), secure: false },
      submission: { db, storage, phoneSecrets: () => requireSecrets(), submissionsPerDay: 100 },
      backoffice: { db, ipHashSecret: randomBytes(32), phoneSecrets: () => requireSecrets(), agents },
      agents,
    }),
  );
  return a;
}

const cookieOf = (res: request.Response) => ((res.headers["set-cookie"] as unknown as string[]) ?? []).map((c) => c.split(";")[0]).join("; ");
async function login(email: string): Promise<string> {
  const res = await request(app).post("/api/v1/auth/login").send({ email, password: DEV_PASSWORD });
  expect(res.status, `login ${email}`).toBe(200);
  return cookieOf(res);
}
const userId = async (email: string) => (await db("users").where({ email }).first("id")).id as number;
const areaId = async (level: string, nameAr: string) => (await db("admin_areas").where({ country_code: "JO", level, name_ar: nameAr }).first("id")).id as number;

const pdf = (label = "licence") => Buffer.from(`%PDF-1.4\n1 0 obj << >> endobj\n% ${label} ${"-".repeat(64)}\ntrailer << >>\n%%EOF\n`);
const png = (color = "#336699") => sharp({ create: { width: 300, height: 200, channels: 3, background: color } }).png().toBuffer();
const today = () => todayIn();

/** A multipart registration (or answer) with the given fields and files. */
function multipart(r: request.Test, fields: Record<string, string | string[]>, attach: Array<[string, Buffer, string]>) {
  for (const [k, v] of Object.entries(fields)) for (const one of Array.isArray(v) ? v : [v]) r.field(k, one);
  for (const [k, buf, name] of attach) r.attach(k, buf, name);
  return r;
}

const registration = (over: Record<string, string> = {}) => ({
  applicantType: "company",
  companyNameAr: "مكتب الاختبار العقاري",
  companyNameEn: "Test Realty",
  licenseNumber: "dls-٢٠٢٦-٥٥",
  licenseExpiresOn: addDays(today(), 365),
  commercialRegistrationNumber: "CR-9001",
  contactPhone: "0791234567",
  officeAreaId: "0",
  ...over,
});

let ids: { admin: number; amman: number; regions: number; owner1: number; owner2: number; owner3: number; agent1: number; abdoun: number; irbid: number };
let admin: string;

beforeAll(() => {
  db = createTestDb();
  app = buildApp();
});
afterAll(async () => {
  await db.destroy();
});

beforeEach(async () => {
  await seed(db, TEST_SEED);
  ids = {
    admin: await userId("admin@aqar.test"),
    amman: await userId("sup.amman@aqar.test"),
    regions: await userId("sup.regions@aqar.test"),
    owner1: await userId("owner1@aqar.test"),
    owner2: await userId("owner2@aqar.test"),
    owner3: await userId("owner3@aqar.test"),
    agent1: await userId("agent1@aqar.test"),
    abdoun: (await db("admin_areas").where({ country_code: "JO", name_ar: "عبدون" }).first("id")).id,
    irbid: await areaId("city", "إربد"),
  };
  admin = await login("admin@aqar.test");
});

const apply = (cookie: string, fields: Record<string, string | string[]>, attach: Array<[string, Buffer, string]>) =>
  multipart(request(app).post("/api/v1/my/agent-application").set("Cookie", cookie), fields, attach);

describe("registration (SPEC §3)", () => {
  it("registers through 'I'm an agent', routes by the office area, stores documents encrypted and tells the supervisor", async () => {
    const reg = await request(app).post("/api/v1/auth/register").send({ name: "وكيل جديد", email: "fresh.agent@aqar.test", password: "a-long-password-123", asAgent: true });
    expect(reg.status).toBe(201);
    const cookie = cookieOf(reg);
    const me = await userId("fresh.agent@aqar.test");
    // Registered as an agent: no listings until approved.
    expect((await listingSubmitBlock(db, me)).block).toBe("agent_approval_pending");

    const res = await apply(cookie, registration({ officeAreaId: String(ids.abdoun) }), [
      ["license", pdf(), "licence.pdf"],
      ["commercial_registration", await png(), "cr.png"],
      ["logo", await png("#0e7c66"), "logo.png"],
    ]);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const app1 = await db("agent_applications").where({ id: res.body.id }).first();
    expect(app1).toMatchObject({ status: "submitted", assigned_supervisor_id: ids.amman, license_number: "DLS-2026-55", kind: "registration" });
    expect(app1.contact_phone_encrypted).not.toContain("791234567");

    const docs = await db("agent_application_documents").where({ application_id: res.body.id }).orderBy("id");
    expect(docs.map((d: { kind: string; content_type: string }) => `${d.kind}:${d.content_type}`)).toEqual(["license:application/pdf", "commercial_registration:image/webp", "logo:image/webp"]);
    for (const d of docs) {
      const onDisk = readFileSync(path.join(env.PRIVATE_UPLOAD_DIR, d.storage_key));
      expect(onDisk.subarray(0, 4).toString()).toBe("AQF1");
      expect(onDisk.includes(Buffer.from("%PDF"))).toBe(false);
      expect(existsSync(path.join("uploads", d.storage_key))).toBe(false);
    }
    expect((await files.get(docs[0].storage_key)).equals(pdf())).toBe(true);

    const history = await db("status_history").where({ entity_type: "agent_application", entity_id: res.body.id }).select("from_status", "to_status");
    expect(history).toEqual([{ from_status: null, to_status: "submitted" }]);
    const actions = await db("audit_log").where({ entity_type: "agent_application", entity_id: res.body.id }).orderBy("id").pluck("action");
    expect(actions).toEqual(["agent_application_submitted", "agent_application_assigned"]);
    expect(await db("notifications").where({ user_id: ids.amman, kind: "agent_application_assigned", entity_id: res.body.id }).count({ n: "*" }).first()).toEqual({ n: "1" });

    // The applicant's view: their own data, no staff internals.
    const mine = await request(app).get("/api/v1/my/agent-application").set("Cookie", cookie);
    expect(mine.status).toBe(200);
    expect(mine.headers["cache-control"]).toBe("private, no-store");
    expect(mine.body.registration).toMatchObject({ status: "submitted", hasContactPhone: true, documents: expect.any(Array) });
    expect(JSON.stringify(mine.body)).not.toMatch(/storage|storageKey|assigned|history|note|0791234567|\+962791234567/i);
    // One open registration at a time.
    expect((await apply(cookie, registration({ officeAreaId: String(ids.abdoun) }), [["license", pdf(), "l.pdf"], ["commercial_registration", pdf("cr"), "c.pdf"]])).body.error).toBe("application_open");
  });

  it("checks the fields and the documents; refused requests leave no files", async () => {
    // owner1's earlier registration was rejected: they may apply again.
    const owner = await login("owner1@aqar.test");
    const before = readdirSync(path.join(env.PRIVATE_UPLOAD_DIR, "agent-docs")).length;
    const area = String(ids.abdoun);
    const cases: Array<[Record<string, string>, Array<[string, Buffer, string]>, string]> = [
      [registration({ officeAreaId: area, commercialRegistrationNumber: "" }), [["license", pdf(), "l.pdf"]], "invalid_input"],
      [registration({ officeAreaId: area, licenseExpiresOn: addDays(today(), -1) }), [["license", pdf(), "l.pdf"], ["commercial_registration", pdf(), "c.pdf"]], "license_expiry_past"],
      [registration({ officeAreaId: area }), [["commercial_registration", pdf(), "c.pdf"]], "license_document_required"],
      [registration({ officeAreaId: area }), [["license", pdf(), "l.pdf"]], "commercial_registration_document_required"],
      [registration({ officeAreaId: area }), [["license", Buffer.from("not a pdf or image at all, just text padding padding"), "l.pdf"], ["commercial_registration", pdf(), "c.pdf"]], "document_invalid"],
      [registration({ officeAreaId: area }), [["license", pdf(), "l.pdf"], ["commercial_registration", pdf(), "c.pdf"], ["logo", pdf(), "logo.pdf"]], "document_unsupported"],
      [registration({ officeAreaId: "99999999" }), [["license", pdf(), "l.pdf"], ["commercial_registration", pdf(), "c.pdf"]], "area_invalid"],
      [registration({ officeAreaId: area, contactPhone: "12" }), [["license", pdf(), "l.pdf"], ["commercial_registration", pdf(), "c.pdf"]], "invalid_input"],
    ];
    for (const [fields, attach, code] of cases) {
      const res = await apply(owner, fields, attach);
      expect(res.body.error, `${code}: ${JSON.stringify(res.body)}`).toBe(code);
    }
    // An individual agent's own office: the commercial registration is optional.
    const ok = await apply(owner, registration({ officeAreaId: area, applicantType: "individual", commercialRegistrationNumber: "" }), [["license", await png(), "l.png"]]);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(readdirSync(path.join(env.PRIVATE_UPLOAD_DIR, "agent-docs")).length).toBe(before + 1);
    // Staff and agents don't register.
    expect((await apply(await login("agent1@aqar.test"), registration({ officeAreaId: area }), [["license", pdf(), "l.pdf"], ["commercial_registration", pdf(), "c.pdf"]])).body.error).toBe("forbidden");
  });
});

describe("review (SPEC §3, §9)", () => {
  const owner2App = async () => (await db("agent_applications").where({ user_id: ids.owner2, kind: "registration" }).first("id")).id as number;

  it("queues by scope; out of scope is a 404; opening starts the review; super_admin sees the unassigned queue", async () => {
    const sup = await login("sup.amman@aqar.test");
    const q = await request(app).get("/api/v1/backoffice/agent-applications").set("Cookie", sup);
    expect(q.status).toBe(200);
    expect(q.headers["cache-control"]).toBe("private, no-store");
    expect(q.body.items.map((i: { applicant: string }) => i.applicant)).toEqual(["رنا يوسف"]);
    expect((await request(app).get("/api/v1/backoffice/agent-applications?queue=unassigned").set("Cookie", sup)).status).toBe(403);

    const irbidApp = (await db("agent_applications").where({ user_id: ids.owner3 }).first("id")).id;
    for (const p of ["", "/contact", "/documents/1"]) expect((await request(app).get(`/api/v1/backoffice/agent-applications/${irbidApp}${p}`).set("Cookie", sup)).status).toBe(404);

    const id = await owner2App();
    const review = await request(app).get(`/api/v1/backoffice/agent-applications/${id}`).set("Cookie", sup);
    expect(review.status).toBe(200);
    expect(review.body.review).toMatchObject({ status: "under_review", blocked: null, licenseNumber: "DLS-2026-1187", companyMatches: [] });
    // No document keys and no phone (field names such as "contact_phone" in requestableFields are fine).
    expect(JSON.stringify(review.body)).not.toMatch(/storage_key|storageKey|contact_phone_(encrypted|hash)|\+96279000030|790000301/);
    expect(await db("status_history").where({ entity_type: "agent_application", entity_id: id }).orderBy("id").pluck("to_status")).toEqual(["submitted", "under_review"]);

    const queue = await request(app).get("/api/v1/backoffice/agent-applications?queue=unassigned").set("Cookie", admin);
    expect(queue.body.items).toEqual([expect.objectContaining({ applicant: "سلمى الحسن", overdue: true })]);
    // Listers never reach the back office.
    expect((await request(app).get("/api/v1/backoffice/agent-applications").set("Cookie", await login("owner2@aqar.test"))).status).toBe(403);
  });

  it("documents: staff in scope only, PDFs as downloads, every view audited; the phone view is audited too", async () => {
    const sup = await login("sup.amman@aqar.test");
    const id = await owner2App();
    const docs = await db("agent_application_documents").where({ application_id: id }).orderBy("id").select("id", "kind");
    const pdfRes = await request(app).get(`/api/v1/backoffice/agent-applications/${id}/documents/${docs[0].id}`).set("Cookie", sup).buffer(true);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers["content-type"]).toBe("application/pdf");
    expect(pdfRes.headers["content-disposition"]).toMatch(/^attachment; filename="license-/);
    expect(pdfRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(pdfRes.headers["cache-control"]).toBe("private, no-store");
    expect(pdfRes.headers["content-security-policy"]).toContain("sandbox");
    const img = await request(app).get(`/api/v1/backoffice/agent-applications/${id}/documents/${docs[1].id}`).set("Cookie", sup);
    expect(img.headers["content-disposition"]).toMatch(/^inline;/);
    // A document of another application through this one's URL: not found.
    const other = (await db("agent_application_documents").whereNot({ application_id: id }).first("id")).id;
    expect((await request(app).get(`/api/v1/backoffice/agent-applications/${id}/documents/${other}`).set("Cookie", admin)).status).toBe(404);

    const phone = await request(app).get(`/api/v1/backoffice/agent-applications/${id}/contact`).set("Cookie", sup);
    expect(phone.body.phone).toBe("+962790000301");
    const audited = await db("audit_log").where({ entity_type: "agent_application", entity_id: id, actor_user_id: ids.amman }).orderBy("id").pluck("action");
    expect(audited).toEqual(["agent_document_viewed", "agent_document_viewed", "agent_application_contact_viewed"]);
    expect(JSON.stringify(await db("audit_log").where({ entity_id: id, entity_type: "agent_application" }).pluck("after"))).not.toContain("+96279");
  });

  it("request more information → the answer must change what was asked → back to the same supervisor", async () => {
    const sup = await login("sup.amman@aqar.test");
    const id = await owner2App();
    const ask = (body: object) => request(app).post(`/api/v1/backoffice/agent-applications/${id}/request-info`).set("Cookie", sup).send(body);
    expect((await ask({ reason: "", fields: ["license_document"] })).body.error).toBe("invalid_input");
    expect((await ask({ reason: "أرفق صورة أوضح", fields: [] })).body.error).toBe("invalid_input");
    expect((await ask({ reason: "أرفق صورة أوضح للرخصة وحدّث تاريخ الانتهاء", fields: ["license_document", "license_expires_on"] })).status).toBe(200);
    const note = await db("notifications").where({ user_id: ids.owner2, kind: "agent_application_info_requested" }).first("data");
    // Fields are kept in their fixed order.
    expect(note.data).toMatchObject({ reason: "أرفق صورة أوضح للرخصة وحدّث تاريخ الانتهاء", fields: ["license_expires_on", "license_document"] });
    // Not decidable while waiting for the applicant.
    expect((await request(app).post(`/api/v1/backoffice/agent-applications/${id}/approve`).set("Cookie", sup).send({ confirmLicenseChecked: true })).body.error).toBe("not_reviewable");

    const owner = await login("owner2@aqar.test");
    const current = (await request(app).get("/api/v1/my/agent-application").set("Cookie", owner)).body.registration;
    expect(current).toMatchObject({ status: "info_requested", requestedFields: ["license_expires_on", "license_document"] });
    const base = {
      applicantType: "company",
      companyNameAr: current.companyNameAr,
      companyNameEn: current.companyNameEn,
      licenseNumber: current.licenseNumber,
      licenseExpiresOn: current.licenseExpiresOn,
      commercialRegistrationNumber: current.commercialRegistrationNumber,
      contactPhone: "0790000301",
      officeAreaId: String(current.officeAreaId),
    };
    const answer = (fields: Record<string, string | string[]>, attach: Array<[string, Buffer, string]>) =>
      multipart(request(app).post(`/api/v1/my/agent-application/${id}/answer`).set("Cookie", owner), fields, attach);
    const licenseDoc = current.documents.find((d: { kind: string }) => d.kind === "license").id;

    const same = await answer(base, []);
    expect(same.body).toEqual({ error: "requested_unchanged", unchanged: ["license_expires_on", "license_document"] });
    // Only the document changed: the date is still unchanged.
    expect((await answer({ ...base, removeDocuments: String(licenseDoc) }, [["license", await png("#eeeeee"), "new.png"]])).body).toEqual({ error: "requested_unchanged", unchanged: ["license_expires_on"] });
    // Removing the only licence copy without a new one is refused.
    expect((await answer({ ...base, licenseExpiresOn: addDays(today(), 400), removeDocuments: String(licenseDoc) }, [])).body.error).toBe("license_document_required");
    const ok = await answer({ ...base, licenseExpiresOn: addDays(today(), 400), removeDocuments: String(licenseDoc) }, [["license", await png("#eeeeee"), "new.png"]]);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await db("agent_applications").where({ id }).first("status", "assigned_supervisor_id")).toEqual({ status: "under_review", assigned_supervisor_id: ids.amman });
    expect(await db("agent_application_documents").where({ id: licenseDoc }).first("removed_at")).not.toEqual({ removed_at: null });
    expect(await db("notifications").where({ user_id: ids.amman, kind: "agent_application_answered" }).count({ n: "*" }).first()).toEqual({ n: "1" });
    // Asked straight from `submitted` (the review screen was not opened first), then answered.
    expect(await db("status_history").where({ entity_type: "agent_application", entity_id: id }).orderBy("id").pluck("to_status")).toEqual(["submitted", "info_requested", "under_review"]);
  });

  it("approve: licence checked, company created and verified, role change ends sessions, logo published; listings before stay owner listings", async () => {
    const sup = await login("sup.amman@aqar.test");
    const id = await owner2App();
    const ownerCookie = await login("owner2@aqar.test");
    const approve = (body: object) => request(app).post(`/api/v1/backoffice/agent-applications/${id}/approve`).set("Cookie", sup).send(body);
    expect((await approve({})).body.error).toBe("confirm_license_checked");
    // Another supervisor (not the assignee, outside the scope) can't.
    expect((await request(app).post(`/api/v1/backoffice/agent-applications/${id}/approve`).set("Cookie", await login("sup.regions@aqar.test")).send({ confirmLicenseChecked: true })).status).toBe(404);

    const res = await approve({ confirmLicenseChecked: true, note: "تم التحقق من الرخصة في نظام الدائرة" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const company = await db("organizations").where({ id: res.body.organizationId }).first();
    expect(company).toMatchObject({ is_verified: true, license_verified_by: ids.amman, license_number: "DLS-2026-1187", kind: "company", office_admin_area_id: ids.abdoun });
    expect(company.logo_url).toMatch(/^\/uploads\/companies\/\d+\/logo-[0-9a-f]{16}\.webp$/);
    expect(existsSync(path.join("uploads", company.logo_url.replace("/uploads/", "")))).toBe(true);
    expect(await db("users").where({ id: ids.owner2 }).first("role")).toEqual({ role: "agent" });
    // The applicant is the new organization's first member (SPEC §3.1), audited both ways.
    expect(await db("organization_members").where({ user_id: ids.owner2 }).whereNull("removed_at").first("organization_id", "added_by")).toEqual({ organization_id: company.id, added_by: ids.amman });
    expect(await db("audit_log").where({ entity_type: "organization", entity_id: company.id, action: "org_member_added" }).count({ n: "*" }).first()).toEqual({ n: "1" });
    // Role change → the refresh token families are revoked (one sign-out).
    expect(await db("refresh_tokens").where({ user_id: ids.owner2 }).whereNull("revoked_at").count({ n: "*" }).first()).toEqual({ n: "0" });
    expect((await request(app).post("/api/v1/auth/refresh").set("Cookie", ownerCookie)).status).toBe(401);
    expect(await db("notifications").where({ user_id: ids.owner2, kind: "agent_application_approved" }).count({ n: "*" }).first()).toEqual({ n: "1" });
    const after = await db("audit_log").where({ entity_type: "agent_application", entity_id: id, action: "agent_application_approved" }).first("after");
    expect(after.after).toMatchObject({ license_checked: true, company_mode: "new", note: "تم التحقق من الرخصة في نظام الدائرة" });
    expect(await db("audit_log").where({ entity_type: "organization", entity_id: company.id, action: "organization_created" }).count({ n: "*" }).first()).toEqual({ n: "1" });

    // A listing owner2 published as an owner stays an owner listing (first name, no company).
    const ownerListing = await db("properties").where({ owner_id: ids.owner2, status: "published" }).first("id", "commission_payer_type");
    if (ownerListing) {
      expect(ownerListing.commission_payer_type).toBe("owner");
      const detail = await request(app).get(`/api/v1/listings/${ownerListing.id}`);
      expect(detail.body.listing.owner).toMatchObject({ role: "owner", name: "رنا", company: null });
    }
    // A second application with the same licence number cannot create another company.
    await db("users").where({ id: ids.owner3 }).update({ role: "owner" });
    await db("agent_applications").where({ user_id: ids.owner3 }).update({ license_number: "DLS-2026-1187", status: "under_review", status_reason: null, requested_fields: null, assigned_supervisor_id: ids.regions });
    const owner3App = (await db("agent_applications").where({ user_id: ids.owner3 }).first("id")).id;
    const regions = await login("sup.regions@aqar.test");
    expect((await request(app).post(`/api/v1/backoffice/agent-applications/${owner3App}/approve`).set("Cookie", regions).send({ confirmLicenseChecked: true })).body.error).toBe("license_taken");
    const linked = await request(app).post(`/api/v1/backoffice/agent-applications/${owner3App}/approve`).set("Cookie", regions).send({ confirmLicenseChecked: true, companyMode: "link", companyId: company.id });
    expect(linked.status, JSON.stringify(linked.body)).toBe(200);
    expect(await db("organization_members").where({ user_id: ids.owner3 }).whereNull("removed_at").first("organization_id")).toEqual({ organization_id: company.id });
  });

  it("reject needs a reason, notifies with it, and the applicant may apply again; reassignment is the super_admin's, with a reason", async () => {
    const sup = await login("sup.amman@aqar.test");
    const id = await owner2App();
    expect((await request(app).post(`/api/v1/backoffice/agent-applications/${id}/reject`).set("Cookie", sup).send({ reason: " " })).body.error).toBe("invalid_input");
    expect((await request(app).post(`/api/v1/backoffice/agent-applications/${id}/assignment`).set("Cookie", sup).send({ supervisorId: null, reason: "x" })).status).toBe(403);
    expect((await request(app).post(`/api/v1/backoffice/agent-applications/${id}/assignment`).set("Cookie", admin).send({ supervisorId: ids.regions, reason: "x" })).body.error).toBe("invalid_assignee");
    expect((await request(app).post(`/api/v1/backoffice/agent-applications/${id}/assignment`).set("Cookie", admin).send({ supervisorId: null, reason: "إجازة" })).status).toBe(200);
    expect((await request(app).post(`/api/v1/backoffice/agent-applications/${id}/reject`).set("Cookie", sup).send({ reason: "x" })).body.error).toBe("not_assignee");
    expect((await request(app).post(`/api/v1/backoffice/agent-applications/${id}/reject`).set("Cookie", admin).send({ reason: "الرخصة لا تخص هذا المكتب" })).status).toBe(200);
    const n = await db("notifications").where({ user_id: ids.owner2, kind: "agent_application_rejected" }).first("data");
    expect(n.data.reason).toBe("الرخصة لا تخص هذا المكتب");
    const mine = await request(app).get("/api/v1/my/agent-application").set("Cookie", await login("owner2@aqar.test"));
    expect(mine.body).toMatchObject({ canApply: true, registration: { status: "rejected", statusReason: "الرخصة لا تخص هذا المكتب" } });
  });
});

describe("office licence: grace period, block, renewal, reminders (SPEC §3, §26)", () => {
  const setExpiry = async (daysFromToday: number) => {
    const company = (await db("organization_members").where({ user_id: ids.agent1 }).whereNull("removed_at").first("organization_id")).organization_id;
    await db("organizations").where({ id: company }).update({ license_expires_on: addDays(today(), daysFromToday), license_reminded_on: null });
    return company as number;
  };

  it("grace: the agent still submits, the supervisor confirms the renewal before approving; after grace: no submit or resubmit", async () => {
    await setExpiry(-3);
    expect(await listingSubmitBlock(db, ids.agent1)).toMatchObject({ block: null, license: { status: { state: "grace" } } });
    // One of agent1's published listings back in review (as after a price edit).
    const pending = await db("properties").where({ owner_id: ids.agent1, status: "published" }).orderBy("id").first("id", "assigned_supervisor_id");
    await db("properties").where({ id: pending.id }).update({ status: "pending", review_started_at: db.fn.now() });
    await syncListings(db); // OR-0b: the services read the listing
    // A submit re-checks the risk flags (SPEC §31); here the status was set directly, so re-check it the same way.
    await db.transaction((trx) => refreshListingRisk(trx, pending.id));
    const reviewer = pending.assigned_supervisor_id === ids.amman ? await login("sup.amman@aqar.test") : admin;
    const queue = await request(app).get("/api/v1/backoffice/listings?queue=all").set("Cookie", admin);
    expect(queue.body.items.find((i: { id: number }) => i.id === pending.id)).toMatchObject({ riskFlags: expect.arrayContaining([{ type: "licence_grace", level: "warning" }]) });
    const review = await request(app).get(`/api/v1/backoffice/listings/${pending.id}`).set("Cookie", admin);
    expect(review.body.review.submitterLicense).toMatchObject({ state: "grace", graceUntil: addDays(today(), 12) });
    const approve = (body: object) => request(app).post(`/api/v1/backoffice/listings/${pending.id}/approve`).set("Cookie", reviewer).send({ confirmLocation: true, confirmContactDetails: true, ...body });
    expect((await approve({})).body.error).toBe("confirm_license");
    expect((await approve({ confirmLicenseRenewal: true })).status).toBe(200);
    expect((await db("audit_log").where({ entity_type: "listing", entity_id: pending.id, action: "listing_approved" }).first("after")).after).toMatchObject({ license_renewal_confirmed: true, license_state: "grace" });
    expect(await db("listing_risk_flags").where({ property_id: pending.id, type: "licence_grace" }).first("status", "reason")).toEqual({ status: "resolved", reason: "renewal checked" });

    // After the grace period: blocked, also for resubmitting; existing listings stay.
    await setExpiry(-16);
    expect((await listingSubmitBlock(db, ids.agent1)).block).toBe("license_expired");
    const draft = await db("properties").where({ owner_id: ids.agent1 }).whereIn("status", ["draft", "returned"]).first("id");
    const cookie = await login("agent1@aqar.test");
    if (draft) {
      const res = await request(app).post(`/api/v1/my/listings/${draft.id}/submit`).set("Cookie", cookie).send({ acceptTerms: true, termsVersion: COMMISSION_TERMS_VERSION });
      expect(res.body.error).toBe("license_expired");
    }
    expect(await db("properties").where({ owner_id: ids.agent1, status: "published" }).count({ n: "*" }).first()).not.toEqual({ n: "0" });
  });

  it("a pending agent registration blocks the owner's resubmit too", async () => {
    await db("users").where({ id: ids.owner1 }).update({ agent_signup_at: db.fn.now() });
    const returned = await db("properties").where({ owner_id: ids.owner1, status: "returned" }).first("id");
    expect(returned, "seed has a returned listing for owner1").toBeTruthy();
    const res = await request(app).post(`/api/v1/my/listings/${returned.id}/submit`).set("Cookie", await login("owner1@aqar.test")).send({ acceptTerms: true, termsVersion: COMMISSION_TERMS_VERSION });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("agent_approval_pending");
  });

  it("renewal: a later expiry with the licence copy, approved by the supervisor, updates the office and ends the block", async () => {
    const companyId = await setExpiry(-20);
    const cookie = await login("agent1@aqar.test");
    const renew = (fields: Record<string, string>, attach: Array<[string, Buffer, string]>) => multipart(request(app).post("/api/v1/my/agent-application/renewal").set("Cookie", cookie), fields, attach);
    expect((await renew({ licenseNumber: "DEV-0001", licenseExpiresOn: addDays(today(), -25) }, [["license", pdf(), "l.pdf"]])).body.error).toBe("license_expiry_past");
    expect((await renew({ licenseNumber: "DEV-0001", licenseExpiresOn: addDays(today(), 365) }, [])).body.error).toBe("license_document_required");
    const ok = await renew({ licenseNumber: "DEV-0001", licenseExpiresOn: addDays(today(), 365) }, [["license", pdf("renewed"), "l.pdf"]]);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect((await renew({ licenseNumber: "DEV-0001", licenseExpiresOn: addDays(today(), 366) }, [["license", pdf(), "l.pdf"]])).body.error).toBe("renewal_open");
    const row = await db("agent_applications").where({ id: ok.body.id }).first("kind", "assigned_supervisor_id", "organization_id");
    expect(row).toEqual({ kind: "renewal", assigned_supervisor_id: ids.amman, organization_id: companyId });

    const sup = await login("sup.amman@aqar.test");
    const review = await request(app).get(`/api/v1/backoffice/agent-applications/${ok.body.id}`).set("Cookie", sup);
    expect(review.body.review).toMatchObject({ kind: "renewal", company: { id: companyId, license: { state: "expired" } }, requestableFields: expect.not.arrayContaining(["company_name"]) });
    expect((await request(app).post(`/api/v1/backoffice/agent-applications/${ok.body.id}/approve`).set("Cookie", sup).send({ confirmLicenseChecked: true })).status).toBe(200);
    const c = await db("organizations").where({ id: companyId }).first(db.raw("to_char(license_expires_on, 'YYYY-MM-DD') AS e"), "license_verified_by", "license_reminded_on");
    expect(c).toEqual({ e: addDays(today(), 365), license_verified_by: ids.amman, license_reminded_on: null });
    expect((await listingSubmitBlock(db, ids.agent1)).block).toBeNull();
    expect(await db("notifications").where({ user_id: ids.agent1, kind: "license_renewal_approved" }).count({ n: "*" }).first()).toEqual({ n: "1" });
  });

  it("reminders: from 7 days before expiry, every 2 days, to every agent of the office, once per run even with two instances", async () => {
    const companyId = await setExpiry(7);
    const agents = (await db("organization_members").where({ organization_id: companyId }).whereNull("removed_at").pluck("user_id")) as number[];
    expect(agents.length).toBe(2);
    // Other offices (the seeded office in its grace period, agent.grace@) were already reminded today.
    await db("organizations").whereNot({ id: companyId }).update({ license_reminded_on: today() });
    const reminders = () => db("notifications").whereIn("kind", ["license_expiring", "license_grace"]).count({ n: "*" }).first();
    const [a, b] = await Promise.all([runAvailabilityJob(db), runAvailabilityJob(db)]);
    expect(a.licenseReminders + b.licenseReminders).toBe(1);
    expect(await reminders()).toEqual({ n: "2" });
    expect((await runAvailabilityJob(db)).licenseReminders).toBe(0); // same day
    // A day later: still nothing; two days later: again.
    await db("organizations").where({ id: companyId }).update({ license_reminded_on: addDays(today(), -1) });
    expect((await runAvailabilityJob(db)).licenseReminders).toBe(0);
    await db("organizations").where({ id: companyId }).update({ license_reminded_on: addDays(today(), -2) });
    expect((await runAvailabilityJob(db)).licenseReminders).toBe(1);
    // In grace: the grace reminder; after the grace period: none.
    await setExpiry(-2);
    expect((await runAvailabilityJob(db)).licenseReminders).toBe(1);
    const last = await db("notifications").where({ user_id: agents[0], kind: "license_grace" }).first("data");
    expect(last.data).toMatchObject({ expiresOn: addDays(today(), -2), graceUntil: addDays(today(), 13) });
    await setExpiry(-16);
    expect((await runAvailabilityJob(db)).licenseReminders).toBe(0);
    await setExpiry(8);
    expect((await runAvailabilityJob(db)).licenseReminders).toBe(0);
  });
});

describe("offices' licences list (back office)", () => {
  it("staff only, private and paged; a bad page is a 400 with the field", async () => {
    const res = await request(app).get("/api/v1/backoffice/licenses").set("Cookie", admin);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(Array.isArray(res.body.items)).toBe(true);
    expect((await request(app).get("/api/v1/backoffice/licenses?page=0").set("Cookie", admin)).body).toEqual({ error: "invalid_input", fields: { page: "invalid_input" } });
    expect((await request(app).get("/api/v1/backoffice/licenses").set("Cookie", await login("owner1@aqar.test"))).status).toBe(403);
    expect((await request(app).get("/api/v1/backoffice/licenses")).status).toBe(401);
    expect((await request(app).get("/api/v1/backoffice/licenses/extra").set("Cookie", admin)).body).toEqual({ error: "not_found" });
  });
});

describe("privacy of public output", () => {
  it("licence and registration numbers, document keys and office phones never appear in public listing responses", async () => {
    const listing = await db("properties").where({ owner_id: ids.agent1, status: "published" }).first("id");
    const res = await request(app).get(`/api/v1/listings/${listing.id}`);
    expect(res.status).toBe(200);
    expect(res.body.listing.owner.company).toMatchObject({ verified: true });
    const text = JSON.stringify(res.body);
    for (const secret of ["DEV-0001", "DEV-CR-0001", "license", "commercial_registration", "agent-docs", "+96279000030"]) expect(text).not.toContain(secret);
  });
});
