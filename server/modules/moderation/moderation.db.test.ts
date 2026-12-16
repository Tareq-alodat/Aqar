import { mkdtempSync, rmSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import type { Knex } from "knex";
import { RateLimiterMemory } from "rate-limiter-flexible";
import sharp from "sharp";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { COMMISSION_TERMS_VERSION } from "../../../app/modules/deals/shared";
import { DEV_PASSWORD, seed, TEST_SEED } from "../../db/seeds/01_dev_data";
import { createTestDb } from "../../db/test/testDb";
import { requireSecrets } from "../../kernel/env";
import { createAuthCookies } from "../../kernel/services/authCookies";
import { createAuthService } from "../../kernel/services/authService";
import { resolveContactNumber } from "../listings";
import { protectPhone } from "../../kernel/services/cryptoService";
import { createLimiters } from "../../kernel/services/rateLimitService";
import { LocalDiskStorage } from "../../kernel/services/storageService";
import { createApiRouter } from "../../app/api";
import { syncListings } from "../../db/test/listingCopy";

/**
 * Milestone 7b: moderation (SPEC §4.2, §8.1, §9, §26). Queues per role and scope, the review
 * view (true pin, private, contact details flagged), approve / reject / return with
 * status_history + audit_log + notification in one transaction, the self-review guard, the
 * assignee rule, "show phone" (audited), the lister's choice of supervisor, resubmission
 * (requested fields must change; the supervisor may change once) and notifications.
 */

let db: Knex;
let app: express.Express;
const uploadDir = mkdtempSync(path.join(tmpdir(), "aqar-mod-"));
const TERMS = { acceptTerms: true, termsVersion: COMMISSION_TERMS_VERSION };
let ABDOUN = { lng: 0, lat: 0 };

function buildApp() {
  const limiters = createLimiters();
  for (const k of ["api", "uploads", "authIp", "loginEmail"] as const) limiters[k] = new RateLimiterMemory({ keyPrefix: `${k}_mod`, points: 1_000_000, duration: 60 });
  const auth = createAuthService({ db, secrets: { jwtSecret: randomBytes(32), refreshTokenSecret: randomBytes(32) }, limiters, phoneSecrets: () => requireSecrets() });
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
      submission: { db, storage: new LocalDiskStorage(uploadDir), phoneSecrets: () => requireSecrets(), submissionsPerDay: 100 },
      backoffice: { db, ipHashSecret: randomBytes(32), phoneSecrets: () => requireSecrets() },
    }),
  );
  return a;
}

async function login(email: string): Promise<string> {
  const res = await request(app).post("/api/v1/auth/login").send({ email, password: DEV_PASSWORD });
  expect(res.status, `login ${email}`).toBe(200);
  return ((res.headers["set-cookie"] as unknown as string[]) ?? []).map((c) => c.split(";")[0]).join("; ");
}

const jpeg = () => sharp({ create: { width: 400, height: 300, channels: 3, background: { r: 90, g: 120, b: 150 } } }).jpeg().toBuffer();
const userId = async (email: string) => (await db("users").where({ email }).first("id")).id as number;

