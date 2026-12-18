import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import express from "express";
import type { Knex } from "knex";
import { RateLimiterMemory } from "rate-limiter-flexible";
import sharp from "sharp";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { COMMISSION_TERMS_VERSION } from "../../../app/modules/deals/shared";
import { DEV_PASSWORD, seed, TEST_SEED } from "../../db/seeds/01_dev_data";
import { listingContractProblems, listingsTable, updateTestListing } from "../../db/test/listingSplit";
import { createTestDb } from "../../db/test/testDb";
import { createApiRouter } from "../../app/api";
import { requireSecrets, setFeatureFlagRowsForTests } from "../../kernel";
import { createAuthCookies } from "../../kernel/services/authCookies";
import { createAuthService } from "../../kernel/services/authService";
import { createLimiters } from "../../kernel/services/rateLimitService";
import { LocalDiskStorage } from "../../kernel/services/storageService";
import { runMatchCheck } from "./services/matchService";
import { getDraft, getReturnInfo } from "./services/submissionService";

/**
 * The match check (OR-0c PR 6a, SPEC §40.1a, flag `duplicate_match_check`): the one match function at create,
 * submit, edit and approval (bulk too); the exact link at create (same lister; earlier lister's listings closed;
 * another lister active → not linked); the blocking staff-only `duplicate_match` flag that only the staff decisions
 * clear; the duplicate-match screen's scope; the same-lister link; the platform with the flag off; and the migration's
 * rollback (up → down → up).
 */

const MIGRATION = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../kernel/db/migrations/20261226000100_duplicate_match.ts");
const migration = async () => (await import(pathToFileURL(MIGRATION).href)) as { up(k: Knex): Promise<void>; down(k: Knex): Promise<void> };
const TERMS = { acceptTerms: true, termsVersion: COMMISSION_TERMS_VERSION };

let db: Knex;
let app: express.Express;
const uploadDir = mkdtempSync(path.join(tmpdir(), "aqar-match-"));

