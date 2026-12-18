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
import { COMMISSION_TERMS_VERSION } from "../../app/modules/deals/shared";
import { DEV_PASSWORD, seed, TEST_SEED } from "../db/seeds/01_dev_data";
import { listingContractProblems } from "../db/test/listingSplit";
import { createTestDb } from "../db/test/testDb";
import { requireSecrets } from "../kernel/env";
import { createAuthCookies } from "../kernel/services/authCookies";
import { createAuthService } from "../kernel/services/authService";
import { createLimiters } from "../kernel/services/rateLimitService";
import { LocalDiskStorage } from "../kernel/services/storageService";
import { addMember, removeMember } from "../modules/organizations";
import { createApiRouter } from "./api";

/**
 * Listing id ≠ property id over the main flows (SPEC §40.1a, OR-0c PR 4, owner request 2026-12-17). Since PR 4 a
 * listing has its own id and the seed puts every property id 1,000,000 above its listing's, so any code that still
 * passes a listing id where a property id belongs (or the reverse) reads nothing, the wrong row or fails a foreign
 * key. Each flow goes through the HTTP API (one request = one committed transaction) and checks the result by the
 * listing id and by its property: map, list, listing page, wizard create and edit, submit with the commission terms
 * (the deals skeleton: offers and enquiries are not built yet), assignment and the lister's supervisor choice,
 * review, approve (single and bulk), a 7h membership move, and text search.
 */
let db: Knex;
let app: express.Express;
const uploadDir = mkdtempSync(path.join(tmpdir(), "aqar-ids-"));
const TERMS = { acceptTerms: true, termsVersion: COMMISSION_TERMS_VERSION };
const JORDAN = "34.9,29.1,39.4,33.4";
let ABDOUN = { lng: 0, lat: 0 };
let admin: string;
let owner: string;

function buildApp() {
  const limiters = createLimiters();
  for (const k of ["api", "uploads", "authIp", "loginEmail", "points", "views"] as const)
    if (k in limiters) (limiters as Record<string, unknown>)[k] = new RateLimiterMemory({ keyPrefix: `${k}_ids`, points: 1_000_000, duration: 60 });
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
const propertyOf = async (id: number) => (await db("listings").where({ id }).first("property_id")).property_id as number;

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  app = buildApp();
  const c = await db("admin_areas").where({ country_code: "JO", name_ar: "عبدون" }).first(db.raw("ST_X(centroid::geometry) AS lng"), db.raw("ST_Y(centroid::geometry) AS lat"));
  ABDOUN = { lng: Number(Number(c.lng).toFixed(6)), lat: Number(Number(c.lat).toFixed(6)) };
  admin = await login("admin@aqar.test");
  owner = await login("owner1@aqar.test");
});
afterAll(async () => {
  await db.destroy();
  rmSync(uploadDir, { recursive: true, force: true });
});

/** Creates and fills a draft through the wizard, then submits it; returns its listing id. */
async function submitted(price: number, title: string): Promise<number> {
  const created = await request(app).post("/api/v1/my/listings").set("Cookie", owner).send({ country: "jo", propertyType: "apartment", listingType: "sale", rentPeriod: null });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const id = created.body.id as number;
  const propertyId = await propertyOf(id);
  expect(propertyId).not.toBe(id);
  // Wizard edit: the location goes to the property, the details to the listing.
  for (const [step, data] of [
    ["location", { point: ABDOUN }],
    ["details", { price, titleAr: title, descriptionAr: "شقة واسعة" }],
  ] as const) {
    const r = await request(app).patch(`/api/v1/my/listings/${id}`).set("Cookie", owner).send({ step, data });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  }
  expect((await db("properties").where({ id: propertyId }).first(db.raw("point IS NOT NULL AS located"))).located).toBe(true);
  expect(Number((await db("listings").where({ id }).first("price")).price)).toBe(price);
  const mine = await request(app).get(`/api/v1/my/listings/${id}`).set("Cookie", owner);
  expect(mine.status).toBe(200);
  expect(JSON.stringify(mine.body)).toContain(title);
  const photo = await request(app).post(`/api/v1/my/listings/${id}/images`).set("Cookie", owner).attach("image", await jpeg(), "p.jpg");
  expect(photo.status).toBe(201);
  expect(await db("property_images").where({ listing_id: id }).first("property_id")).toEqual({ property_id: propertyId });

  // Assignment: the lister's choice is offered for this listing's area.
  const offered = await request(app).get(`/api/v1/my/listings/${id}/supervisors`).set("Cookie", owner);
  expect(offered.status).toBe(200);
  expect((offered.body.supervisors as unknown[]).length).toBeGreaterThan(0);

  const sub = await request(app).post(`/api/v1/my/listings/${id}/submit`).set("Cookie", owner).send(TERMS);
  expect(sub.status, JSON.stringify(sub.body)).toBe(200);
  const row = await db("listings").where({ id }).first("status", "assigned_supervisor_id", "commission_terms_version", "commission_rate");
  expect(row.status).toBe("pending");
  expect(row.assigned_supervisor_id).not.toBeNull();
  // The deals skeleton: the commission terms and rate are stored on the listing at submit.
  expect(row.commission_terms_version).toBe(COMMISSION_TERMS_VERSION);
  expect(row.commission_rate).not.toBeNull();
  expect(await db("price_history").where({ listing_id: id }).first("property_id")).toEqual({ property_id: propertyId });
  return id;
}