let cookies: Record<"admin" | "amman" | "regions" | "owner1" | "owner2" | "amman2", string>;
let ids: { admin: number; amman: number; regions: number; owner1: number; amman2: number };

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  app = buildApp();
  const c = await db("admin_areas").where({ country_code: "JO", name_ar: "عبدون" }).first(db.raw("ST_X(centroid::geometry) AS lng"), db.raw("ST_Y(centroid::geometry) AS lat"));
  ABDOUN = { lng: Number(Number(c.lng).toFixed(6)), lat: Number(Number(c.lat).toFixed(6)) };

  // A second supervisor for Amman city: in scope, but not the assignee of the seeded listings.
  const hash = (await db("users").where({ email: "sup.amman@aqar.test" }).first("password_hash")).password_hash;
  const [sup2] = await db("users").insert({ email: "sup.amman2@aqar.test", name: "مشرف ثانٍ", role: "supervisor", password_hash: hash }).returning("id");
  const phone = protectPhone("0790000777", "JO", requireSecrets());
  await db("supervisor_profiles").insert({ user_id: sup2.id, work_phone_e164: "+962790000777", title_ar: "مشرف عمّان ٢", title_en: "Amman supervisor 2" });
  await db("users").where({ id: sup2.id }).update({ phone_encrypted: phone.encrypted, phone_hash: phone.hash });
  const amman = await db("admin_areas").where({ country_code: "JO", level: "city", name_ar: "عمان" }).first("id");
  await db("supervisor_scopes").insert({ supervisor_id: sup2.id, admin_area_id: amman.id });

  ids = {
    admin: await userId("admin@aqar.test"),
    amman: await userId("sup.amman@aqar.test"),
    regions: await userId("sup.regions@aqar.test"),
    owner1: await userId("owner1@aqar.test"),
    amman2: sup2.id,
  };
  cookies = {
    admin: await login("admin@aqar.test"),
    amman: await login("sup.amman@aqar.test"),
    regions: await login("sup.regions@aqar.test"),
    owner1: await login("owner1@aqar.test"),
    owner2: await login("owner2@aqar.test"),
    amman2: await login("sup.amman2@aqar.test"),
  };
});
afterAll(async () => {
  await db.destroy();
  rmSync(uploadDir, { recursive: true, force: true });
});

const bo = (cookie: string) => ({
  queue: (q = "") => request(app).get(`/api/v1/backoffice/listings${q}`).set("Cookie", cookie),
  review: (id: number) => request(app).get(`/api/v1/backoffice/listings/${id}`).set("Cookie", cookie),
  approve: (id: number, body: object = {}) => request(app).post(`/api/v1/backoffice/listings/${id}/approve`).set("Cookie", cookie).send(body),
  reject: (id: number, body: object) => request(app).post(`/api/v1/backoffice/listings/${id}/reject`).set("Cookie", cookie).send(body),
  ret: (id: number, body: object) => request(app).post(`/api/v1/backoffice/listings/${id}/return`).set("Cookie", cookie).send(body),
  contact: (id: number) => request(app).get(`/api/v1/backoffice/listings/${id}/contact`).set("Cookie", cookie),
  reassign: (id: number, body: object) => request(app).post(`/api/v1/backoffice/listings/${id}/assignment`).set("Cookie", cookie).send(body),
  type: (id: number, body: object) => request(app).post(`/api/v1/backoffice/listings/${id}/type`).set("Cookie", cookie).send(body),
});

const my = (cookie: string) => ({
  create: () => request(app).post("/api/v1/my/listings").set("Cookie", cookie).send({ propertyType: "apartment", listingType: "sale", rentPeriod: null }),
  patch: (id: number, step: string, data: object) => request(app).patch(`/api/v1/my/listings/${id}`).set("Cookie", cookie).send({ step, data }),
  upload: async (id: number) => request(app).post(`/api/v1/my/listings/${id}/images`).set("Cookie", cookie).attach("image", await jpeg(), "p.jpg"),
  supervisors: (id: number) => request(app).get(`/api/v1/my/listings/${id}/supervisors`).set("Cookie", cookie),
  submit: (id: number, body: object = TERMS) => request(app).post(`/api/v1/my/listings/${id}/submit`).set("Cookie", cookie).send(body),
  notifications: () => request(app).get("/api/v1/my/notifications").set("Cookie", cookie),
  read: (body: object) => request(app).post("/api/v1/my/notifications/read").set("Cookie", cookie).send(body),
});

/**
 * owner1 submits a complete listing in Abdoun (Amman city); returns its id. It goes to sup.amman
 * by the lister's choice (automatic assignment would pick the second Amman supervisor, who has
 * fewer open listings).
 */
async function submitted(body: object = { ...TERMS, supervisorId: ids.amman }): Promise<number> {
  const m = my(cookies.owner1);
  const id = (await m.create()).body.id as number;
  await m.patch(id, "location", { point: ABDOUN });
  await m.patch(id, "details", { price: 99000, titleAr: "شقة للبيع في عبدون", descriptionAr: "شقة واسعة" });
  expect((await m.upload(id)).status).toBe(201);
  const res = await m.submit(id, body);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return id;
}