function buildApp() {
  const limiters = createLimiters();
  for (const k of ["api", "uploads", "authIp", "loginEmail"] as const) limiters[k] = new RateLimiterMemory({ keyPrefix: `${k}_match`, points: 1_000_000, duration: 60 });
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

type Who = "admin" | "amman" | "regions" | "owner1" | "owner2" | "owner3";
let cookies: Record<Who, string>;
let userIds: Record<Who, number>;

const my = (cookie: string) => ({
  create: (body: object = { propertyType: "apartment", listingType: "sale", rentPeriod: null }) => request(app).post("/api/v1/my/listings").set("Cookie", cookie).send({ country: "jo", ...body }),
  patch: (id: number, step: string, data: object) => request(app).patch(`/api/v1/my/listings/${id}`).set("Cookie", cookie).send({ step, data }),
  upload: async (id: number) =>
    request(app)
      .post(`/api/v1/my/listings/${id}/images`)
      .set("Cookie", cookie)
      .attach("image", await sharp({ create: { width: 400, height: 300, channels: 3, background: { r: 90, g: 120, b: 150 } } }).jpeg().toBuffer(), "photo.jpg"),
  submit: (id: number) => request(app).post(`/api/v1/my/listings/${id}/submit`).set("Cookie", cookie).send(TERMS),
});

const bo = (cookie: string) => ({
  matches: (id: number) => request(app).get(`/api/v1/backoffice/listings/${id}/matches`).set("Cookie", cookie),
  decide: (id: number, body: object) => request(app).post(`/api/v1/backoffice/listings/${id}/matches/decision`).set("Cookie", cookie).send(body),
  link: (id: number, body: object) => request(app).post(`/api/v1/backoffice/listings/${id}/matches/link`).set("Cookie", cookie).send(body),
  decideFlag: (id: number, flagId: number, body: object) => request(app).post(`/api/v1/backoffice/listings/${id}/flags/${flagId}/decision`).set("Cookie", cookie).send(body),
  approve: (id: number, body: object = {}) => request(app).post(`/api/v1/backoffice/listings/${id}/approve`).set("Cookie", cookie).send(body),
  bulk: (ids: number[]) => request(app).post("/api/v1/backoffice/listings/bulk-approve").set("Cookie", cookie).send({ ids }),
  queue: (q = "") => request(app).get(`/api/v1/backoffice/listings${q}`).set("Cookie", cookie),
});

/** The seeded Abdoun building (DLS key 018501200400456): apartment 4 is owner1's published sale, 7 is owner2's. */
const building = (apartment: string) => ({
  jo_land_parcel: { directorate_name: "عمان الغربية", village_name: "عبدون", village_no: "185", basin_no: "12", hay_no: "4", parcel_no: "456", apartment },
});
const keyOf = (apartment: string) => `018501200400456/${apartment}`;

/** The published listing holding a seeded identifier key, with its property and true pin. */
async function seeded(key: string) {
  const r = await db("property_identifiers as i")
    .join("listings as l", "l.property_id", "i.property_id")
    .where({ "i.value_normalized": key, "l.status": "published" })
    .first("l.id", "l.property_id", "l.owner_id", db.raw("ST_X(p.point::geometry) AS lng"), db.raw("ST_Y(p.point::geometry) AS lat"))
    .join("properties as p", "p.id", "l.property_id");
  return { id: r.id as number, propertyId: r.property_id as number, ownerId: r.owner_id as number, point: { lng: Number(Number(r.lng).toFixed(6)), lat: Number(Number(r.lat).toFixed(6)) } };
}

/** A draft at `point` with the given identifiers, ready to submit (price, title, one photo). */
async function draftAt(who: Who, point: { lng: number; lat: number }, identifiers: object | null, kind: "sale" | "rent" = "sale"): Promise<number> {
  const a = my(cookies[who]);
  const created = await a.create({ propertyType: "apartment", listingType: kind, rentPeriod: kind === "rent" ? "monthly" : null });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const id = created.body.id as number;
  const loc = await a.patch(id, "location", { point, ...(identifiers ? { identifiers } : {}) });
  expect(loc.status, JSON.stringify(loc.body)).toBe(200);
  expect(loc.body.fieldErrors).toEqual({});
  await a.patch(id, "details", { price: 99000, titleAr: "شقة" });
  expect((await a.upload(id)).status).toBe(201);
  return id;
}

const listing = async (id: number) => (await db("listings").where({ id }).first("id", "property_id", "status", "status_reason", "property_detached_at")) as { id: number; property_id: number; status: string; status_reason: string | null; property_detached_at: Date | null };
const matchFlags = async (id: number) => (await db("listing_risk_flags").where({ listing_id: id, type: "duplicate_match" }).orderBy("id").select("id", "status", "level", "source", "details")) as Array<{ id: number; status: string; level: string; source: string; details: Record<string, unknown> }>;
const openMatch = async (id: number) => (await matchFlags(id)).find((f) => f.status === "open");

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  app = buildApp();
  const emails: Record<Who, string> = {
    admin: "admin@aqar.test",
    amman: "sup.amman@aqar.test",
    regions: "sup.regions@aqar.test",
    owner1: "owner1@aqar.test",
    owner2: "owner2@aqar.test",
    owner3: "owner3@aqar.test",
  };
  cookies = {} as Record<Who, string>;
  userIds = {} as Record<Who, number>;
  for (const [who, email] of Object.entries(emails) as Array<[Who, string]>) {
    cookies[who] = await login(email);
    userIds[who] = (await db("users").where({ email }).first("id")).id;
  }
});
afterEach(() => setFeatureFlagRowsForTests());
afterAll(async () => {
  await db.destroy();
  rmSync(uploadDir, { recursive: true, force: true });
});

describe("migration (up → down → up)", () => {
  it("rolls back and forward with the data kept: settings, the flag type and the listing-level keys", async () => {
    const m = await migration();
    const flagsBefore = await db("listing_risk_flags").whereNot({ type: "duplicate_match" }).orderBy("id").select("id", "type", "status");
    await db("countries").where({ code: "JO" }).update({ match_distance_m: 40 });
    await m.down(db);
    expect(await db.schema.hasColumn("countries", "match_distance_m")).toBe(false);
    expect(await db.schema.hasColumn("properties", "merged_into_id")).toBe(false);
    expect(await db.schema.hasColumn("listings", "property_detached_at")).toBe(false);
    expect(await db("listing_risk_flags").where({ type: "duplicate_match" }).count({ n: "*" }).first()).toEqual({ n: "0" });
    await m.up(db);
    expect(await db("listing_risk_flags").whereNot({ type: "duplicate_match" }).orderBy("id").select("id", "type", "status")).toEqual(flagsBefore);
    expect((await db("countries").where({ code: "JO" }).first("match_distance_m", "match_size_tolerance_pct")).match_distance_m).toBe(30);
    expect(await listingContractProblems(db)).toEqual([]);
    // The seed's pending duplicate gets its match flag back from the next check.
    const pendingDup = (await db("property_identifiers as i").join("listings as l", "l.property_id", "i.property_id").where({ "i.value_normalized": keyOf("4"), "l.status": "pending" }).first("l.id")).id as number;
    await db.transaction((trx) => runMatchCheck(trx, pendingDup, { trigger: "submit" }));
    expect(await openMatch(pendingDup)).toMatchObject({ level: "danger", source: "auto" });
  });

  it("down refuses while a merged property exists, naming counts only", async () => {
    const m = await migration();
    const a = await seeded(keyOf("4"));
    const b = await seeded(keyOf("7"));
    await expect(
      db.transaction(async (trx) => {
        await trx("properties").where({ id: b.propertyId }).update({ merged_into_id: a.propertyId });
        await m.down(trx);
      }),
    ).rejects.toThrow(/^duplicate_match down: 1 merged properties and 0 detached listings exist/);
  });
});

