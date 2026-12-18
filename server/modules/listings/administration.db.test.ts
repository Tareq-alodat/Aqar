import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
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
import { clearActiveCountriesCache } from "../../kernel";
import { createApiRouter } from "../../app/api";
import { createContactNumber, listContactNumbers, listingCounts, updateContactNumber } from "./services/listingAdminService";
import { listingsTable, propertyOfListing, updateTestListing } from "../../db/test/listingSplit";

/**
 * Milestone 7g, the listings module's part: tenure, lease years and service charge on the details step (SPEC §4.1:
 * optional, per type, the country's tenure values, the service charge in the country's currency with its period,
 * public on the listing page), a listing of an inactive country hidden from the public (owner and staff preview),
 * the contact-numbers screen (reason required, audited) and the basic counts (scope-filtered).
 */

let db: Knex;
let app: express.Express;
let owner: string;
let superAdmin: { id: number; role: "super_admin" };
const uploadDir = mkdtempSync(path.join(tmpdir(), "aqar-admin-listings-"));

function buildApp() {
  const limiters = createLimiters();
  limiters.api = new RateLimiterMemory({ keyPrefix: "api_admin_l", points: 1_000_000, duration: 60 });
  limiters.authIp = new RateLimiterMemory({ keyPrefix: "auth_ip_admin_l", points: 1_000_000, duration: 60 });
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
    }),
  );
  return a;
}

async function login(email: string): Promise<string> {
  const res = await request(app).post("/api/v1/auth/login").send({ email, password: DEV_PASSWORD });
  expect(res.status).toBe(200);
  return ((res.headers["set-cookie"] as unknown as string[]) ?? []).map((c) => c.split(";")[0]).join("; ");
}

const patch = (id: number, data: object) => request(app).patch(`/api/v1/my/listings/${id}`).set("Cookie", owner).send({ step: "details", data });
async function draft(propertyType: string): Promise<number> {
  const body = propertyType === "room" ? { propertyType, listingType: "rent", rentPeriod: "monthly" } : { propertyType, listingType: "sale", rentPeriod: null };
  const res = await request(app).post("/api/v1/my/listings").set("Cookie", owner).send({ country: "jo", ...body });
  expect(res.status).toBe(201);
  return res.body.id as number;
}

let tenureBefore: string[];

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  app = buildApp();
  owner = await login("owner1@aqar.test");
  superAdmin = { id: (await db("users").where({ email: "admin@aqar.test" }).first("id")).id, role: "super_admin" };
  tenureBefore = (await db("countries").where({ code: "JO" }).first("tenure_options")).tenure_options;
});
afterAll(async () => {
  await db("countries").where({ code: "JO" }).update({ tenure_options: tenureBefore, is_active: true });
  await db("countries").whereNot({ code: "JO" }).update({ is_active: false });
  clearActiveCountriesCache();
  await db.destroy();
  rmSync(uploadDir, { recursive: true, force: true });
});

describe("tenure and service charge (SPEC §4.1)", () => {
  it("saves them on the details step for a unit; lease years only with leasehold / usufruct", async () => {
    const id = await draft("apartment");
    let res = await patch(id, { tenure: "leasehold", leaseYearsRemaining: 45, serviceCharge: 25.5, serviceChargePeriod: "monthly" });
    expect(res.status).toBe(200);
    expect(res.body.fieldErrors).toEqual({});
    expect(res.body.draft.details).toMatchObject({ tenure: "leasehold", leaseYearsRemaining: 45, serviceCharge: 25.5, serviceChargePeriod: "monthly" });
    // Switching to freehold clears the lease years.
    res = await patch(id, { tenure: "freehold" });
    expect(res.body.draft.details).toMatchObject({ tenure: "freehold", leaseYearsRemaining: null });
    res = await patch(id, { leaseYearsRemaining: 10 });
    expect(res.body.fieldErrors).toEqual({ leaseYearsRemaining: "not_applicable" });
    // Clearing the charge clears its period.
    res = await patch(id, { serviceCharge: null });
    expect(res.body.draft.details).toMatchObject({ serviceCharge: null, serviceChargePeriod: null });
    // A charge needs its period, and the country's decimals (JOD: 3).
    res = await patch(id, { serviceCharge: 30 });
    expect(res.body.fieldErrors).toEqual({ serviceChargePeriod: "required" });
    res = await patch(id, { serviceCharge: 30.1234, serviceChargePeriod: "yearly" });
    expect(res.body.fieldErrors).toEqual({ serviceCharge: "decimals" });
    // The charge never touches the price.
    expect(res.body.draft.details.price).toBeNull();
  });

  it("only the country's tenure values; the types that have them", async () => {
    await db("countries").where({ code: "JO" }).update({ tenure_options: ["freehold"] });
    const id = await draft("apartment");
    expect((await patch(id, { tenure: "usufruct" })).body.fieldErrors).toEqual({ tenure: "not_offered" });
    await db("countries").where({ code: "JO" }).update({ tenure_options: tenureBefore });
    // A villa has tenure but no service charge (not a unit); a room has neither.
    const villa = await draft("villa");
    expect((await patch(villa, { tenure: "freehold", serviceCharge: 10, serviceChargePeriod: "monthly" })).body.fieldErrors).toEqual({ serviceCharge: "not_applicable", serviceChargePeriod: "not_applicable" });
    const room = await draft("room");
    expect((await patch(room, { tenure: "freehold" })).body.fieldErrors).toEqual({ tenure: "not_applicable" });
  });

  it("the database refuses lease years without a lease tenure and a charge without its period", async () => {
    const id = await propertyOfListing(db, await draft("apartment"));
    await expect(db("properties").where({ id }).update({ tenure: "freehold", lease_years_remaining: 5 })).rejects.toThrow(/properties_lease_years/);
    await expect(db("properties").where({ id }).update({ service_charge: 5 })).rejects.toThrow();
  });

  it("are public on the listing page, only while the country still offers the tenure", async () => {
    const pub = (await listingsTable(db).where({ country_code: "JO", status: "published", property_type: "apartment" }).first("id")).id as number;
    await updateTestListing(db, pub, { tenure: "leasehold", lease_years_remaining: 30, service_charge: 40, service_charge_period: "monthly" });
    let res = await request(app).get(`/api/v1/listings/${pub}?lang=en`);
    expect(res.status).toBe(200);
    expect(res.body.listing.tenure).toEqual({ kind: "leasehold", yearsRemaining: 30 });
    expect(res.body.listing.serviceCharge).toEqual({ amount: 40, period: "monthly", currency: "JOD", decimals: 3 });
    await db("countries").where({ code: "JO" }).update({ tenure_options: ["freehold"] });
    res = await request(app).get(`/api/v1/listings/${pub}?lang=en`);
    expect(res.body.listing.tenure).toBeNull();
    await db("countries").where({ code: "JO" }).update({ tenure_options: tenureBefore });
  });
});