const historyOf = (id: number) => db("status_history").where({ entity_type: "listing", entity_id: id }).orderBy("id").select("from_status", "to_status", "actor_user_id", "reason");
const auditOf = (id: number, action: string) => db("audit_log").where({ entity_type: "listing", entity_id: id, action }).orderBy("id").select("actor_user_id", "before", "after", "reason", "ip_hash");

describe("queues (SPEC §9)", () => {
  it("a supervisor sees the pending listings assigned to them; the super_admin sees all and the unassigned queue", async () => {
    const mine = await bo(cookies.amman).queue();
    expect(mine.status).toBe(200);
    expect(mine.headers["cache-control"]).toBe("private, no-store");
    expect(mine.body.queue).toBe("mine");
    expect(mine.body.items.length).toBeGreaterThan(0);
    for (const item of mine.body.items) expect(item.assignee?.id ?? ids.amman).toBe(ids.amman);
    const assigned = await db("properties").where({ status: "pending", assigned_supervisor_id: ids.amman }).count({ n: "*" }).first();
    expect(mine.body.total).toBe(Number(assigned!.n));

    const all = await bo(cookies.admin).queue("?queue=all");
    expect(all.body.total).toBe(Number((await db("properties").where({ status: "pending" }).count({ n: "*" }).first())!.n));
    const unassigned = await bo(cookies.admin).queue("?queue=unassigned");
    expect(unassigned.body.items.every((i: { assignee: unknown }) => i.assignee === null)).toBe(true);
    // The pending listing pinned across the border has no area → the super_admin's queue, flagged for location review.
    expect(unassigned.body.items.some((i: { riskFlags: Array<{ type: string }> }) => i.riskFlags.some((f) => f.type === "location_review"))).toBe(true);

    expect((await bo(cookies.amman).queue("?queue=unassigned")).status).toBe(403);
    expect((await bo(cookies.amman).queue(`?queue=all&supervisor=${ids.regions}`)).status).toBe(403);
    expect((await bo(cookies.owner1).queue()).status).toBe(403);
  });

  it("orders oldest first, marks overdue (> 48 h) and flags contact details in the text", async () => {
    const all = (await bo(cookies.admin).queue("?queue=all")).body.items as Array<{ submittedAt: string; overdue: boolean; contactDetails: boolean; waitingHours: number }>;
    const times = all.map((i) => i.submittedAt);
    expect([...times].sort()).toEqual(times);
    expect(all.filter((i) => i.overdue).every((i) => i.waitingHours > 48)).toBe(true);
    expect(all.some((i) => i.overdue)).toBe(true);
    expect(all.some((i) => i.contactDetails)).toBe(true);
  });

  it("status=open: every open listing assigned to me, newest-updated first; mine only", async () => {
    const res = await bo(cookies.amman).queue("?queue=mine&status=open");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toMatchObject({ queue: "mine", status: "open" });
    const items = res.body.items as Array<{ id: number; status: string; updatedAt: string; assignee: { id: number } | null }>;
    const open = await db("properties").where({ assigned_supervisor_id: ids.amman }).whereIn("status", ["pending", "returned", "published", "reserved"]).pluck("status");
    expect(res.body.total).toBe(open.length);
    // More than the pending queue: the seed assigns published listings to sup.amman too.
    expect(open.some((s: string) => s !== "pending")).toBe(true);
    for (const item of items) {
      expect(["pending", "returned", "published", "reserved"]).toContain(item.status);
      expect(item.assignee?.id).toBe(ids.amman);
    }
    const times = items.map((i) => i.updatedAt);
    expect([...times].sort().reverse()).toEqual(times);
    // The pending queue is unchanged by default and says so.
    expect((await bo(cookies.amman).queue("?queue=mine")).body.status).toBe("pending");

    // A personal workload view, not a moderation queue: other queues, a supervisor filter or no queue → 400.
    for (const q of ["?queue=all&status=open", "?status=open", "?queue=unassigned&status=open", "?queue=mine&status=sold"]) {
      expect((await bo(cookies.amman).queue(q)).status, q).toBe(400);
    }
    expect((await bo(cookies.admin).queue(`?queue=mine&status=open&supervisor=${ids.amman}`)).status).toBe(400);
    expect((await bo(cookies.admin).queue("?queue=mine&status=open")).status).toBe(200);
  });
});