describe("another lister's active listing (exact match)", () => {
  let target: Awaited<ReturnType<typeof seeded>>;
  let draft: number;
  beforeAll(async () => {
    target = await seeded(keyOf("4"));
    expect(target.ownerId).toBe(userIds.owner1);
  });

  it("create: the draft is not linked and carries the blocking staff-only flag; the lister sees nothing of it", async () => {
    draft = await draftAt("owner3", target.point, building("4"));
    const l = await listing(draft);
    expect(l.property_id).not.toBe(target.propertyId);
    const flag = await openMatch(draft);
    expect(flag).toMatchObject({ level: "danger", source: "auto" });
    expect(flag!.details).toMatchObject({ kind: "exact", basis: "identifier", matchedListingId: target.id });
    // The lister's own view says nothing of the match, the flag or the other listing.
    const view = await request(app).get(`/api/v1/my/listings/${draft}`).set("Cookie", cookies.owner3);
    expect(view.status).toBe(200);
    expect(JSON.stringify(view.body)).not.toMatch(/duplicate|match|risk|flag/i);
    expect(JSON.stringify(view.body)).not.toContain("owner1");
  });

  it("submit: goes to pending, still set aside; approval refuses it and bulk approve skips it", async () => {
    expect((await my(cookies.owner3).submit(draft)).status).toBe(200);
    expect((await listing(draft)).status).toBe("pending");
    expect(await openMatch(draft)).toBeDefined();
    const approve = await bo(cookies.admin).approve(draft, { confirmLocation: true, confirmContactDetails: true, confirmLicenseRenewal: true });
    expect(approve.status).toBe(409);
    expect(approve.body.error).toBe("duplicate_match");
    const bulk = await bo(cookies.admin).bulk([draft]);
    expect(bulk.body).toMatchObject({ approved: [], skipped: [{ id: draft, reason: "duplicate_match" }] });
    expect((await listing(draft)).status).toBe("pending");
    // The detailed-review list holds it.
    const queue = (await bo(cookies.admin).queue("?queue=all&flag=duplicate_match")).body;
    expect(queue.items.map((i: { id: number }) => i.id)).toContain(draft);
    expect(queue.items.every((i: { riskFlags: Array<{ type: string }> }) => i.riskFlags.some((f) => f.type === "duplicate_match"))).toBe(true);
  });

  it("the generic flag decision cannot clear it; the screen shows the match in scope only", async () => {
    const flag = (await openMatch(draft))!;
    const generic = await bo(cookies.admin).decideFlag(draft, Number(flag.id), { decision: "dismissed", reason: "not a duplicate" });
    expect(generic.status).toBe(409);
    expect(generic.body.error).toBe("needs_match_decision");
    const view = (await bo(cookies.admin).matches(draft)).body.matches;
    expect(view).toMatchObject({ flagOpen: true, canDecide: true, canReturn: true, othersElsewhere: 0 });
    // owner1's published apartment 4, and the seed's pending duplicate of it (owner2).
    expect(view.others).toContainEqual(expect.objectContaining({ listingId: target.id, kind: "exact", basis: "identifier" }));
    expect(view.others.every((m: { listingId: number }) => m.listingId !== draft)).toBe(true);
    expect(view.own).toEqual([]);
    // Out of scope: not found. Listers: no back office.
    expect((await bo(cookies.regions).matches(draft)).status).toBe(404);
    expect((await bo(cookies.owner3).matches(draft)).status).toBe(403);
    expect((await bo(cookies.owner1).decide(draft, { decision: "different_property", reason: "x" })).status).toBe(403);
  });

  it("different property: the flag is dismissed (audited) and the matched listing stays out of later checks", async () => {
    expect((await bo(cookies.admin).decide(draft, { decision: "different_property" })).status).toBe(400);
    const res = await bo(cookies.admin).decide(draft, { decision: "different_property", reason: "Another apartment on the same floor" });
    expect(res.status).toBe(200);
    expect((await matchFlags(draft)).map((f) => f.status)).toEqual(["dismissed"]);
    const audit = await db("audit_log").where({ entity_type: "listing", entity_id: draft, action: "duplicate_match_decided" }).first("after", "reason");
    expect(audit).toMatchObject({ reason: "Another apartment on the same floor", after: expect.objectContaining({ decision: "different_property" }) });
    // Re-checks (edit, approval) do not raise it again for the same listing.
    await db.transaction((trx) => runMatchCheck(trx, draft, { trigger: "edit" }));
    expect(await openMatch(draft)).toBeUndefined();
    const approve = await bo(cookies.admin).approve(draft, { confirmLocation: true, confirmContactDetails: true, confirmLicenseRenewal: true });
    expect(approve.body.error).not.toBe("duplicate_match");
  });

  it("same property: returned to the lister with the fixed neutral reason; the flag is resolved; resubmit checks again", async () => {
    const second = await draftAt("owner3", target.point, building("4"));
    expect((await my(cookies.owner3).submit(second)).status).toBe(200);
    expect(await openMatch(second)).toBeDefined();
    const res = await bo(cookies.admin).decide(second, { decision: "same_property", reason: "Same apartment, owner1 holds it" });
    expect(res.status).toBe(200);
    expect(await listing(second)).toMatchObject({ status: "returned", status_reason: "duplicate_match" });
    expect((await matchFlags(second)).map((f) => f.status)).toEqual(["resolved"]);
    const lister = { id: userIds.owner3, role: "owner" } as const;
    expect(await getReturnInfo(db, lister, second)).toEqual({ reason: "", fields: [], match: true });
    const note = await db("notifications").where({ user_id: userIds.owner3, kind: "listing_returned_for_match" }).orderBy("id", "desc").first("data");
    expect(note).toBeDefined();
    // The notice never names the other listing, its lister or the staff reason.
    expect(JSON.stringify(note.data)).not.toMatch(new RegExp(`owner1|${target.id}\\b|Same apartment`));
    // No field has to change; resubmitting runs the check again.
    expect((await my(cookies.owner3).submit(second)).status).toBe(200);
    expect(await openMatch(second)).toBeDefined();
  });

  it("a published listing edited into a match goes back to pending, out of public view", async () => {
    const other = await seeded(keyOf("7"));
    expect(other.ownerId).toBe(userIds.owner2);
    // Staff correct owner2's apartment number to owner1's: the edit re-runs the check.
    const view = (await request(app).get(`/api/v1/backoffice/listings/${other.id}`).set("Cookie", cookies.admin)).body.review.listing;
    const res = await request(app)
      .patch(`/api/v1/backoffice/listings/${other.id}`)
      .set("Cookie", cookies.admin)
      .send({ expectedUpdatedAt: view.updatedAt, steps: [{ step: "location", data: { identifiers: building("4") } }] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await listing(other.id)).status).toBe("pending");
    expect(await openMatch(other.id)).toBeDefined();
    expect((await request(app).get(`/api/v1/listings/${other.id}`)).status).toBe(404);
    const history = await db("status_history").where({ entity_type: "listing", entity_id: other.id }).orderBy("id", "desc").first("from_status", "to_status", "reason", "actor_user_id");
    expect(history).toMatchObject({ from_status: "published", to_status: "pending", reason: "duplicate_match", actor_user_id: null });
  });
});

