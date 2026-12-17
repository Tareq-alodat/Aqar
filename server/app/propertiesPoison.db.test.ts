import { randomBytes } from "node:crypto";
import type { Knex } from "knex";
import { RateLimiterMemory } from "rate-limiter-flexible";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEV_PASSWORD, seed, TEST_SEED } from "../db/seeds/01_dev_data";
import { createTestDb } from "../db/test/testDb";
import { requireSecrets } from "../kernel/env";
import { createLimiters } from "../kernel/services/rateLimitService";
import { createServer, type AqarServer } from "./createServer";

/**
 * The "poison" test of OR-0c (SPEC §40.1a; owner condition 1 for PR 4, 2026-12-17): nothing reads the offer columns of
 * `properties` or its old search index any more. The same requests are made before and after every one of those
 * columns is filled with junk (a status no flow shows, a price nobody asked, another holder, words that match a
 * search, a different search index); every answer must stay byte-for-byte the same (after the snapshot script's
 * normalisation of times). The static side is `npm run check:architecture` (category `properties-offer-column`).
 *
 * The columns are restored from a copy at the end (triggers off while poisoned and restored, so nothing recomputes
 * from the junk), so the parity check after this file still holds.
 */

const BASE = "http://localhost:3995";
let db: Knex;
let server: AqarServer;

const TIMESTAMP = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})?/g;
const VOLATILE = /"(waitingHours|waitingMinutes|ageHours|hoursWaiting)":\s*\d+/g;
const normalise = (body: string) => body.replace(TIMESTAMP, "<ts>").replace(VOLATILE, '"$1":<n>');

/** The poisoned columns: every offer column of `properties` that can hold junk under its checks, and the search index. */
const POISON = `
  status = 'draft', status_reason = NULL, returned_fields = NULL, returned_snapshot = NULL, published_at = NULL,
  listing_type = 'sale', rent_period = NULL, price = 987654321, price_state = 'reduced',
  ownership_status = 'full', shared_fraction_numerator = NULL, shared_fraction_denominator = NULL, shared_co_owners_count = NULL,
  lister_type = 'developer', registration_fee_exempt = NOT registration_fee_exempt,
  title_ar = 'سمسمسم poisonword', title_en = 'poisonword title', description_ar = 'poisonword', description_en = 'poisonword',
  assistant_filled = '{"poison": true}'::jsonb, owner_phone_encrypted = NULL, owner_phone_hash = NULL, offers_visibility = 'private',
  owner_id = (SELECT id FROM users WHERE email = 'owner3@aqar.test'), organization_id = NULL,
  assigned_supervisor_id = NULL, assigned_at = NULL, supervisor_changed_by_lister = NOT supervisor_changed_by_lister,
  commission_payer_type = 'owner', commission_terms_version = NULL, commission_terms_accepted_at = NULL, commission_rate = NULL,
  review_started_at = NULL, review_reminded_at = NULL, overdue_reassigned_at = NULL,
  view_count = 424242, slug = 'poison-slug',
  search_tsv = to_tsvector('simple', 'poisonword'), search_norm = 'poisonword'`;
const RESTORED = [
  "status", "status_reason", "returned_fields", "returned_snapshot", "published_at", "listing_type", "rent_period", "price", "price_state",
  "ownership_status", "shared_fraction_numerator", "shared_fraction_denominator", "shared_co_owners_count", "lister_type", "registration_fee_exempt",
  "title_ar", "title_en", "description_ar", "description_en", "assistant_filled", "owner_phone_encrypted", "owner_phone_hash", "offers_visibility",
  "owner_id", "organization_id", "assigned_supervisor_id", "assigned_at", "supervisor_changed_by_lister", "commission_payer_type",
  "commission_terms_version", "commission_terms_accepted_at", "commission_rate", "review_started_at", "review_reminded_at", "overdue_reassigned_at",
  "view_count", "slug", "search_tsv", "search_norm", "currency", "updated_at",
];

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  server = await createServer({
    isProduction: false,
    port: 3995,
    publicBaseUrl: BASE,
    uploadDir: "./uploads",
    db,
    authSecrets: { jwtSecret: randomBytes(32), refreshTokenSecret: randomBytes(32) },
    phoneSecrets: () => requireSecrets(),
    hmr: false,
    logRequests: false,
    limiters: {
      ...createLimiters(),
      api: new RateLimiterMemory({ keyPrefix: "api_poison", points: 100_000, duration: 60 }),
      authIp: new RateLimiterMemory({ keyPrefix: "auth_ip_poison", points: 1000, duration: 60 }),
      loginEmail: new RateLimiterMemory({ keyPrefix: "login_email_poison", points: 1000, duration: 60 }),
    },
  });
});

afterAll(async () => {
  await server?.close();
  await db?.destroy();
});

