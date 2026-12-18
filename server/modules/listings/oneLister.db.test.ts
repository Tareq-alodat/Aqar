import { mkdtempSync, rmSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import express from "express";
import type { Knex } from "knex";
import { RateLimiterMemory } from "rate-limiter-flexible";
import sharp from "sharp";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { COMMISSION_TERMS_VERSION } from "../../../app/modules/deals/shared";
import { createApiRouter } from "../../app/api";
import { DEV_PASSWORD, seed, TEST_SEED } from "../../db/seeds/01_dev_data";
import { createTestDb } from "../../db/test/testDb";
import { requireSecrets } from "../../kernel/env";
import { createAuthCookies } from "../../kernel/services/authCookies";
import { createAuthService } from "../../kernel/services/authService";
import { createLimiters } from "../../kernel/services/rateLimitService";
import { LocalDiskStorage } from "../../kernel/services/storageService";
import { DuplicateOfferError, hasConflictingOffer, isDuplicateOfferViolation, listerKeyOf, withOfferRules } from "./services/offerRules";
import { OFFER_COLUMNS, updateListing } from "./services/listingColumns";

/**
 * One active lister per property (SPEC §40.1a, OR-0c PR 3): the unique index `listings_one_active_per_kind`, the
 * exclusion constraint `listings_one_active_lister` with the generated `lister_key`, the service check before a
 * submit and the `409 listing_duplicate_offer` mapping, and the rollback test of the migration (up → down → up,
 * data checked).
 *
 * Until the exact-match link (PR 6) a property has one listing, so a second listing on a property is inserted here by
 * hand, inside a transaction that is rolled back (or deleted at the end), so the contract check after the file holds.
 */

const MIGRATION = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../kernel/db/migrations/20261224000100_listings_one_lister.ts");
const migration = async () => (await import(pathToFileURL(MIGRATION).href)) as { up(k: Knex): Promise<void>; down(k: Knex): Promise<void> };

let db: Knex;
let app: express.Express;
const uploadDir = mkdtempSync(path.join(tmpdir(), "aqar-one-lister-"));
const TERMS = { acceptTerms: true, termsVersion: COMMISSION_TERMS_VERSION };
const EXTRA = 990_001;

interface Row {
  id: number;
  property_id: number;
  owner_id: number;
  organization_id: number | null;
  status: string;
  transaction_kind: string;
  lister_key: string;
}
const COLS = ["id", "property_id", "owner_id", "organization_id", "status", "transaction_kind", "lister_key"];

/** A second listing on `propertyId`, copied from listing `from` with the given changes (status, lister, kind). */
async function addListing(
  q: Knex | Knex.Transaction,
  from: number,
  propertyId: number,
  changes: { id?: number; status?: string; owner_id?: number; organization_id?: number | null; listing_type?: "sale" | "rent"; rent_period?: string | null },
) {
  const cols = OFFER_COLUMNS.filter((c) => !(c in changes));
  const set = Object.keys(changes).filter((c) => c !== "id");
  const shortTerm = changes.rent_period === "daily" || changes.rent_period === "weekly";
  const purpose =
    changes.listing_type === undefined ? "listing_purpose" : changes.listing_type === "sale" ? "'sale'" : shortTerm ? "'short_term_rent'" : "'annual_lease'";
  await q.raw(
    `INSERT INTO listings (id, property_id, listing_purpose, ${[...cols, ...set].join(", ")})
     SELECT ?, ?, ${purpose}, ${[...cols.map((c) => `l.${c}`), ...set.map(() => "?")].join(", ")} FROM listings l WHERE l.id = ?`,
    [changes.id ?? EXTRA, propertyId, ...set.map((c) => (changes as Record<string, string | number | null>)[c] ?? null), from],
  );
}

/** Runs `work` in a transaction that is always rolled back. */
async function inRolledBack(work: (trx: Knex.Transaction) => Promise<void>) {
  const trx = await db.transaction();
  try {
    await work(trx);
  } finally {
    await trx.rollback();
  }
}

/** The error a statement raises, run under a savepoint so the transaction stays usable. */
async function errorOf(trx: Knex.Transaction, work: (t: Knex.Transaction) => Promise<unknown>): Promise<unknown> {
  try {
    await trx.transaction(async (sp) => {
      await work(sp);
    });
    return null;
  } catch (error) {
    return error;
  }
}

function buildApp() {
  const limiters = createLimiters();
  for (const k of ["api", "uploads", "authIp", "loginEmail"] as const) limiters[k] = new RateLimiterMemory({ keyPrefix: `${k}_one_lister`, points: 1_000_000, duration: 60 });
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

let published: Row; // an active listing
let privateOwnerId: number; // a user who is not published's lister

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  app = buildApp();
  published = await db("listings").where({ status: "published", transaction_kind: "sale" }).orderBy("id").first(COLS);
  privateOwnerId = (await db("users").where({ role: "owner" }).whereNot({ id: published.owner_id }).orderBy("id").first("id")).id;
});