describe("exact link at create", () => {
  it("same lister: the draft joins their property silently, with no flag", async () => {
    // A fresh apartment owner1 has pending for sale; their rent draft of it joins its property.
    const at = (await seeded(keyOf("4"))).point;
    const sale = await draftAt("owner1", at, building("31"));
    expect((await my(cookies.owner1).submit(sale)).status).toBe(200);
    const target = { propertyId: (await listing(sale)).property_id };
    const id = await draftAt("owner1", at, building("31"), "rent");
    expect((await listing(id)).property_id).toBe(target.propertyId);
    expect(await matchFlags(id)).toEqual([]);
    const audit = await db("audit_log").where({ entity_type: "listing", entity_id: id, action: "listing_linked_to_property" }).first("after");
    expect(audit.after).toMatchObject({ property_id: target.propertyId });
    expect(await listingContractProblems(db)).toEqual([]);
  });

  it("an earlier lister's listings all closed: linked, and the earlier lister's archive no longer shows the property", async () => {
    // A fresh apartment: owner2 lists it, it closes, owner3 lists it later.
    const at = (await seeded(keyOf("4"))).point;
    const earlier = await draftAt("owner2", at, building("21"));
    expect((await my(cookies.owner2).submit(earlier)).status).toBe(200);
    await updateTestListing(db, earlier, { status: "archived" });
    const later = await draftAt("owner3", at, building("21"));
    const old = await listing(earlier);
    expect((await listing(later)).property_id).toBe(old.property_id);
    expect(old.property_detached_at).not.toBeNull();
    expect(await matchFlags(later)).toEqual([]);
    const view = await getDraft(db, { id: userIds.owner2, role: "owner" }, earlier);
    expect(view.location.point).toBeNull();
    expect(view.identifiers).toEqual({});
    expect(view.details.price).toBe(99000);
    expect(await listingContractProblems(db)).toEqual([]);
  });
});

