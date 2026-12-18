import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import type { Knex } from "knex";
import { RateLimiterMemory } from "rate-limiter-flexible";
import sharp from "sharp";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { COMMISSION_TERMS_VERSION } from "../../../../app/modules/deals/shared";
import { DEV_PASSWORD, seed, TEST_SEED } from "../../../db/seeds/01_dev_data";
import { propertyOfListing, updateTestListing } from "../../../db/test/listingSplit";
import { createTestDb } from "../../../db/test/testDb";
import { requireSecrets } from "../../../kernel/env";
import { createAuthCookies } from "../../../kernel/services/authCookies";
import { createAuthService } from "../../../kernel/services/authService";
import { createLimiters } from "../../../kernel/services/rateLimitService";
import { LocalDiskStorage } from "../../../kernel/services/storageService";
import { createApiRouter } from "../../../app/api";

/**
 * Listing intake, phase 1 (SPEC §7, §37.3a): the `intake` save step of the submit wizard — ownership, area bases,
 * construction, price state against the price history, payment plan, registration fee, fit-out, lister type —
 * its type rules, the DB checks, the submit-time rules, and the flag off (the step acts as if it did not exist).
 */

let db: Knex;
let app: express.Express;
let appOff: express.Express;
const uploadDir = mkdtempSync(path.join(tmpdir(), "aqar-intake-"));
let ABDOUN = { lng: 0, lat: 0 };
const TERMS = { acceptTerms: true, termsVersion: COMMISSION_TERMS_VERSION };
/** One set of auth secrets, so a session works on both apps (flag on and off). */
const SECRETS = { jwtSecret: randomBytes(32), refreshTokenSecret: randomBytes(32) };

function buildApp(intakeEnabled: boolean) {
  const limiters = createLimiters();
  limiters.api = new RateLimiterMemory({ keyPrefix: "api_intake", points: 1_000_000, duration: 60 });
  limiters.uploads = new RateLimiterMemory({ keyPrefix: "uploads_intake", points: 1_000_000, duration: 60 });
  limiters.authIp = new RateLimiterMemory({ keyPrefix: "auth_ip_intake", points: 1_000_000, duration: 60 });
  const auth = createAuthService({ db, secrets: SECRETS, limiters, phoneSecrets: () => requireSecrets() });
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
      submission: { db, storage: new LocalDiskStorage(uploadDir), phoneSecrets: () => requireSecrets(), submissionsPerDay: 100, intakeEnabled },
    }),
  );
  return a;
}

async function login(target: express.Express, email: string): Promise<string> {
  const res = await request(target).post("/api/v1/auth/login").send({ email, password: DEV_PASSWORD });
  expect(res.status).toBe(200);
  return ((res.headers["set-cookie"] as unknown as string[]) ?? []).map((c) => c.split(";")[0]).join("; ");
}

const jpeg = () => sharp({ create: { width: 400, height: 300, channels: 3, background: { r: 90, g: 120, b: 150 } } }).jpeg().toBuffer();

let owner: string;
let agent: string;

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  const c = await db("admin_areas").where({ country_code: "JO", name_ar: "عبدون" }).first(db.raw("ST_X(centroid::geometry) AS lng"), db.raw("ST_Y(centroid::geometry) AS lat"));
  ABDOUN = { lng: Number(Number(c.lng).toFixed(6)), lat: Number(Number(c.lat).toFixed(6)) };
  app = buildApp(true);
  appOff = buildApp(false);
  owner = await login(app, "owner1@aqar.test");
  agent = await login(app, "agent2@aqar.test");
});
afterAll(async () => {
  await db.destroy();
  rmSync(uploadDir, { recursive: true, force: true });
});

const api = (cookie: string, target: express.Express = app) => ({
  create: (body: object) => request(target).post("/api/v1/my/listings").set("Cookie", cookie).send({ country: "jo", ...body }),
  patch: (id: number, step: string, data: object) => request(target).patch(`/api/v1/my/listings/${id}`).set("Cookie", cookie).send({ step, data }),
  upload: async (id: number) => request(target).post(`/api/v1/my/listings/${id}/images`).set("Cookie", cookie).attach("image", await jpeg(), "photo.jpg"),
  submit: (id: number) => request(target).post(`/api/v1/my/listings/${id}/submit`).set("Cookie", cookie).send(TERMS),
});

