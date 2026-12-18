import { mkdtempSync, rmSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import type { Knex } from "knex";
import { RateLimiterMemory } from "rate-limiter-flexible";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEV_PASSWORD, seed, TEST_SEED } from "../../db/seeds/01_dev_data";
import { createTestDb } from "../../db/test/testDb";
import { requireSecrets } from "../../kernel/env";
import { createAuthCookies } from "../../kernel/services/authCookies";
import { createAuthService } from "../../kernel/services/authService";
import { createLimiters } from "../../kernel/services/rateLimitService";
import { LocalDiskStorage } from "../../kernel/services/storageService";
import { createApiRouter } from "../../app/api";
import { listingsTable, updateTestListing } from "../../db/test/listingSplit";

/**
 * Milestone 7d (SPEC §2.4, §9): the DLS land parcel identifier (key, duplicates, same building, legacy rows),
 * the DLS verification record and its checks, staff edits with the price-proposal rule, bulk approve,
 * country settings — and that none of the parcel data reaches public output.
 */

let db: Knex;
let app: express.Express;
const uploadDir = mkdtempSync(path.join(tmpdir(), "aqar-7d-"));

function buildApp() {
  const limiters = createLimiters();
  for (const k of ["api", "uploads", "authIp", "loginEmail"] as const) limiters[k] = new RateLimiterMemory({ keyPrefix: `${k}_7d`, points: 1_000_000, duration: 60 });
  limiters.mapPoints = new RateLimiterMemory({ keyPrefix: "points_7d", points: 1_000_000, duration: 60 });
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

type Who = "admin" | "amman" | "regions";
let cookies: Record<Who | "owner1" | "owner2" | "owner3", string>;
const supervisorOf = async (id: number): Promise<Who> => {
  const p = await listingsTable(db, "p").join("users as u", "u.id", "p.assigned_supervisor_id").where("p.id", id).first("u.email");
  return p?.email === "sup.amman@aqar.test" ? "amman" : p?.email === "sup.regions@aqar.test" ? "regions" : "admin";
};
const ownerCookie = async (id: number) => {
  const { email } = await listingsTable(db, "p").join("users as u", "u.id", "p.owner_id").where("p.id", id).first("u.email");
  return cookies[email.split("@")[0] as "owner1" | "owner2" | "owner3"];
};
/** The listing holding a seeded identifier key (starts with). */
const listingWithKey = async (prefix: string, suffix = "") =>
  (await db("property_identifiers as i")
    .join("listings as l", "l.property_id", "i.property_id")
    .whereLike("i.value_normalized", `${prefix}%${suffix}`)
    .orderBy("l.id")
    .first("l.id as listing_id", "i.property_id", "i.id")) as { listing_id: number; property_id: number; id: number };

const bo = (cookie: string) => ({
  review: (id: number) => request(app).get(`/api/v1/backoffice/listings/${id}`).set("Cookie", cookie),
  queue: (q = "") => request(app).get(`/api/v1/backoffice/listings${q}`).set("Cookie", cookie),
  dls: (id: number, identId: number, body: object) => request(app).post(`/api/v1/backoffice/listings/${id}/identifiers/${identId}/dls-check`).set("Cookie", cookie).send(body),
  edit: (id: number, body: object) => request(app).patch(`/api/v1/backoffice/listings/${id}`).set("Cookie", cookie).send(body),
  bulk: (ids: number[]) => request(app).post("/api/v1/backoffice/listings/bulk-approve").set("Cookie", cookie).send({ ids }),
  propose: (id: number, body: object) => request(app).post(`/api/v1/backoffice/listings/${id}/price-proposals`).set("Cookie", cookie).send(body),
  settings: () => request(app).get("/api/v1/backoffice/settings").set("Cookie", cookie),
  putSettings: (code: string, body: object) => request(app).put(`/api/v1/backoffice/settings/${code}`).set("Cookie", cookie).send(body),
});

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  app = buildApp();
  cookies = {
    admin: await login("admin@aqar.test"),
    amman: await login("sup.amman@aqar.test"),
    regions: await login("sup.regions@aqar.test"),
    owner1: await login("owner1@aqar.test"),
    owner2: await login("owner2@aqar.test"),
    owner3: await login("owner3@aqar.test"),
  };
});
afterAll(async () => {
  await db.destroy();
  rmSync(uploadDir, { recursive: true, force: true });
});