afterAll(async () => {
  await db("listings").where("id", ">=", EXTRA).delete();
  await db.destroy();
  rmSync(uploadDir, { recursive: true, force: true });
});

describe("lister_key", () => {
  it("is the organization when set, else the member, for every listing", async () => {
    const rows = await db("listings").select("organization_id", "owner_id", "lister_key");
    expect(rows.length).toBeGreaterThan(10);
    for (const r of rows) expect(r.lister_key).toBe(listerKeyOf(r.organization_id, r.owner_id));
    expect(rows.some((r) => r.lister_key.startsWith("o"))).toBe(true);
    expect(rows.some((r) => r.lister_key.startsWith("u"))).toBe(true);
  });
});

describe("one active listing per transaction kind (unique index)", () => {
  it("refuses a second active listing of the same kind, whoever the lister; drafts and closed listings never hold a property", async () => {
    await inRolledBack(async (trx) => {
      // The same lister, same kind, active: refused.
      const same = await errorOf(trx, (t) => addListing(t, published.id, published.property_id, { status: "pending" }));
      expect(isDuplicateOfferViolation(same)).toBe(true);
      expect(same).toMatchObject({ code: "23505", constraint: "listings_one_active_per_kind" });
      // Draft, archived and sold next to it: allowed (only pending, returned, published and reserved hold a property).
      let id = EXTRA;
      for (const status of ["draft", "archived", "sold"]) {
        expect(await errorOf(trx, (t) => addListing(t, published.id, published.property_id, { id: id++, status }))).toBeNull();
      }
      // A closed listing becoming active again is refused like a new one.
      const reopened = await errorOf(trx, (t) => t("listings").where({ id: EXTRA + 2 }).update({ status: "pending" }));
      expect(isDuplicateOfferViolation(reopened)).toBe(true);
    });
  });
});