async function draft(cookie = owner, body: object = { propertyType: "apartment", listingType: "sale", rentPeriod: null }): Promise<number> {
  const res = await api(cookie).create(body);
  expect(res.status).toBe(201);
  return res.body.id as number;
}

/** A draft with everything the submit needs (pin, price, title, one photo). */
async function completeDraft(cookie = owner): Promise<number> {
  const id = await draft(cookie);
  const a = api(cookie);
  await a.patch(id, "location", { point: ABDOUN });
  await a.patch(id, "details", { price: 120000, areaSqm: 150, titleAr: "شقة للبيع" });
  expect((await a.upload(id)).status).toBe(201);
  return id;
}

describe("saving intake facts", () => {
  it("saves every fact and returns it in the owner's draft view (private, no-store)", async () => {
    const id = await draft();
    const a = api(owner);
    await a.patch(id, "details", { price: 90000, areaSqm: 140 });
    const res = await a.patch(id, "intake", {
      ownershipStatus: "shared",
      sharedFractionNumerator: 2,
      sharedFractionDenominator: 15,
      sharedCoOwnersCount: 4,
      areaBasis: "registered_title",
      constructionStatus: "under_construction",
      expectedDeliveryDate: "2027-06-30",
      priceState: "negotiable",
      registrationFeeExempt: true,
      listerType: "developer",
      paymentPlan: { downPayment: 20000.5, monthlyInstallment: 1000, installmentMonths: 60, deliveryLinkedBalancePct: 10 },
      finishes: { fixtureBrand: " Grohe ", mixerOrigin: "imported", securityDoorType: "reinforced_turkish", furnitureHasWarranty: true, homeSystemsQualityIndex: 4, finishesNotes: "تكييف في كل غرفة" },
    });
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body.fieldErrors).toEqual({});
    expect(res.body.draft.intake).toEqual({
      ownershipStatus: "shared",
      sharedFractionNumerator: 2,
      sharedFractionDenominator: 15,
      sharedCoOwnersCount: 4,
      areaBasis: "registered_title",
      landAreaBasis: null,
      constructionStatus: "under_construction",
      expectedDeliveryDate: "2027-06-30",
      priceState: "negotiable",
      registrationFeeExempt: true,
      listerType: "developer",
      paymentPlan: { downPayment: 20000.5, monthlyInstallment: 1000, installmentMonths: 60, deliveryLinkedBalancePct: 10 },
      finishes: {
        fixtureBrand: "Grohe",
        mixerOrigin: "imported",
        securityDoorType: "reinforced_turkish",
        furnitureBrand: null,
        furnitureHasWarranty: true,
        homeSystemsQualityIndex: 4,
        finishesNotes: "تكييف في كل غرفة",
      },
      previousAskingPrice: null,
    });
  });

  it("validates every field with Zod (400 on a bad shape) and refuses facts the listing cannot have", async () => {
    const id = await draft(owner, { propertyType: "land", listingType: "rent", rentPeriod: "yearly" });
    const a = api(owner);
    for (const bad of [
      { ownershipStatus: "half" },
      { sharedCoOwnersCount: 1 },
      { expectedDeliveryDate: "30/06/2027" },
      { finishes: { homeSystemsQualityIndex: 6 } },
      { finishes: { mixerOrigin: "chinese" } },
      { paymentPlan: { installmentMonths: 0 } },
      { listerType: "agent" },
      { unknown: 1 },
    ]) {
      expect((await a.patch(id, "intake", bad)).status, JSON.stringify(bad)).toBe(400);
    }
    const res = await a.patch(id, "intake", {
      constructionStatus: "ready",
      landAreaBasis: "registered_title",
      paymentPlan: { downPayment: 1 },
      finishes: { fixtureBrand: "x" },
      listerType: "owner",
    });
    expect(res.status).toBe(200);
    // Land has no building or plot-of-its-own area; a payment plan is for a sale; the rest is saved (autosave).
    expect(res.body.fieldErrors).toEqual({ constructionStatus: "not_applicable", landAreaBasis: "not_applicable", paymentPlan: "not_applicable", finishes: "not_applicable" });
    expect(res.body.draft.intake).toMatchObject({ constructionStatus: null, landAreaBasis: null, paymentPlan: null, finishes: null, listerType: "owner" });
  });

  it("keeps the share only on a shared ownership, refuses an improper fraction, and drops the delivery date of a ready building", async () => {
    const id = await draft();
    const a = api(owner);
    let res = await a.patch(id, "intake", { ownershipStatus: "shared", sharedFractionNumerator: 15, sharedFractionDenominator: 15 });
    expect(res.body.fieldErrors).toEqual({ sharedFraction: "fraction" });
    expect(res.body.draft.intake.sharedFractionNumerator).toBeNull();
    res = await a.patch(id, "intake", { sharedFractionNumerator: 1, sharedFractionDenominator: 3, sharedCoOwnersCount: 3 });
    expect(res.body.draft.intake).toMatchObject({ sharedFractionNumerator: 1, sharedFractionDenominator: 3, sharedCoOwnersCount: 3 });
    res = await a.patch(id, "intake", { ownershipStatus: "full" });
    expect(res.body.draft.intake).toMatchObject({ ownershipStatus: "full", sharedFractionNumerator: null, sharedFractionDenominator: null, sharedCoOwnersCount: null });

    await a.patch(id, "intake", { constructionStatus: "under_construction", expectedDeliveryDate: "2028-01-01" });
    res = await a.patch(id, "intake", { constructionStatus: "ready" });
    expect(res.body.draft.intake).toMatchObject({ constructionStatus: "ready", expectedDeliveryDate: null });
    res = await a.patch(id, "intake", { expectedDeliveryDate: "2028-01-01" });
    expect(res.body.fieldErrors).toEqual({ expectedDeliveryDate: "not_applicable" });
  });

  it("refuses money with more decimals than the currency (JOD: 3), and an area's basis goes when the area goes", async () => {
    const id = await draft();
    const a = api(owner);
    let res = await a.patch(id, "intake", { paymentPlan: { downPayment: 100.1234, monthlyInstallment: 50.5, installmentMonths: 12 } });
    expect(res.body.fieldErrors).toEqual({ "paymentPlan.downPayment": "decimals" });
    expect(res.body.draft.intake.paymentPlan).toEqual({ downPayment: null, monthlyInstallment: 50.5, installmentMonths: 12, deliveryLinkedBalancePct: null });
    res = await a.patch(id, "intake", { paymentPlan: null });
    expect(res.body.draft.intake.paymentPlan).toBeNull();

    await a.patch(id, "details", { areaSqm: 120 });
    await a.patch(id, "intake", { areaBasis: "computed_estimate" });
    res = await a.patch(id, "details", { areaSqm: null });
    expect(res.body.draft.intake.areaBasis).toBeNull();
  });

  it("reads `reduced` against the listing's own price history (SPEC §28.2), never a stored old price", async () => {
    const id = await draft();
    const a = api(owner);
    await a.patch(id, "details", { price: 100000 });
    let res = await a.patch(id, "intake", { priceState: "reduced" });
    expect(res.body.fieldErrors).toEqual({ priceState: "reduced_needs_history" });
    expect(res.body.draft.intake.priceState).toBeNull();

    // An earlier, higher asking price (as a returned listing has from its first submission).
    await db("price_history").insert({ listing_id: id, property_id: await propertyOfListing(db, id), price: 110000, currency: "JOD", changed_at: new Date(Date.now() - 86_400_000) });
    res = await a.patch(id, "intake", { priceState: "reduced" });
    expect(res.body.fieldErrors).toEqual({});
    expect(res.body.draft.intake).toMatchObject({ priceState: "reduced", previousAskingPrice: 110000 });

    // Raising the price above the earlier one makes `reduced` a missing fact at submit.
    await a.patch(id, "details", { price: 120000 });
    await a.patch(id, "location", { point: ABDOUN });
    await a.patch(id, "details", { titleAr: "شقة" });
    expect((await a.upload(id)).status).toBe(201);
    const submit = await a.submit(id);
    expect(submit.status).toBe(400);
    expect(submit.body.missing).toEqual([{ step: "ownership", field: "priceState" }]);
  });

  it("clears facts a new type or listing type cannot have", async () => {
    const id = await draft();
    const a = api(owner);
    await a.patch(id, "intake", {
      constructionStatus: "under_construction",
      expectedDeliveryDate: "2027-01-01",
      paymentPlan: { downPayment: 1000, monthlyInstallment: 100, installmentMonths: 10 },
      finishes: { fixtureBrand: "Ideal" },
    });
    let res = await a.patch(id, "type", { propertyType: "apartment", listingType: "rent", rentPeriod: "yearly" });
    expect(res.body.draft.intake).toMatchObject({ paymentPlan: null, constructionStatus: "under_construction" });
    res = await a.patch(id, "type", { propertyType: "land", listingType: "sale", rentPeriod: null });
    expect(res.body.draft.intake).toMatchObject({ constructionStatus: null, expectedDeliveryDate: null, finishes: null });
  });
});