describe("same-lister link on the duplicate-match screen", () => {
  it("staff join the lister's two properties (audited, merged_into_id kept); two active sales are refused", async () => {
    const target = await seeded(keyOf("4"));
    // owner1's rent at the same place with no identifier: an approximate same-lister match, not linked at create.
    const size = Number((await db("properties").where({ id: target.propertyId }).first("area_sqm")).area_sqm);
    const a = my(cookies.owner1);
    const id = (await a.create({ propertyType: "apartment", listingType: "rent", rentPeriod: "yearly" })).body.id as number;
    await a.patch(id, "location", { point: target.point });
    await a.patch(id, "details", { price: 900, titleAr: "شقة", areaSqm: size });
    expect((await a.upload(id)).status).toBe(201);
    expect((await a.submit(id)).status).toBe(200);
    const from = (await listing(id)).property_id;
    expect(from).not.toBe(target.propertyId);
    const view = (await bo(cookies.admin).matches(id)).body.matches;
    expect(view.own.map((m: { listingId: number }) => m.listingId)).toContain(target.id);
    expect((await bo(cookies.admin).link(id, { targetListingId: target.id })).status).toBe(400);
    const res = await bo(cookies.admin).link(id, { targetListingId: target.id, reason: "Same apartment, listed for rent too" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await listing(id)).property_id).toBe(target.propertyId);
    expect((await db("properties").where({ id: from }).first("merged_into_id")).merged_into_id).toBe(target.propertyId);
    expect(await db("audit_log").where({ entity_type: "listing", entity_id: id, action: "property_merged" }).first("id")).toBeDefined();
    expect(await listingContractProblems(db)).toEqual([]);
    // Another lister's listing is never a link target.
    const owner2Pending = (await listingsTable(db).where({ status: "pending", owner_id: userIds.owner2 }).first("id")).id as number;
    expect((await bo(cookies.admin).link(owner2Pending, { targetListingId: target.id, reason: "x" })).body.error).toBe("not_same_lister");
    // owner1's pending sale (apartment 9) cannot join a property that already has their active sale.
    const sale = (await db("property_identifiers as i").join("listings as l", "l.property_id", "i.property_id").where({ "i.value_normalized": keyOf("9"), "l.status": "pending" }).first("l.id")).id as number;
    expect((await bo(cookies.admin).link(sale, { targetListingId: target.id, reason: "x" })).body.error).toBe("listing_duplicate_offer");
  });
});

describe("with the flag off (SPEC §32)", () => {
  it("no link, no match flag, no screen; the old duplicate_identifier check flags instead", async () => {
    setFeatureFlagRowsForTests([{ key: "duplicate_match_check", level: "global", levelValue: null, enabled: null, killSwitch: true }]);
    const target = await seeded(keyOf("4"));
    const id = await draftAt("owner2", target.point, building("4"), "rent");
    expect((await listing(id)).property_id).not.toBe(target.propertyId);
    expect((await my(cookies.owner2).submit(id)).status).toBe(200);
    expect(await matchFlags(id)).toEqual([]);
    const types = (await db("listing_risk_flags").where({ listing_id: id, status: "open" }).pluck("type")) as string[];
    expect(types).toContain("duplicate_identifier");
    expect((await bo(cookies.admin).matches(id)).status).toBe(404);
    const approve = await bo(cookies.admin).approve(id, { confirmLocation: true, confirmContactDetails: true, confirmLicenseRenewal: true });
    expect(approve.body.error).not.toBe("duplicate_match");
  });
});