describe("DLS land parcel identifier (SPEC §2.4)", () => {
  it("is stored with its parts and the 15-digit key; legacy rows are flagged and left out of matching", async () => {
    const rows = await db("property_identifiers").where({ scheme: "jo_land_parcel" }).orderBy("property_id").select("value_normalized", "parts", "needs_dls_numbers");
    const keyed = rows.filter((r) => !r.needs_dls_numbers);
    for (const r of keyed) expect(r.value_normalized).toMatch(/^[0-9]{15}(\/[0-9]+)?$/);
    expect(keyed[0]!.parts).toMatchObject({ village_no: "0179", basin_no: "009", hay_no: "000", parcel_no: "00088" });
    expect(rows.filter((r) => r.needs_dls_numbers)).toHaveLength(1);
    // The database refuses a non-key value unless flagged.
    const any = keyed[0]!;
    await expect(db("property_identifiers").where({ value_normalized: any.value_normalized }).update({ value_normalized: "عمان/خلدا" })).rejects.toThrow(/dls_key/);
  });

  it("the review shows duplicates and same-building listings, split by the actor's scope", async () => {
    const dup = await listingWithKey("030100300000123");
    const who = await supervisorOf(dup.listing_id);
    const review = (await bo(cookies.admin).review(dup.listing_id)).body.review;
    const ident = review.identifiers[0];
    expect(ident.key).toBe("030100300000123");
    expect(ident.duplicates.length + ident.duplicatesElsewhere).toBe(1);
    const flat = await listingWithKey("018501200400456", "/7");
    const flatReview = (await bo(cookies.admin).review(flat.listing_id)).body.review.identifiers[0];
    // Apartments 4 (published, and a pending duplicate of it) and 9 share the building.
    expect(flatReview.sameBuilding.map((m: { id: number }) => m.id).length + flatReview.sameBuildingElsewhere).toBe(3);
    expect(flatReview.duplicates).toEqual([]);
    // A supervisor whose scope does not hold the other listing sees only a count.
    if (who !== "admin") {
      const other = who === "amman" ? "regions" : "amman";
      const res = await bo(cookies[other]).review(dup.listing_id);
      expect(res.status).toBe(404);
    }
  });

  it("the queue flags a pending duplicate; bulk approve skips it and approves a clean listing", async () => {
    const pendingDup = await db("property_identifiers as i").join("listings as p", "p.property_id", "i.property_id").where({ "p.status": "pending", "i.value_normalized": "018501200400456/4" }).first("p.id");
    const queue = (await bo(cookies.admin).queue("?queue=all")).body;
    const item = queue.items.find((i: { id: number }) => i.id === pendingDup.id);
    expect(item.riskFlags).toContainEqual({ type: "duplicate_match", level: "danger" });
    // Every seeded pending listing carries a flag; pick one whose pin is inside the boundaries and clear the rest.
    const clean = await listingsTable(db, "p")
      .where({ "p.status": "pending" })
      .whereNot({ "p.id": pendingDup.id })
      .whereNotExists(db("listing_risk_flags as f").whereRaw("f.listing_id = p.id").where({ "f.type": "location_review" }))
      .orderBy("p.id")
      .first("p.id", "p.property_id", "p.owner_id");
    await updateTestListing(db, clean.id, { description_ar: "وصف", description_en: null });
    await db("property_identifiers").where({ property_id: clean.property_id }).delete();
    await db("listing_risk_flags").where({ listing_id: clean.id }).delete();
    const flagged = (await bo(cookies.admin).queue("?queue=all")).body.items.find((i: { id: number }) => i.id === clean.id);
    expect(flagged).toMatchObject({ riskFlags: [], contactDetails: false, needsDlsNumbers: false });
    const res = await bo(cookies.admin).bulk([pendingDup.id, clean.id, 999999]);
    expect(res.status).toBe(200);
    expect(res.body.approved).toEqual([clean.id]);
    expect(res.body.skipped).toEqual(expect.arrayContaining([{ id: pendingDup.id, reason: "duplicate_match" }, { id: 999999, reason: "not_found" }]));
    expect((await listingsTable(db).where({ id: clean.id }).first("status")).status).toBe("published");
    const audit = await db("audit_log").where({ entity_type: "listing", entity_id: clean.id, action: "listing_approved" }).first("after");
    expect(audit.after).toMatchObject({ bulk: true });
    expect((await bo(cookies.admin).bulk(Array.from({ length: 51 }, (_, i) => i + 1))).status).toBe(400);
  });
});

