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
import { listingContractProblems } from "../../db/test/listingSplit";
import { createTestDb } from "../../db/test/testDb";
import { requireSecrets } from "../../kernel/env";
import { createAuthCookies } from "../../kernel/services/authCookies";
import { createAuthService } from "../../kernel/services/authService";
import { createLimiters } from "../../kernel/services/rateLimitService";
import { LocalDiskStorage } from "../../kernel/services/storageService";
import { createApiRouter } from "../../app/api";

/**
 * OR-0b (SPEC §40.1a): every real path that creates or publishes a listing commits with the deferred foreign keys
 * to `listings` in place. The asking-price snapshot trigger (`listing_indicator_snapshots`) and the risk flags
 * (`listing_risk_flags`) write rows that reference the listing in the same transaction as the write to
 * `properties`, so a path that wrote `properties` without its listing would fail at commit. Each step goes through
 * the HTTP API, one request = one committed transaction, and is then read back from another connection.
 *
 * Paths covered: create a draft (the only insert into `properties` outside the seeds), the wizard's steps, photo
 * upload, submit (auto risk flags), approve, bulk approve, a staff risk flag, a staff price proposal accepted by the
 * lister (price change on a published listing). No path sets sold / rented / archived yet.
 */
let db: Knex;
let app: express.Express;
const uploadDir = mkdtempSync(path.join(tmpdir(), "aqar-paths-"));
const TERMS = { acceptTerms: true, termsVersion: COMMISSION_TERMS_VERSION };
let ABDOUN = { lng: 0, lat: 0 };
let admin: string;
let owner: string;

function buildApp() {
  const limiters = createLimiters();
  for (const k of ["api", "uploads", "authIp", "loginEmail"] as const) limiters[k] = new RateLimiterMemory({ keyPrefix: `${k}_paths`, points: 1_000_000, duration: 60 });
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

/** Creates, fills and submits a listing through the wizard; every step is its own committed request. */
async function submittedListing(price: number): Promise<number> {
  const created = await request(app).post("/api/v1/my/listings").set("Cookie", owner).send({ country: "jo", propertyType: "apartment", listingType: "sale", rentPeriod: null });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const id = created.body.id as number;
  // The draft insert committed with its listing and its own property (ids apart since OR-0c PR 4).
  const draft = await db("listings").where({ id }).first("status", "property_id");
  expect(draft.status).toBe("draft");
  expect(draft.property_id).not.toBe(id);
  expect(await db("properties").where({ id: draft.property_id }).first("id")).toBeTruthy();
  for (const [step, data] of [
    ["location", { point: ABDOUN }],
    ["details", { price, titleAr: "شقة للبيع في عبدون", descriptionAr: "شقة واسعة" }],
  ] as const) {
    const r = await request(app).patch(`/api/v1/my/listings/${id}`).set("Cookie", owner).send({ step, data });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  }
  expect((await request(app).post(`/api/v1/my/listings/${id}/images`).set("Cookie", owner).attach("image", await jpeg(), "p.jpg")).status).toBe(201);
  const sub = await request(app).post(`/api/v1/my/listings/${id}/submit`).set("Cookie", owner).send(TERMS);
  expect(sub.status, JSON.stringify(sub.body)).toBe(200);
  expect((await db("listings").where({ id }).first("status")).status).toBe("pending");
  return id;
}

const snapshots = (id: number) => db("listing_indicator_snapshots").where({ listing_id: id }).orderBy("id").pluck("event") as Promise<string[]>;

describe("every write path that creates or publishes a listing commits with the listing foreign keys (OR-0b)", () => {
  it("create → wizard → submit → approve, then a staff risk flag and an accepted price proposal", async () => {
    const id = await submittedListing(99_000);

    const approved = await request(app).post(`/api/v1/backoffice/listings/${id}/approve`).set("Cookie", admin).send({ confirmLocation: true, confirmContactDetails: true });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect((await db("listings").where({ id }).first("status")).status).toBe("published");
    expect(await snapshots(id)).toEqual(["published"]);

    const flag = await request(app).post(`/api/v1/backoffice/listings/${id}/flags`).set("Cookie", admin).send({ level: "warning", reason: "Check the photos again" });
    expect(flag.status, JSON.stringify(flag.body)).toBe(201);
    expect(await db("listing_risk_flags").where({ id: flag.body.id }).first("listing_id")).toEqual({ listing_id: id });

    const proposal = await request(app).post(`/api/v1/backoffice/listings/${id}/price-proposals`).set("Cookie", admin).send({ price: 95_000, reason: "Closer to the area's range" });
    expect(proposal.status, JSON.stringify(proposal.body)).toBe(201);
    const accepted = await request(app).post(`/api/v1/my/price-proposals/${proposal.body.id}/accept`).set("Cookie", owner);
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(204);
    expect(Number((await db("listings").where({ id }).first("price")).price)).toBe(95_000);
    expect(await snapshots(id)).toEqual(["published", "price_changed"]);
    expect(await db("price_history").where({ listing_id: id }).orderBy("id").pluck("price")).toHaveLength(2);
  });

  it("bulk approve", async () => {
    const ids = [await submittedListing(101_000), await submittedListing(102_000)];
    const res = await request(app).post("/api/v1/backoffice/listings/bulk-approve").set("Cookie", admin).send({ ids });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    for (const id of ids) {
      expect((await db("listings").where({ id }).first("status")).status).toBe("published");
      expect(await snapshots(id)).toEqual(["published"]);
    }
  });

  it("leaves the listings contract clean (every listing has its property, listing_id set, no offer written to properties)", async () => {
    expect(await listingContractProblems(db)).toEqual([]);
    const orphans = await db.raw(
      `SELECT count(*)::int AS n FROM listing_indicator_snapshots s LEFT JOIN listings l ON l.id = s.listing_id WHERE l.id IS NULL
       UNION ALL SELECT count(*)::int FROM listing_risk_flags f LEFT JOIN listings l ON l.id = f.listing_id WHERE f.listing_id IS NOT NULL AND l.id IS NULL`,
    );
    expect(orphans.rows.map((r: { n: number }) => r.n)).toEqual([0, 0]);
  });
});