describe("the database checks the shapes", () => {
  it("refuses a share on a full ownership, an improper fraction, a delivery date on a ready building and a 6-point quality score", async () => {
    const id = await draft();
    const bad: Array<Record<string, unknown>> = [
      { ownership_status: "full", shared_co_owners_count: 3 },
      { ownership_status: "shared", shared_fraction_numerator: 3, shared_fraction_denominator: 2 },
      { ownership_status: "shared", shared_fraction_numerator: 1 },
      { construction_status: "ready", expected_delivery_date: "2027-01-01" },
      { price_state: "cheap" },
      { lister_type: "agent" },
    ];
    // Offer columns on the listing, the asset's on its property (SPEC §40.1a): each table has its own checks.
    for (const update of bad) await expect(updateTestListing(db, id, update), JSON.stringify(update)).rejects.toThrow(/check constraint/);
    const propertyId = await propertyOfListing(db, id);
    await expect(db("listing_finishes").insert({ listing_id: id, property_id: propertyId, home_systems_quality_index: 6 })).rejects.toThrow(/check constraint/);
    await expect(db("listing_payment_plans").insert({ listing_id: id, property_id: propertyId, delivery_linked_balance_pct: 101 })).rejects.toThrow(/check constraint/);
  });
});

describe("submit", () => {
  it("needs a stated share's fraction and owners, and a payment plan's parts", async () => {
    const id = await completeDraft();
    const a = api(owner);
    await a.patch(id, "intake", { ownershipStatus: "shared", paymentPlan: { downPayment: 10000 } });
    const res = await a.submit(id);
    expect(res.status).toBe(400);
    expect(res.body.missing).toEqual([
      { step: "ownership", field: "sharedFraction" },
      { step: "ownership", field: "sharedCoOwnersCount" },
      { step: "payment", field: "paymentPlan" },
    ]);
  });

  it("stores the lister type (their choice, else from the role), and flags contact details in the fit-out text", async () => {
    const id = await completeDraft();
    await api(owner).patch(id, "intake", { finishes: { finishesNotes: "للاستفسار 0791234567" } });
    expect((await api(owner).submit(id)).status).toBe(200);
    expect((await db("listings").where({ id }).first("lister_type")).lister_type).toBe("owner");
    const audit = await db("audit_log").where({ entity_type: "listing", entity_id: id, action: "contact_details_detected" }).first("after");
    expect(Object.keys(audit.after)).toEqual(["finishes_notes"]);
    expect(JSON.stringify(audit.after)).not.toContain("0791234567");

    const byAgent = await completeDraft(agent);
    expect((await api(agent).submit(byAgent)).status).toBe(200);
    expect((await db("listings").where({ id: byAgent }).first("lister_type")).lister_type).toBe("broker");

    const chosen = await completeDraft(agent);
    await api(agent).patch(chosen, "intake", { listerType: "developer" });
    expect((await api(agent).submit(chosen)).status).toBe(200);
    expect((await db("listings").where({ id: chosen }).first("lister_type")).lister_type).toBe("developer");
  });
});

describe("with the listing-intake flag off", () => {
  it("the intake step does not exist, and the earlier steps and the submit work as before", async () => {
    const off = api(owner, appOff);
    const id = (await off.create({ propertyType: "apartment", listingType: "sale", rentPeriod: null })).body.id as number;
    expect((await off.patch(id, "intake", { priceState: "fixed" })).status).toBe(400);
    expect((await off.patch(id, "intake", { priceState: "fixed" })).body.error).toBe("invalid_input");
    await off.patch(id, "location", { point: ABDOUN });
    await off.patch(id, "details", { price: 80000, titleAr: "شقة" });
    expect((await off.upload(id)).status).toBe(201);
    expect((await off.submit(id)).status).toBe(200);
  });
});