describe("listing id ≠ property id", () => {
  it("holds for every seeded listing, and the contract check is clean", async () => {
    expect(await db("listings").whereRaw("id = property_id").count({ n: "*" }).first()).toEqual({ n: "0" });
    // No listing id is any property's id either.
    expect(await db("listings as l").join("properties as p", "p.id", "l.id").count({ n: "*" }).first()).toEqual({ n: "0" });
    expect(await listingContractProblems(db)).toEqual([]);
  });

  it("map, list, listing page and search answer with listing ids, each listing with its own property's data", async () => {
    const points = await request(app).get(`/api/v1/map/points?country=JO&bbox=${JORDAN}`);
    expect(points.status).toBe(200);
    const publishedIds = new Set((await db("listings as l").join("properties as p", "p.id", "l.property_id").where({ "l.status": "published", "p.country_code": "JO" }).pluck("l.id")) as number[]);
    const unitIds = (points.body.features as Array<{ id?: number; properties: { id?: number; count?: number } }>).filter((f) => !f.properties.count).map((f) => f.properties.id!);
    expect(unitIds.length).toBeGreaterThan(5);
    for (const id of unitIds) expect(publishedIds.has(id), `map id ${id}`).toBe(true);

    const list = await request(app).get(`/api/v1/listings?country=JO&bbox=${JORDAN}&lang=en`);
    expect(list.status).toBe(200);
    const items = (list.body.items as Array<{ id: number; building?: unknown; areaSqm: number | null; price: number }>).filter((i) => !i.building);
    expect(items.length).toBeGreaterThan(5);
    for (const item of items.slice(0, 10)) {
      expect(publishedIds.has(item.id), `card ${item.id}`).toBe(true);
      const truth = await db("listings as l").join("properties as p", "p.id", "l.property_id").where("l.id", item.id).first("l.price", "p.area_sqm");
      expect(Number(item.price)).toBe(Number(truth.price));
      expect(item.areaSqm === null ? null : Number(item.areaSqm)).toBe(truth.area_sqm === null ? null : Number(truth.area_sqm));
    }

    // Listing page: the listing by its id, with its property's public point and area.
    const one = items[0]!;
    const page = await request(app).get(`/api/v1/listings/${one.id}?lang=ar`);
    expect(page.status).toBe(200);
    expect(page.body.listing.id).toBe(one.id);
    const truth = await db("listings as l")
      .join("properties as p", "p.id", "l.property_id")
      .where("l.id", one.id)
      .first("l.property_id", db.raw("ST_X(p.display_point::geometry) AS dx"), db.raw("ST_Y(p.display_point::geometry) AS dy"));
    expect(page.body.listing.location.lng).toBeCloseTo(Number(truth.dx), 6);
    expect(page.body.listing.location.lat).toBeCloseTo(Number(truth.dy), 6);
    // A property id is never a listing: the page for it is a 404.
    expect((await request(app).get(`/api/v1/listings/${truth.property_id}`)).status).toBe(404);
    expect((await request(app).get(`/api/v1/listings/${one.id}/similar`)).status).toBe(200);
    // Saving and the view counter write by listing id.
    expect((await request(app).put(`/api/v1/listings/${one.id}/save`).set("Cookie", owner)).status).toBeLessThan(300);
    expect(await db("saved_properties").where({ listing_id: one.id }).first("property_id")).toEqual({ property_id: truth.property_id });

    // Text search: a word of the area finds listings by their own ids.
    const found = await request(app).get(`/api/v1/listings?country=JO&q=${encodeURIComponent("عبدون")}&page=1`);
    expect(found.status).toBe(200);
    const foundIds = (found.body.items as Array<{ id: number; building?: unknown }>).filter((i) => !i.building).map((i) => i.id);
    expect(foundIds.length).toBeGreaterThan(0);
    for (const id of foundIds) expect(publishedIds.has(id)).toBe(true);
  });

  it("wizard → submit → review → approve, and bulk approve, all by listing id", async () => {
    const a = await submitted(91_000, "شقة اختبار المعرفات أ");
    const b = await submitted(92_000, "شقة اختبار المعرفات ب");
    const c = await submitted(93_000, "شقة اختبار المعرفات ج");

    // Review: the view shows this listing, with its property's exact point (staff only).
    const review = await request(app).get(`/api/v1/backoffice/listings/${a}`).set("Cookie", admin);
    expect(review.status, JSON.stringify(review.body)).toBe(200);
    expect(review.body.review.id ?? review.body.review.listing?.id).toBe(a);
    expect(JSON.stringify(review.body)).toContain("شقة اختبار المعرفات أ");
    expect((await request(app).get(`/api/v1/backoffice/listings/${await propertyOf(a)}`).set("Cookie", admin)).status).toBe(404);

    const approved = await request(app).post(`/api/v1/backoffice/listings/${a}/approve`).set("Cookie", admin).send({ confirmLocation: true, confirmContactDetails: true });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect((await db("listings").where({ id: a }).first("status")).status).toBe("published");
    expect(await db("listing_indicator_snapshots").where({ listing_id: a }).pluck("property_id")).toEqual([await propertyOf(a)]);
    expect(await db("status_history").where({ entity_type: "listing", entity_id: a, to_status: "published" }).count({ n: "*" }).first()).toEqual({ n: "1" });

    // Bulk approve: clear the auto flags of b and c first (bulk skips listings with open warnings).
    await db("listing_risk_flags").whereIn("listing_id", [b, c]).where({ status: "open" }).delete();
    const bulk = await request(app).post("/api/v1/backoffice/listings/bulk-approve").set("Cookie", admin).send({ ids: [b, c] });
    expect(bulk.status, JSON.stringify(bulk.body)).toBe(200);
    expect(bulk.body.approved).toEqual([b, c]);
    expect(await db("listings").whereIn("id", [b, c]).pluck("status")).toEqual(["published", "published"]);

    // On the map by listing id: its own pin, or its building's units (the three share one point, SPEC §4.3).
    const points = await request(app).get(`/api/v1/map/points?country=JO&bbox=${JORDAN}`);
    const features = points.body.features as Array<{ properties: { id?: number; count?: number; group_id?: string } }>;
    const group = (await db("listings as l").join("properties as p", "p.id", "l.property_id").where("l.id", a).first("p.location_group_id")).location_group_id as string | null;
    const pinned = features.some((f) => f.properties.id === a);
    if (!pinned) {
      expect(group).not.toBeNull();
      expect(features.some((f) => f.properties.count && f.properties.group_id === group)).toBe(true);
      const units = await request(app).get(`/api/v1/map/groups/${group}?lang=en`);
      expect(units.status).toBe(200);
      expect((units.body.units as Array<{ id: number }>).map((u) => u.id)).toEqual(expect.arrayContaining([a, b, c]));
    }
    expect(await listingContractProblems(db)).toEqual([]);
  });

  it("a 7h membership move changes the listings' lister and nothing on their properties", async () => {
    const adminActor = { id: (await db("users").where({ email: "admin@aqar.test" }).first("id")).id as number, role: "super_admin" as const };
    const agent1 = (await db("users").where({ email: "agent1@aqar.test" }).first("id")).id as number;
    const agent2 = (await db("users").where({ email: "agent2@aqar.test" }).first("id")).id as number;
    const held = (await db("listings").where({ owner_id: agent1 }).whereNotNull("organization_id").orderBy("id").select("id", "property_id", "organization_id")) as Array<{
      id: number;
      property_id: number;
      organization_id: number;
    }>;
    expect(held.length).toBeGreaterThan(0);
    const org = held[0]!.organization_id;
    const propsBefore = await db("properties").whereIn("id", held.map((h) => h.property_id)).orderBy("id").select("id", "owner_id", "organization_id", "updated_at");
    await removeMember(db, adminActor, org, { userId: agent1, reassignTo: agent2, reason: "Left the office" });
    expect(await db("listings").whereIn("id", held.map((h) => h.id)).where({ organization_id: org }).distinct().pluck("owner_id")).toEqual([agent2]);
    expect(await db("properties").whereIn("id", held.map((h) => h.property_id)).orderBy("id").select("id", "owner_id", "organization_id", "updated_at")).toEqual(propsBefore);
    // Back in, so the rest of the suite sees the seed's membership.
    await db.transaction((trx) => addMember(trx, adminActor, org, agent1));
    expect(await listingContractProblems(db)).toEqual([]);
  });
});