describe("DLS verification and checks", () => {
  it("the seeded land shows both warnings; the verify action records a check, audited with the point hidden", async () => {
    const land = await listingWithKey("017900900000088");
    const review = (await bo(cookies.admin).review(land.listing_id)).body.review;
    const dls = review.identifiers[0].dls;
    expect(dls.area.warning).toBe(true);
    expect(dls.pin.warning).toBe(true);
    expect((await bo(cookies.admin).queue("?queue=all")).status).toBe(200);

    const who = await supervisorOf(land.listing_id);
    const notAssignee = who === "amman" ? "regions" : "amman";
    const point = { lng: 35.85, lat: 31.99 };
    expect((await bo(cookies[notAssignee]).dls(land.listing_id, land.id, { adminPricePerSqm: 90, dlsAreaSqm: 500, ...point })).status).toBeGreaterThanOrEqual(403);
    expect((await bo(cookies.admin).dls(land.listing_id, land.id, { adminPricePerSqm: -1, dlsAreaSqm: 500, ...point })).status).toBe(400);
    // A check matching the listing: no warnings any more.
    const p = (await db.raw("SELECT area_sqm, ST_X(point::geometry) AS lng, ST_Y(point::geometry) AS lat FROM properties WHERE id = ?", [land.property_id])).rows[0];
    const ok = await bo(cookies[who]).dls(land.listing_id, land.id, { adminPricePerSqm: 120.5, dlsAreaSqm: Number(p.area_sqm) * 1.02, lng: p.lng, lat: p.lat, note: "checked" });
    expect(ok.status).toBe(201);
    const after = (await bo(cookies.admin).review(land.listing_id)).body.review.identifiers[0].dls;
    expect(after).toMatchObject({ adminPricePerSqm: 120.5, area: { warning: false }, pin: { warning: false } });
    const audit = await db("audit_log").where({ entity_type: "listing", entity_id: land.listing_id, action: "identifier_verified" }).orderBy("id", "desc").first("after");
    expect(audit.after).toMatchObject({ admin_price_per_sqm: 120.5, dls_point: "[changed]" });
  });

  it("the area check uses the land area of types on their own plot, from the country's tolerance", async () => {
    const villa = await listingWithKey("030100300000123");
    // Seeded villa check: 900 m², no land area set → no area check.
    let dls = (await bo(cookies.admin).review(villa.listing_id)).body.review.identifiers[0].dls;
    expect(dls.area).toBeNull();
    await updateTestListing(db, villa.listing_id, { land_area_sqm: 950 });
    dls = (await bo(cookies.admin).review(villa.listing_id)).body.review.identifiers[0].dls;
    expect(dls.area).toMatchObject({ listing: 950, dls: 900, warning: true });
    await db("countries").where({ code: "JO" }).update({ dls_area_tolerance_pct: 10 });
    dls = (await bo(cookies.admin).review(villa.listing_id)).body.review.identifiers[0].dls;
    expect(dls.area.warning).toBe(false);
    await db("countries").where({ code: "JO" }).update({ dls_area_tolerance_pct: 5 });
  });
});