async function login(email: string): Promise<string> {
  const res = await request(server.app).post("/api/v1/auth/login").set("Origin", BASE).send({ email, password: DEV_PASSWORD });
  expect(res.status, `login ${email}`).toBe(200);
  return ((res.headers["set-cookie"] as unknown as string[]) ?? []).map((c) => c.split(";")[0]).join("; ");
}

describe("nothing reads the offer columns of properties (OR-0c poison test)", () => {
  it("the main flows answer the same with every such column of properties filled with junk", async () => {
    const listing = await db("listings").where({ status: "published" }).orderBy("id").first("id", "slug");
    const pending = await db("listings").where({ status: "pending" }).orderBy("id").first("id");
    const returned = await db("listings").where({ status: "returned" }).orderBy("id").first("id", "owner_id");
    const ownerEmail = (await db("users").where({ id: returned.owner_id }).first("email")).email as string;
    const admin = await login("admin@aqar.test");
    const owner = await login(ownerEmail);
    const sup = await login("sup.amman@aqar.test");
    const bbox = "35.7,31.85,36.05,32.1";
    const cases: Array<[string, string, string | null]> = [
      ["map points", `/api/v1/map/points?country=JO&bbox=${bbox}`, null],
      ["listings page 1", `/api/v1/listings?country=JO&bbox=${bbox}&lang=en&sort=newest&page=1`, null],
      ["listings by price", `/api/v1/listings?country=JO&bbox=${bbox}&lang=ar&sort=price_asc&page=1`, null],
      ["text search", `/api/v1/listings?country=JO&q=${encodeURIComponent("شقة")}&lang=ar&page=1`, null],
      ["text search (one plain word)", `/api/v1/listings?country=JO&q=${encodeURIComponent("واسعة")}&lang=ar&page=1`, null],
      ["text search, two words", `/api/v1/listings?country=JO&q=${encodeURIComponent("شقة عبدون")}&lang=en&sort=relevance&page=1`, null],
      ["text search for the junk word", "/api/v1/listings?country=JO&q=poisonword&lang=en&page=1", null],
      ["listing detail", `/api/v1/listings/${listing.id}?lang=en`, null],
      ["my returned listing (owner)", `/api/v1/my/listings/${returned.id}`, owner],
      ["backoffice queue (admin)", "/api/v1/backoffice/listings?queue=all", admin],
      ["backoffice queue (supervisor)", "/api/v1/backoffice/listings?queue=mine", sup],
      ["backoffice review (admin)", `/api/v1/backoffice/listings/${pending.id}`, admin],
      ["loader map (en)", "/en/jo/map.data", null],
      ["loader map with text search (ar)", `/ar/jo/map.data?q=${encodeURIComponent("عبدون")}`, null],
      ["loader listing page (ar)", `/ar/property/${listing.id}-${listing.slug}.data`, null],
      ["loader backoffice home (supervisor)", "/en/backoffice.data", sup],
      ["loader backoffice queue (admin)", "/en/backoffice/listings.data", admin],
      ["loader new listing, the lister's drafts (owner)", "/en/listings/new.data", owner],
      ["loader edit returned listing (owner)", `/en/listings/${returned.id}/edit.data`, owner],
    ];
    const record = async () => {
      const out: Record<string, string> = {};
      for (const [name, p, cookie] of cases) {
        const r = request(server.app).get(p);
        if (cookie) r.set("Cookie", cookie);
        const res = await r;
        out[name] = `${res.status} ${normalise(res.text ?? "")}`;
      }
      return out;
    };

    const before = await record();
    for (const [name] of cases) expect(before[name], name).toMatch(/^200 /);
    expect(before["text search for the junk word"]).not.toContain("poisonword");

    await db.raw("DROP TABLE IF EXISTS poison_backup");
    await db.raw(`CREATE TABLE poison_backup AS SELECT id, ${RESTORED.join(", ")} FROM properties`);
    await db.raw("ALTER TABLE properties DISABLE TRIGGER USER");
    try {
      const poisoned = await db.raw<{ rowCount: number }>(`UPDATE properties SET ${POISON}`);
      expect(poisoned.rowCount).toBeGreaterThan(10);
      // The two tables really disagree now: any reader of the properties side would answer differently.
      const differ = await db.raw<{ rows: { n: number }[] }>(
        "SELECT count(*)::int AS n FROM properties p JOIN listings l ON l.property_id = p.id WHERE p.price IS DISTINCT FROM l.price AND p.status IS DISTINCT FROM l.status AND p.search_tsv IS DISTINCT FROM l.search_tsv",
      );
      expect(differ.rows[0]!.n).toBeGreaterThan(10);
      const after = await record();
      for (const [name] of cases) expect(after[name], name).toBe(before[name]);
    } finally {
      await db.raw(`UPDATE properties p SET ${RESTORED.map((c) => `${c} = b.${c}`).join(", ")} FROM poison_backup b WHERE b.id = p.id`);
      await db.raw("ALTER TABLE properties ENABLE TRIGGER USER");
      await db.raw("DROP TABLE poison_backup");
    }
  });
});