describe("one lister across kinds (exclusion constraint)", () => {
  it("the same lister may hold a sale and a rent; another lister may not hold the other kind", async () => {
    await inRolledBack(async (trx) => {
      // Same lister, rent next to the sale: allowed.
      expect(await errorOf(trx, (t) => addListing(t, published.id, published.property_id, { status: "pending", listing_type: "rent", rent_period: "yearly" }))).toBeNull();
      // Another lister (a private owner), a third kind (short-term rent): refused by the exclusion constraint.
      const other = await errorOf(trx, (t) =>
        addListing(t, published.id, published.property_id, { id: EXTRA + 1, status: "pending", listing_type: "rent", rent_period: "daily", owner_id: privateOwnerId, organization_id: null }),
      );
      expect(other).toMatchObject({ code: "23P01", constraint: "listings_one_active_lister" });
      expect(isDuplicateOfferViolation(other)).toBe(true);
      // Another lister as a draft: allowed (a draft holds nothing).
      expect(await errorOf(trx, (t) => addListing(t, published.id, published.property_id, { id: EXTRA + 2, status: "draft", listing_type: "rent", rent_period: "monthly", owner_id: privateOwnerId, organization_id: null }))).toBeNull();
    });
  });

  it("a membership move of the active listing to another lister is refused while another lister's listing is active", async () => {
    await inRolledBack(async (trx) => {
      await addListing(trx, published.id, published.property_id, { status: "pending", listing_type: "rent", rent_period: "yearly" });
      const moved = await errorOf(trx, (t) => t("listings").where({ id: EXTRA }).update({ owner_id: privateOwnerId, organization_id: null }));
      expect(isDuplicateOfferViolation(moved)).toBe(true);
    });
  });

  it("is deferrable: a transfer moves all of a property's active listings in one transaction, checked at commit", async () => {
    await inRolledBack(async (trx) => {
      await addListing(trx, published.id, published.property_id, { status: "pending", listing_type: "rent", rent_period: "yearly" });
      // Deferred: moving one listing first is fine until both have moved.
      await trx.raw("SET CONSTRAINTS listings_one_active_lister DEFERRED");
      await trx("listings").where({ id: EXTRA }).update({ owner_id: privateOwnerId, organization_id: null });
      await trx("listings").where({ id: published.id }).update({ owner_id: privateOwnerId, organization_id: null });
      expect(await errorOf(trx, (t) => t.raw("SET CONSTRAINTS listings_one_active_lister IMMEDIATE"))).toBeNull();
    });
    await inRolledBack(async (trx) => {
      await addListing(trx, published.id, published.property_id, { status: "pending", listing_type: "rent", rent_period: "yearly" });
      await trx.raw("SET CONSTRAINTS listings_one_active_lister DEFERRED");
      await trx("listings").where({ id: EXTRA }).update({ owner_id: privateOwnerId, organization_id: null });
      // Only one moved: the check at the end of the deferral refuses it.
      const err = await errorOf(trx, (t) => t.raw("SET CONSTRAINTS listings_one_active_lister IMMEDIATE"));
      expect(isDuplicateOfferViolation(err)).toBe(true);
    });
  });
});

describe("the service side: check first, then map the constraint to listing_duplicate_offer", () => {
  it("hasConflictingOffer sees the same kind and another lister, never the listing itself or a draft", async () => {
    const base = { propertyId: published.property_id, transactionKind: published.transaction_kind, listerKey: published.lister_key };
    expect(await hasConflictingOffer(db, { listingId: published.id, ...base })).toBe(false);
    expect(await hasConflictingOffer(db, { listingId: EXTRA, ...base })).toBe(true);
    expect(await hasConflictingOffer(db, { listingId: EXTRA, ...base, transactionKind: "annual_rent" })).toBe(false);
    expect(await hasConflictingOffer(db, { listingId: EXTRA, ...base, transactionKind: "annual_rent", listerKey: `u${privateOwnerId}` })).toBe(true);
  });

  it("a write path that breaks a rule gets DuplicateOfferError, with nothing about the other listing", async () => {
    await inRolledBack(async (trx) => {
      // The same lister's rent next to the sale (allowed), then moved to another lister: refused.
      await addListing(trx, published.id, published.property_id, { status: "pending", listing_type: "rent", rent_period: "yearly" });
      const err = await errorOf(trx, (t) => withOfferRules(() => t("listings").where({ id: EXTRA }).update({ owner_id: privateOwnerId, organization_id: null })));
      expect(err).toBeInstanceOf(DuplicateOfferError);
      expect(JSON.stringify(err)).not.toContain(String(published.id));
      expect((err as Error).message).toBe("listing_duplicate_offer");
      // The listings write helper maps it too: the sale moved to another lister while the rent stays.
      const viaCopy = await errorOf(trx, (t) => updateListing(t, published, { owner_id: privateOwnerId, organization_id: null }));
      expect(viaCopy).toBeInstanceOf(DuplicateOfferError);
      // Other errors pass through unchanged.
      const other = await errorOf(trx, (t) => withOfferRules(() => t("listings").where({ id: EXTRA }).update({ status: "bogus" })));
      expect(other).not.toBeInstanceOf(DuplicateOfferError);
    });
  });

  it("submit: 409 listing_duplicate_offer with the fixed answer when another lister's listing is active on the property", async () => {
    const owner = await login("owner1@aqar.test");
    const created = await request(app).post("/api/v1/my/listings").set("Cookie", owner).send({ country: "jo", propertyType: "apartment", listingType: "sale", rentPeriod: null });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.id as number;
    const c = await db("admin_areas").where({ country_code: "JO", name_ar: "عبدون" }).first(db.raw("ST_X(centroid::geometry) AS lng"), db.raw("ST_Y(centroid::geometry) AS lat"));
    for (const [step, data] of [
      ["location", { point: { lng: Number(Number(c.lng).toFixed(6)), lat: Number(Number(c.lat).toFixed(6)) } }],
      ["details", { price: 120_000, titleAr: "شقة للبيع في عبدون", descriptionAr: "شقة واسعة" }],
    ] as const) {
      const r = await request(app).patch(`/api/v1/my/listings/${id}`).set("Cookie", owner).send({ step, data });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    }
    const photo = await sharp({ create: { width: 400, height: 300, channels: 3, background: { r: 90, g: 120, b: 150 } } }).jpeg().toBuffer();
    expect((await request(app).post(`/api/v1/my/listings/${id}/images`).set("Cookie", owner).attach("image", photo, "p.jpg")).status).toBe(201);

    // Another lister's pending rent on the same property (by hand: PR 6 brings the exact-match link that does this).
    const mine = await db("listings").where({ id }).first("lister_key", "property_id");
    const other = await db("listings").where({ status: "pending" }).whereNot({ lister_key: mine.lister_key }).first("id");
    await addListing(db, other.id, mine.property_id, { id: EXTRA + 10, status: "pending", listing_type: "rent", rent_period: "yearly" });
    try {
      const sub = await request(app).post(`/api/v1/my/listings/${id}/submit`).set("Cookie", owner).send(TERMS);
      expect(sub.status).toBe(409);
      expect(sub.body).toEqual({ error: "listing_duplicate_offer" });
      expect(await db("listings").where({ id }).first("status")).toEqual({ status: "draft" });
      expect(await db("status_history").where({ entity_type: "listing", entity_id: id }).count({ n: "*" }).first()).toEqual({ n: "0" });
    } finally {
      await db("listings").where({ id: EXTRA + 10 }).delete();
    }
    // With the other listing gone, the same submit goes through.
    const ok = await request(app).post(`/api/v1/my/listings/${id}/submit`).set("Cookie", owner).send(TERMS);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  });
});