describe("an inactive country (SPEC §2.1)", () => {
  it("hides its listings from the public; the owner can still preview", async () => {
    const row = await listingsTable(db, "p").join("users as u", "u.id", "p.owner_id").where({ "p.country_code": "JO", "p.status": "published", "u.email": "owner1@aqar.test" }).first("p.id");
    expect(row).toBeDefined();
    await db("countries").where({ code: "KW" }).update({ is_active: true });
    await db("countries").where({ code: "JO" }).update({ is_active: false });
    clearActiveCountriesCache();
    try {
      expect((await request(app).get(`/api/v1/listings/${row.id}?lang=en`)).status).toBe(404);
      const own = await request(app).get(`/api/v1/listings/${row.id}?lang=en`).set("Cookie", owner);
      expect(own.status).toBe(200);
      expect(own.body.access).toBe("preview");
      expect(own.headers["cache-control"]).toContain("no-store");
    } finally {
      await db("countries").where({ code: "JO" }).update({ is_active: true });
      await db("countries").where({ code: "KW" }).update({ is_active: false });
      clearActiveCountriesCache();
    }
  });
});

describe("contact numbers and counts (SPEC §8, §9)", () => {
  it("creates and changes numbers with a reason, audited; super_admin only; never deleted", async () => {
    const sup = { id: (await db("users").where({ email: "sup.amman@aqar.test" }).first("id")).id, role: "supervisor" as const };
    const input = { phone: "0790000123", whatsapp: true, label: "Amman office", scope: "country" as const, adminAreaId: null, listingId: null, isActive: true };
    await expect(createContactNumber(db, sup, "JO", input, "x")).rejects.toMatchObject({ code: "forbidden" });
    await expect(createContactNumber(db, superAdmin, "JO", input, " ")).rejects.toMatchObject({ code: "reason_required" });
    await expect(createContactNumber(db, superAdmin, "JO", { ...input, phone: "12" }, "x")).rejects.toMatchObject({ code: "phone_invalid" });
    await expect(createContactNumber(db, superAdmin, "JO", { ...input, scope: "admin_area" }, "x")).rejects.toMatchObject({ code: "target_invalid" });
    const id = await createContactNumber(db, superAdmin, "JO", input, "New fallback");
    expect((await listContactNumbers(db, superAdmin, "JO", "en")).find((n) => n.id === id)).toMatchObject({ phone: "+962790000123", scope: "country", isActive: true });
    await updateContactNumber(db, superAdmin, "JO", id, { ...input, isActive: false }, "Switched off");
    await expect(updateContactNumber(db, superAdmin, "JO", id, { ...input, isActive: false }, "again")).rejects.toMatchObject({ code: "no_change" });
    const audit = await db("audit_log").where({ entity_type: "contact_number", entity_id: id }).orderBy("id").select("action", "reason");
    expect(audit).toEqual([
      { action: "contact_number_created", reason: "New fallback" },
      { action: "contact_number_changed", reason: "Switched off" },
    ]);
    // Another country's screen cannot reach it.
    await expect(updateContactNumber(db, superAdmin, "SA", id, input, "x")).rejects.toMatchObject({ code: "not_found" });
  });

  it("counts are scope-filtered for a supervisor and carry no prices", async () => {
    const sup = { id: (await db("users").where({ email: "sup.amman@aqar.test" }).first("id")).id, role: "supervisor" as const };
    const all = await listingCounts(db, superAdmin, "en");
    const mine = await listingCounts(db, sup, "en");
    const total = (c: typeof all) => c.byStatus.reduce((s, r) => s + r.count, 0);
    expect(total(all)).toBeGreaterThan(total(mine));
    expect(total(mine)).toBeGreaterThan(0);
    expect(JSON.stringify(all)).not.toMatch(/price/i);
  });
});