describe("staff edits (SPEC §9)", () => {
  it("pending: the assignee changes fields and the price in one save; audited once, the lister notified, price history written", async () => {
    const pending = await listingsTable(db).where({ status: "pending" }).orderBy("id").first("id", "updated_at", "price");
    const who = await supervisorOf(pending.id);
    const view = (await bo(cookies.admin).review(pending.id)).body.review.listing;
    const res = await bo(cookies[who]).edit(pending.id, {
      expectedUpdatedAt: view.updatedAt,
      steps: [{ step: "details", data: { price: 123456, bedrooms: 3, titleAr: "عنوان عدّله الموظف" } }],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.draft.details).toMatchObject({ price: 123456, bedrooms: 3, titleAr: "عنوان عدّله الموظف" });
    const audit = await db("audit_log").where({ entity_type: "listing", entity_id: pending.id, action: "listing_edited_by_staff" }).select("before", "after");
    expect(audit).toHaveLength(1);
    expect(audit[0].after).toMatchObject({ price: 123456, title: "[changed]" });
    expect(await db("price_history").where({ listing_id: pending.id, price: 123456 }).first()).toBeTruthy();
    const note = await db("notifications").where({ kind: "listing_edited_by_staff", entity_id: pending.id }).first("data");
    expect(note.data.fields).toEqual(expect.arrayContaining(["price", "title", "features"]));
    expect((await listingsTable(db).where({ id: pending.id }).first("status")).status).toBe("pending");
    // The old version is now stale: conflict.
    expect((await bo(cookies[who]).edit(pending.id, { expectedUpdatedAt: view.updatedAt, steps: [{ step: "details", data: { bedrooms: 4 } }] })).status).toBe(409);
    // The lister has no back-office edit.
    expect((await bo(await ownerCookie(pending.id)).edit(pending.id, { expectedUpdatedAt: res.body.draft.updatedAt, steps: [{ step: "details", data: { bedrooms: 4 } }] })).status).toBe(403);
  });

  it("published: staff cannot change the price (409); other fields change and stay published", async () => {
    const pub = await listingsTable(db).where({ status: "published", property_type: "apartment" }).orderBy("id").first("id");
    const who = await supervisorOf(pub.id);
    const view = (await bo(cookies.admin).review(pub.id)).body.review.listing;
    const price = await bo(cookies[who]).edit(pub.id, { expectedUpdatedAt: view.updatedAt, steps: [{ step: "details", data: { price: 1 } }] });
    expect(price.status).toBe(409);
    expect(price.body.error).toBe("price_needs_proposal");
    const ok = await bo(cookies[who]).edit(pub.id, { expectedUpdatedAt: view.updatedAt, steps: [{ step: "details", data: { floorNumber: 2 } }] });
    expect(ok.status).toBe(200);
    expect((await listingsTable(db).where({ id: pub.id }).first("status")).status).toBe("published");
  });
});

describe("price proposals (published listings)", () => {
  it("staff propose; the lister accepts (price changes, history written) or declines; others see nothing", async () => {
    // A listing of an owner (the test logs in the owners).
    const pub = await listingsTable(db, "p")
      .join("users as u", "u.id", "p.owner_id")
      .where({ "p.status": "published", "u.role": "owner" })
      .whereNotNull("p.price")
      .orderBy("p.id", "desc")
      .first("p.id", "p.price");
    const who = await supervisorOf(pub.id);
    const owner = await ownerCookie(pub.id);
    expect((await bo(cookies[who]).propose(pub.id, { price: Number(pub.price), reason: "same" })).status).toBe(400);
    const first = await bo(cookies[who]).propose(pub.id, { price: 99000, reason: "أسعار المنطقة" });
    expect(first.status).toBe(201);
    const second = await bo(cookies[who]).propose(pub.id, { price: 98000, reason: "تعديل" });
    expect((await db("listing_price_proposals").where({ id: first.body.id }).first("status")).status).toBe("superseded");
    const notification = await db("notifications").where({ kind: "price_proposal", entity_id: second.body.id }).first("user_id");
    expect(notification).toBeTruthy();

    // Someone else: not found. The owner sees it and accepts.
    const stranger = owner === cookies.owner1 ? cookies.owner2 : cookies.owner1;
    expect((await request(app).get(`/api/v1/my/price-proposals/${second.body.id}`).set("Cookie", stranger)).status).toBe(404);
    const view = await request(app).get(`/api/v1/my/price-proposals/${second.body.id}`).set("Cookie", owner);
    expect(view.body.proposal).toMatchObject({ proposedPrice: 98000, status: "pending" });
    expect((await request(app).post(`/api/v1/my/price-proposals/${second.body.id}/accept`).set("Cookie", owner)).status).toBe(204);
    expect(Number((await listingsTable(db).where({ id: pub.id }).first("price")).price)).toBe(98000);
    expect(await db("price_history").where({ listing_id: pub.id, price: 98000 }).first()).toBeTruthy();
    expect((await request(app).post(`/api/v1/my/price-proposals/${second.body.id}/decline`).set("Cookie", owner)).status).toBe(409);

    const third = await bo(cookies[who]).propose(pub.id, { price: 97000, reason: "مرة أخرى" });
    expect((await request(app).post(`/api/v1/my/price-proposals/${third.body.id}/decline`).set("Cookie", owner)).status).toBe(204);
    expect(Number((await listingsTable(db).where({ id: pub.id }).first("price")).price)).toBe(98000);
    const actions = await db("audit_log").where({ entity_type: "listing", entity_id: pub.id }).whereLike("action", "price_proposal_%").pluck("action");
    expect(actions).toEqual(expect.arrayContaining(["price_proposal_created", "price_proposal_accepted", "price_proposal_declined"]));
  });
});

describe("country settings (super_admin)", () => {
  it("reads and updates within the ranges, audited; supervisors may not; new supervisors get the default cap", async () => {
    // Other files share the test database: start from the defaults.
    await db("countries").where({ code: "JO" }).update({ review_deadline_hours: 48, license_grace_days: 15, default_max_open_listings: 30, dls_area_tolerance_pct: 5, dls_pin_distance_m: 150, match_size_tolerance_pct: 5, match_distance_m: 30 });
    expect((await bo(cookies.amman).settings()).status).toBe(403);
    const list = (await bo(cookies.admin).settings()).body.countries;
    expect(list[0]).toMatchObject({ code: "JO", isActive: true, reviewDeadlineHours: 48, licenseGraceDays: 15, defaultMaxOpenListings: 30, dlsAreaTolerancePct: 5, dlsPinDistanceM: 150, matchSizeTolerancePct: 5, matchDistanceM: 30 });
    const body = { reviewDeadlineHours: 72, licenseGraceDays: 10, defaultMaxOpenListings: 25, dlsAreaTolerancePct: 7.5, dlsPinDistanceM: 200, matchSizeTolerancePct: 8, matchDistanceM: 40 };
    expect((await bo(cookies.admin).putSettings("JO", { ...body, matchDistanceM: 501 })).status).toBe(400);
    expect((await bo(cookies.admin).putSettings("JO", { ...body, dlsPinDistanceM: 5 })).status).toBe(400);
    expect((await bo(cookies.admin).putSettings("ZZ", body)).status).toBe(404);
    const ok = await bo(cookies.admin).putSettings("jo", body);
    expect(ok.status).toBe(200);
    expect(ok.body.country).toMatchObject(body);
    const audit = await db("audit_log").where({ action: "country_settings_changed" }).orderBy("id", "desc").first("before", "after");
    expect(audit.after).toMatchObject({ code: "JO", review_deadline_hours: 72, dls_area_tolerance_pct: 7.5, match_size_tolerance_pct: 8, match_distance_m: 40 });
    const created = await request(app)
      .post("/api/v1/backoffice/supervisors")
      .set("Cookie", cookies.admin)
      .send({ name: "مشرف جديد", email: "new.sup@aqar.test", workPhone: "0791112223" });
    expect(created.status).toBe(201);
    expect((await db("supervisor_profiles").where({ user_id: created.body.id }).first("max_open_listings")).max_open_listings).toBe(25);
    await db("countries").where({ code: "JO" }).update({ review_deadline_hours: 48, license_grace_days: 15, default_max_open_listings: 30, dls_area_tolerance_pct: 5, dls_pin_distance_m: 150, match_size_tolerance_pct: 5, match_distance_m: 30 });
  });
});

describe("privacy: parcel data is never public", () => {
  it("no parcel key, DLS point or administrative price in public listing responses", async () => {
    const land = await listingWithKey("017900900000088");
    await updateTestListing(db, land.listing_id, { status: "published" });
    const detail = await request(app).get(`/api/v1/listings/${land.listing_id}`);
    expect(detail.status).toBe(200);
    const points = await request(app).get("/api/v1/map/points?country=JO&bbox=34.9,29.1,39.4,33.4");
    const cards = await request(app).get("/api/v1/listings?country=JO&bbox=34.9,29.1,39.4,33.4");
    for (const text of [detail.text, points.text, cards.text]) {
      expect(text).not.toContain("017900900000088");
      expect(text).not.toMatch(/admin_price|adminPrice|dls_|parcel_no|village_no/i);
    }
  });
});