describe("review view", () => {
  it("shows the true pin, all address fields and the contact-detail spans to staff in scope; out of scope is a 404", async () => {
    const flagged = await db("properties").where({ status: "pending" }).where("description_ar", "like", "%0790009998%").first("id", "assigned_supervisor_id");
    const res = await bo(cookies.amman).review(flagged.id);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    const r = res.body.review;
    expect(r.listing.location.point).toMatchObject({ lng: expect.any(Number), lat: expect.any(Number) });
    expect(r.contacts.description_ar[0]).toMatchObject({ kind: "phone" });
    expect(r.blocked).toBeNull();
    // Never the phone itself in the review view.
    expect(JSON.stringify(r)).not.toMatch(/owner_phone|\+9627\d{8}/);
    // Another supervisor whose scope does not contain it: not found.
    expect((await bo(cookies.regions).review(flagged.id)).status).toBe(404);
    // A supervisor in scope but not the assignee can look, not decide.
    expect((await bo(cookies.amman2).review(flagged.id)).body.review.blocked).toBe("not_assignee");
  });
});

describe("decisions", () => {
  it("approve publishes, records status history + audit + notification together; contact details need a confirmation", async () => {
    const id = await submitted();
    expect((await db("properties").where({ id }).first("assigned_supervisor_id")).assigned_supervisor_id).toBe(ids.amman);
    // Not the assignee (in scope) → 403; out of scope → 404; the lister → 403 (not staff).
    expect((await bo(cookies.amman2).approve(id)).body.error).toBe("not_assignee");
    expect((await bo(cookies.regions).approve(id)).status).toBe(404);
    expect((await bo(cookies.owner1).approve(id)).status).toBe(403);

    const res = await bo(cookies.amman).approve(id, { note: "checked photos" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const row = await db("properties").where({ id }).first("status", "published_at", "status_reason");
    expect(row).toMatchObject({ status: "published", status_reason: null });
    expect(row.published_at).toBeTruthy();
    expect((await historyOf(id)).at(-1)).toMatchObject({ from_status: "pending", to_status: "published", actor_user_id: ids.amman });
    const [audit] = await auditOf(id, "listing_approved");
    expect(audit).toMatchObject({ actor_user_id: ids.amman, after: { status: "published", note: "checked photos" } });
    expect(audit!.ip_hash).toMatch(/^[0-9a-f]{64}$/);
    const note = await db("notifications").where({ user_id: ids.owner1, kind: "listing_published", entity_id: id }).first("data");
    expect(note.data).toMatchObject({ listingId: id, titleAr: "شقة للبيع في عبدون" });
    // Now public; deciding again → 409.
    expect((await request(app).get(`/api/v1/listings/${id}`)).status).toBe(200);
    expect((await bo(cookies.amman).approve(id)).status).toBe(409);

    // Contact details in the text: refused without the confirmation, audited when confirmed.
    const flagged = await db("properties").where({ status: "pending" }).where("description_ar", "like", "%0790009998%").first("id", "assigned_supervisor_id");
    const reviewer = flagged.assigned_supervisor_id === ids.amman ? cookies.amman : cookies.admin;
    expect((await bo(reviewer).approve(flagged.id)).body.error).toBe("confirm_contact_details");
    expect((await db("properties").where({ id: flagged.id }).first("status")).status).toBe("pending");
    expect((await bo(reviewer).approve(flagged.id, { confirmContactDetails: true })).status).toBe(200);
    expect((await auditOf(flagged.id, "listing_approved"))[0]!.after).toMatchObject({ contact_details_confirmed: true });
  });

  it("a listing flagged for location review needs the location confirmed; the flag is then resolved by the approver", async () => {
    const flagged = await db("listing_risk_flags as f").join("properties as p", "p.id", "f.property_id").where({ "p.status": "pending", "f.type": "location_review", "f.status": "open" }).first("p.id", "f.id as flag_id");
    expect((await bo(cookies.admin).approve(flagged.id)).body.error).toBe("confirm_location");
    expect((await bo(cookies.admin).approve(flagged.id, { confirmLocation: true })).status).toBe(200);
    expect(await db("properties").where({ id: flagged.id }).first("status")).toEqual({ status: "published" });
    expect(await db("listing_risk_flags").where({ id: flagged.flag_id }).first("status", "reason", "decided_by")).toEqual({ status: "resolved", reason: "location checked", decided_by: ids.admin });
  });

  it("reject needs a reason; it is final, shown to the lister and recorded", async () => {
    const id = await submitted();
    expect((await bo(cookies.amman).reject(id, { reason: "   " })).status).toBe(400);
    expect((await bo(cookies.amman).reject(id, { reason: "Duplicate of an existing listing" })).status).toBe(200);
    expect(await db("properties").where({ id }).first("status", "status_reason")).toEqual({ status: "rejected", status_reason: "Duplicate of an existing listing" });
    expect((await historyOf(id)).at(-1)).toMatchObject({ to_status: "rejected", reason: "Duplicate of an existing listing" });
    expect((await auditOf(id, "listing_rejected"))[0]).toMatchObject({ reason: "Duplicate of an existing listing" });
    // Never public, and the lister can't resubmit it.
    expect((await request(app).get(`/api/v1/listings/${id}`)).status).toBe(404);
    expect((await my(cookies.owner1).submit(id)).body.error).toBe("not_editable");
    expect((await my(cookies.owner1).patch(id, "details", { price: 1 })).status).toBe(409);
  });

  it("a decision and its records are saved together or not at all", async () => {
    const id = await submitted();
    const before = (await historyOf(id)).length;
    // Make the notification insert (the last step) fail inside the transaction; NOT VALID: new rows only.
    await db.raw("ALTER TABLE notifications ADD CONSTRAINT notifications_test_block CHECK (kind <> 'listing_rejected') NOT VALID");
    try {
      const res = await bo(cookies.amman).reject(id, { reason: "x" });
      expect(res.status).toBe(500);
    } finally {
      await db.raw("ALTER TABLE notifications DROP CONSTRAINT notifications_test_block");
    }
    expect((await db("properties").where({ id }).first("status")).status).toBe("pending");
    expect(await historyOf(id)).toHaveLength(before);
    expect(await auditOf(id, "listing_rejected")).toHaveLength(0);
  });

  it("staff never decide on their own listing, the super_admin included", async () => {
    const id = await submitted();
    const original = await db("properties").where({ id }).first("owner_id");
    try {
      await db("properties").where({ id }).update({ owner_id: ids.admin });
      await syncListings(db, [id]);
      expect((await bo(cookies.admin).approve(id)).body.error).toBe("own_listing");
      expect((await bo(cookies.admin).review(id)).body.review.blocked).toBe("own_listing");
      // …but may route it to a supervisor whose scope covers it (needs another reviewer).
      expect((await bo(cookies.admin).reassign(id, { supervisorId: ids.amman2, reason: "Needs another reviewer" })).status).toBe(200);
      await db("properties").where({ id }).update({ owner_id: ids.amman, assigned_supervisor_id: ids.amman });
      await syncListings(db, [id]);
      expect((await bo(cookies.amman).reject(id, { reason: "x" })).body.error).toBe("own_listing");
    } finally {
      await db("properties").where({ id }).update({ owner_id: original.owner_id, assigned_supervisor_id: ids.amman });
      await syncListings(db, [id]);
    }
  });
});

describe("return for changes and resubmission", () => {
  it("needs a reason and at least one field; the lister must change those fields before resubmitting; same supervisor", async () => {
    const id = await submitted();
    const b = bo(cookies.amman);
    expect((await b.ret(id, { reason: "Add photos", fields: [] })).body.fields).toMatchObject({ fields: "fields_required" });
    expect((await b.ret(id, { reason: "", fields: ["photos"] })).body.fields).toMatchObject({ reason: "reason_required" });
    expect((await b.ret(id, { reason: "x", fields: ["nope"] })).status).toBe(400);
    const res = await b.ret(id, { reason: "Describe the floor and add a kitchen photo", fields: ["description", "photos"], note: "lister was polite" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const row = await db("properties").where({ id }).first("status", "status_reason", "returned_fields", "returned_snapshot", "commission_terms_accepted_at");
    expect(row).toMatchObject({ status: "returned", returned_fields: ["description", "photos"] });
    expect(Object.keys(row.returned_snapshot).sort()).toEqual(["description", "photos"]);
    expect((await auditOf(id, "listing_returned"))[0]!.after).toEqual({ status: "returned", fields: ["description", "photos"], note: "lister was polite" });
    const notified = await db("notifications").where({ user_id: ids.owner1, kind: "listing_returned", entity_id: id }).first("data");
    expect(notified.data).toMatchObject({ reason: "Describe the floor and add a kitchen photo", fields: ["description", "photos"] });
    // Returned listings are not public; the lister edits them in the wizard.
    expect((await request(app).get(`/api/v1/listings/${id}`)).status).toBe(404);

    const m = my(cookies.owner1);
    // Nothing changed yet → both fields reported.
    const unchanged = await m.submit(id);
    expect(unchanged.body.error).toBe("requested_unchanged");
    expect(unchanged.body.missing.map((x: { field: string }) => x.field).sort()).toEqual(["returned.description", "returned.photos"]);
    await m.patch(id, "details", { descriptionAr: "شقة واسعة في الطابق الثالث" });
    expect((await m.submit(id)).body.missing.map((x: { field: string }) => x.field)).toEqual(["returned.photos"]);
    expect((await m.upload(id)).status).toBe(201);
    const ok = await m.submit(id);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);

    const after = await db("properties").where({ id }).first("status", "status_reason", "returned_fields", "assigned_supervisor_id", "commission_terms_accepted_at");
    expect(after).toMatchObject({ status: "pending", status_reason: null, returned_fields: null, assigned_supervisor_id: ids.amman });
    // A resubmission is not a new submission (the terms record and the daily count are unchanged).
    expect(after.commission_terms_accepted_at.getTime()).toBe(row.commission_terms_accepted_at.getTime());
    expect((await historyOf(id)).slice(-2)).toMatchObject([
      { from_status: "pending", to_status: "returned" },
      { from_status: "returned", to_status: "pending", actor_user_id: ids.owner1 },
    ]);
    expect(await auditOf(id, "listing_resubmitted")).toHaveLength(1);

    // The new reviewer sees the earlier reason, requested fields and the note in the history.
    const history = (await bo(cookies.amman).review(id)).body.review.history as Array<{ kind: string; reason?: string; fields?: string[]; note?: string }>;
    expect(history.some((h) => h.kind === "status" && h.reason === "Describe the floor and add a kitchen photo")).toBe(true);
    expect(history.some((h) => h.kind === "returned_fields" && h.note === "lister was polite" && h.fields?.includes("photos"))).toBe(true);
  });

  it("the lister may change the supervisor once on resubmission, only to an available one in scope", async () => {
    const id = await submitted();
    await bo(cookies.amman).ret(id, { reason: "Fix the title", fields: ["title"] });
    const m = my(cookies.owner1);
    const choice = (await m.supervisors(id)).body;
    expect(choice.currentId).toBe(ids.amman);
    expect(choice.canChange).toBe(true);
    expect(choice.supervisors.map((s: { id: number }) => s.id).sort()).toEqual([ids.amman, ids.amman2].sort());
    // Name and title only: no phones or emails.
    expect(Object.keys(choice.supervisors[0]).sort()).toEqual(["id", "name", "titleAr", "titleEn"]);

    await m.patch(id, "details", { titleAr: "شقة مميزة للبيع في عبدون" });
    expect((await m.submit(id, { ...TERMS, supervisorId: ids.regions })).body.error).toBe("supervisor_unavailable");
    expect((await m.submit(id, { ...TERMS, supervisorId: ids.amman2 })).status).toBe(200);
    expect((await db("properties").where({ id }).first("assigned_supervisor_id", "supervisor_changed_by_lister"))).toEqual({
      assigned_supervisor_id: ids.amman2,
      supervisor_changed_by_lister: true,
    });
    expect(await auditOf(id, "listing_supervisor_changed_by_lister")).toHaveLength(1);
    // The public contact follows the new assignee.
    const listing = await db("properties").where({ id }).first("id", "admin_area_id", "country_code", "assigned_supervisor_id");
    const contact = await resolveContactNumber(db, {
      id,
      adminAreaId: listing.admin_area_id,
      countryCode: listing.country_code.trim(),
      assignedSupervisorId: listing.assigned_supervisor_id,
    });
    expect(contact?.phone).toBe("+962790000777");

    // Returned again: the one change is used.
    await bo(cookies.amman2).ret(id, { reason: "Fix the title again", fields: ["title"] });
    expect((await m.supervisors(id)).body.canChange).toBe(false);
    await m.patch(id, "details", { titleAr: "شقة رائعة للبيع في عبدون" });
    expect((await m.submit(id, { ...TERMS, supervisorId: ids.amman })).body.error).toBe("supervisor_change_used");
    expect((await m.submit(id)).status).toBe(200);
    expect((await db("properties").where({ id }).first("assigned_supervisor_id")).assigned_supervisor_id).toBe(ids.amman2);
  });

  it("on first submission the lister may choose an available supervisor in scope (audited); otherwise automatic", async () => {
    const id = await submitted({ ...TERMS, supervisorId: ids.amman2 });
    expect((await db("properties").where({ id }).first("assigned_supervisor_id")).assigned_supervisor_id).toBe(ids.amman2);
    expect((await auditOf(id, "listing_supervisor_chosen"))[0]).toMatchObject({ actor_user_id: ids.owner1, after: { assigned_supervisor_id: ids.amman2 } });

    // Out of scope or not a supervisor → refused, nothing submitted.
    const m = my(cookies.owner1);
    const draft = (await m.create()).body.id as number;
    await m.patch(draft, "location", { point: ABDOUN });
    await m.patch(draft, "details", { price: 50000, titleAr: "شقة" });
    await m.upload(draft);
    expect((await m.submit(draft, { ...TERMS, supervisorId: ids.regions })).body.error).toBe("supervisor_unavailable");
    expect((await m.submit(draft, { ...TERMS, supervisorId: ids.owner1 })).body.error).toBe("supervisor_unavailable");
    expect((await db("properties").where({ id: draft }).first("status")).status).toBe("draft");
    // Inactive supervisors are not offered and not accepted.
    await db("supervisor_profiles").where({ user_id: ids.amman2 }).update({ is_active: false });
    try {
      expect((await m.supervisors(draft)).body.supervisors.map((s: { id: number }) => s.id)).toEqual([ids.amman]);
      expect((await m.submit(draft, { ...TERMS, supervisorId: ids.amman2 })).body.error).toBe("supervisor_unavailable");
    } finally {
      await db("supervisor_profiles").where({ user_id: ids.amman2 }).update({ is_active: true });
    }
  });

  it("contact details in the text are audited on submit: kinds and positions, never the text", async () => {
    const m = my(cookies.owner1);
    const id = (await m.create()).body.id as number;
    await m.patch(id, "location", { point: ABDOUN });
    await m.patch(id, "details", { price: 70000, titleAr: "شقة", descriptionAr: "للتواصل 0791234567 أو test@example.com" });
    await m.upload(id);
    expect((await m.submit(id)).status).toBe(200);
    const [entry] = await auditOf(id, "contact_details_detected");
    expect(entry!.actor_user_id).toBe(ids.owner1);
    expect(entry!.after.description_ar).toMatch(/^phone@\d+-\d+,email@\d+-\d+$/);
    expect(JSON.stringify(entry)).not.toMatch(/0791234567|example\.com/);
  });
});

describe("show phone (SPEC §8)", () => {
  it("the supervisor in scope sees the lister's phone, audited; others don't", async () => {
    const pending = await db("properties").where({ status: "pending", assigned_supervisor_id: ids.amman }).first("id");
    const res = await bo(cookies.amman).contact(pending.id);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body.phone).toMatch(/^\+9627\d{8}$/);
    expect(await auditOf(pending.id, "listing_contact_viewed")).toHaveLength(1);
    expect((await bo(cookies.regions).contact(pending.id)).status).toBe(404);
    expect((await bo(cookies.owner1).contact(pending.id)).status).toBe(403);
    expect(await auditOf(pending.id, "listing_contact_viewed")).toHaveLength(1);
  });
});

describe("notifications", () => {
  it("each user reads and clears only their own", async () => {
    const mine = await my(cookies.owner1).notifications();
    expect(mine.status).toBe(200);
    expect(mine.headers["cache-control"]).toBe("private, no-store");
    expect(mine.body.unread).toBeGreaterThan(0);
    const owner1Ids = (mine.body.items as Array<{ id: number }>).map((n) => n.id);
    const other = await my(cookies.owner2).notifications();
    expect((other.body.items as Array<{ id: number }>).some((n) => owner1Ids.includes(n.id))).toBe(false);
    // owner2 can't mark owner1's as read.
    expect((await my(cookies.owner2).read({ ids: owner1Ids.slice(0, 5) })).body.changed).toBe(0);
    expect((await my(cookies.owner1).read({ ids: [owner1Ids[0]] })).body.changed).toBe(1);
    expect((await my(cookies.owner1).read({ all: true })).status).toBe(200);
    expect((await my(cookies.owner1).notifications()).body.unread).toBe(0);
    expect((await my(cookies.owner1).read({ ids: [], all: true })).status).toBe(400);
    expect((await request(app).get("/api/v1/my/notifications")).status).toBe(401);
  });
});

describe("property type correction (SPEC §4.1 taxonomy)", () => {
  it("the assignee or the super_admin corrects a flagged type; fields the new type lacks are cleared; audited", async () => {
    const id = await submitted();
    await db("properties").where({ id }).update({ bedrooms: 3 });
    await syncListings(db, [id]);
    await db("listing_risk_flags").insert({ property_id: id, type: "type_review", level: "warning", source: "auto" });
    const review = await bo(cookies.amman).review(id);
    expect(review.body.review).toMatchObject({ needsTypeReview: true, canCorrectType: true });
    // Out of scope it is not found; the lister has no back-office access at all.
    expect((await bo(cookies.regions).type(id, { propertyType: "office" })).status).toBe(404);
    expect((await bo(cookies.owner1).type(id, { propertyType: "office" })).status).toBe(403);
    expect((await bo(cookies.amman).type(id, { propertyType: "land" })).body).toMatchObject({ error: "invalid_input" });
    expect((await bo(cookies.amman).type(id, { propertyType: "castle" })).status).toBe(400);

    const ok = await bo(cookies.amman).type(id, { propertyType: "office" });
    expect(ok.status).toBe(200);
    const row = await db("properties").where({ id }).first("property_type", "bedrooms");
    expect(row).toEqual({ property_type: "office", bedrooms: null });
    expect(await db("listing_risk_flags").where({ property_id: id, type: "type_review" }).first("status", "reason", "decided_by")).toEqual({ status: "resolved", reason: "type corrected", decided_by: ids.amman });
    expect((await bo(cookies.amman).review(id)).body.review.needsTypeReview).toBe(false);
    const [audit] = await auditOf(id, "listing_type_corrected");
    expect(audit).toMatchObject({ before: { property_type: "apartment", land_zoning: null }, after: { property_type: "office", land_zoning: null } });

    // A type that does not suit the listing type: rooms are rent only.
    expect((await bo(cookies.admin).type(id, { propertyType: "room" })).status).toBe(409);
    expect((await bo(cookies.admin).type(id, { propertyType: "land", landZoning: "commercial" })).status).toBe(200);
    expect(await db("properties").where({ id }).first("property_type", "land_zoning")).toEqual({ property_type: "land", land_zoning: "commercial" });
  });
});