describe("migration rollback (up → down → up, data checked)", () => {
  it("drops and restores lister_key, the index and the constraint; the listings are untouched", async () => {
    const before = await db("listings").orderBy("id").select(COLS);
    const m = await migration();

    await m.down(db);
    const cols = await db("information_schema.columns").where({ table_name: "listings", column_name: "lister_key" }).count({ n: "*" }).first();
    expect(cols).toEqual({ n: "0" });
    expect((await db.raw("SELECT count(*)::int AS n FROM pg_constraint WHERE conname = 'listings_one_active_lister'")).rows[0].n).toBe(0);
    expect((await db.raw("SELECT to_regclass('listings_one_active_per_kind') AS r")).rows[0].r).toBeNull();
    // Without the rules a second active listing of the same kind is accepted…
    await inRolledBack(async (trx) => {
      expect(await errorOf(trx, (t) => addListing(t, published.id, published.property_id, { status: "pending" }))).toBeNull();
    });
    // …and the up refuses to run over such data, naming counts only.
    await inRolledBack(async (trx) => {
      await addListing(trx, published.id, published.property_id, { status: "pending" });
      await trx.raw("SET CONSTRAINTS ALL IMMEDIATE"); // run the deferred checks the insert queued, so the up may alter the table
      const refused = await errorOf(trx, (t) => m.up(t));
      expect(String((refused as Error).message)).toMatch(/^listings_one_lister: 1 properties have two active listings of one kind and 0 have active listings of two listers/);
    });

    await m.up(db);
    expect(await db("listings").orderBy("id").select(COLS)).toEqual(before);
    await inRolledBack(async (trx) => {
      expect(isDuplicateOfferViolation(await errorOf(trx, (t) => addListing(t, published.id, published.property_id, { status: "pending" })))).toBe(true);
      expect(
        isDuplicateOfferViolation(
          await errorOf(trx, (t) =>
            addListing(t, published.id, published.property_id, { id: EXTRA + 1, status: "pending", listing_type: "rent", rent_period: "monthly", owner_id: privateOwnerId, organization_id: null }),
          ),
        ),
      ).toBe(true);
    });
  });
});
