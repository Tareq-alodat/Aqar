import { mkdtempSync, rmSync } from "node:fs";
import { listingsTable, updateTestListing } from "../../db/test/listingSplit";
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
import { runAvailabilityJob } from "../moderation/services/availabilityService";

/**
 * Milestone 7e-risk (SPEC §31): listing risk flags. The checks of 7b–7d as auto flags re-checked by the system
 * (resolved with "condition cleared"), the new danger flag "price below the DLS administrative value", staff flags
 * with reasons, the approval confirmations, bulk approve skipping warning and danger flags — and that the lister
 * never sees any of it.
 */

let db: Knex;
let app: express.Express;
const uploadDir = mkdtempSync(path.join(tmpdir(), "aqar-risk-"));

function buildApp() {
  const limiters = createLimiters();
  for (const k of ["api", "uploads", "authIp", "loginEmail"] as const) limiters[k] = new RateLimiterMemory({ keyPrefix: `${k}_risk`, points: 1_000_000, duration: 60 });
  limiters.mapPoints = new RateLimiterMemory({ keyPrefix: "points_risk", points: 1_000_000, duration: 60 });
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

let cookies: Record<"admin" | "amman" | "regions" | "owner1" | "owner2" | "owner3", string>;
let adminId: number;

const bo = (cookie: string) => ({
  review: (id: number) => request(app).get(`/api/v1/backoffice/listings/${id}`).set("Cookie", cookie),
  queue: (q = "") => request(app).get(`/api/v1/backoffice/listings${q}`).set("Cookie", cookie),
  flags: (id: number) => request(app).get(`/api/v1/backoffice/listings/${id}/flags`).set("Cookie", cookie),
  raise: (id: number, body: object) => request(app).post(`/api/v1/backoffice/listings/${id}/flags`).set("Cookie", cookie).send(body),
  decide: (id: number, flagId: number, body: object) => request(app).post(`/api/v1/backoffice/listings/${id}/flags/${flagId}/decision`).set("Cookie", cookie).send(body),
  dls: (id: number, identId: number, body: object) => request(app).post(`/api/v1/backoffice/listings/${id}/identifiers/${identId}/dls-check`).set("Cookie", cookie).send(body),
  approve: (id: number, body: object = {}) => request(app).post(`/api/v1/backoffice/listings/${id}/approve`).set("Cookie", cookie).send(body),
  bulk: (ids: number[]) => request(app).post("/api/v1/backoffice/listings/bulk-approve").set("Cookie", cookie).send({ ids }),
});

const flagsOf = async (id: number) =>
  ((await db("listing_risk_flags").where({ listing_id: id }).orderBy("id").select("id", "type", "level", "source", "status", "details", "raised_by", "decided_by", "reason")) as Array<{ id: string; type: string; level: string; source: string; status: string; details: Record<string, unknown>; raised_by: number | null; decided_by: number | null; reason: string | null }>).map(
    (f) => ({ ...f, id: Number(f.id) }),
  );
const open = async (id: number) => (await flagsOf(id)).filter((f) => f.status === "open");

/** The seeded land sale (DLS key 017900900000088): 1452 m², asking 173,000. */
let land: { id: number; identifierId: number; lng: number; lat: number; area: number };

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
  adminId = (await db("users").where({ email: "admin@aqar.test" }).first("id")).id;
  const ident = await db("property_identifiers as i").join("listings as l", "l.property_id", "i.property_id").where({ "i.value_normalized": "017900900000088" }).first("i.id", "i.property_id", "l.id as listing_id");
  const p = (await db.raw("SELECT area_sqm, ST_X(point::geometry) AS lng, ST_Y(point::geometry) AS lat FROM properties WHERE id = ?", [ident.property_id])).rows[0];
  land = { id: ident.listing_id, identifierId: ident.id, lng: p.lng, lat: p.lat, area: Number(p.area_sqm) };
});
afterAll(async () => {
  await db.destroy();
  rmSync(uploadDir, { recursive: true, force: true });
});

describe("auto flags (SPEC §31.1, §31.2)", () => {
  it("the seed's pending listings carry their checks as flags: location (warning), another lister's match (danger), same building (info)", async () => {
    const rows = await db("listing_risk_flags as f").join("listings as p", "p.id", "f.listing_id").where({ "p.status": "pending", "f.status": "open" }).select("f.type", "f.level", "f.source", "f.raised_by");
    expect(rows.map((r) => r.type).sort()).toEqual(expect.arrayContaining(["duplicate_match", "location_review", "same_building"]));
    // With the match check on (OR-0c PR 6a), the duplicate parcel is the match flag, not duplicate_identifier.
    expect(rows.map((r) => r.type)).not.toContain("duplicate_identifier");
    for (const r of rows) expect(r).toMatchObject({ source: "auto", raised_by: null });
    expect(rows.find((r) => r.type === "duplicate_match")!.level).toBe("danger");
    expect(rows.find((r) => r.type === "same_building")!.level).toBe("info");
  });

  it("a DLS check raises the area, pin and price flags; the price below the administrative value is danger, for a land sale", async () => {
    const far = { lng: land.lng + 0.01, lat: land.lat };
    const res = await bo(cookies.admin).dls(land.id, land.identifierId, { adminPricePerSqm: 95, dlsAreaSqm: 1888, ...far });
    expect(res.status).toBe(201);
    const flags = await open(land.id);
    expect(flags.map((f) => [f.type, f.level])).toEqual(
      expect.arrayContaining([
        ["dls_area_mismatch", "warning"],
        ["dls_pin_distance", "warning"],
        ["price_below_admin_value", "danger"],
      ]),
    );
    const price = flags.find((f) => f.type === "price_below_admin_value")!;
    // 95 × 1888 = 179,360 against an asking price of 173,000: figures only, no text, no personal data.
    expect(price.details).toEqual({ identifierId: land.identifierId, askingPrice: 173000, adminValue: 179360, adminPricePerSqm: 95, dlsAreaSqm: 1888, shortfallPct: 3.5, currency: "JOD" });
    const area = flags.find((f) => f.type === "dls_area_mismatch")!;
    expect(area.details).toMatchObject({ listingAreaSqm: land.area, dlsAreaSqm: 1888, tolerancePct: 5 });
    // Every raise is in the status history (entity listing_risk_flag) and the audit log (entity listing, actor = the system).
    expect(await db("status_history").where({ entity_type: "listing_risk_flag", entity_id: price.id }).select("from_status", "to_status", "actor_user_id")).toEqual([
      { from_status: null, to_status: "open", actor_user_id: null },
    ]);
    const audit = await db("audit_log").where({ entity_type: "listing", entity_id: land.id, action: "risk_flag_raised" }).select("actor_user_id", "after");
    expect(audit.find((a) => a.after.flag_id === price.id)).toMatchObject({ actor_user_id: null, after: { type: "price_below_admin_value", level: "danger", details_adminValue: 179360 } });
  });

  it("when the condition clears, the system resolves the flag with the reason 'condition cleared'", async () => {
    const res = await bo(cookies.admin).dls(land.id, land.identifierId, { adminPricePerSqm: 50, dlsAreaSqm: land.area, lng: land.lng, lat: land.lat });
    expect(res.status).toBe(201);
    expect(await open(land.id)).toEqual([]);
    const closed = (await flagsOf(land.id)).filter((f) => ["dls_area_mismatch", "dls_pin_distance", "price_below_admin_value"].includes(f.type));
    for (const f of closed) expect(f).toMatchObject({ status: "resolved", reason: "condition cleared", decided_by: null });
    const history = await db("status_history").where({ entity_type: "listing_risk_flag" }).whereIn("entity_id", closed.map((f) => f.id)).where({ to_status: "resolved" });
    expect(history).toHaveLength(closed.length);
  });

  it("a staff decision stands while the figures are the same; new figures raise the flag again", async () => {
    await bo(cookies.admin).dls(land.id, land.identifierId, { adminPricePerSqm: 200, dlsAreaSqm: land.area, lng: land.lng, lat: land.lat });
    const flag = (await open(land.id)).find((f) => f.type === "price_below_admin_value")!;
    expect(flag).toBeDefined();
    // Dismissing needs a reason.
    expect((await bo(cookies.admin).decide(land.id, flag.id, { decision: "dismissed", reason: "  " })).status).toBe(400);
    expect((await bo(cookies.admin).decide(land.id, flag.id, { decision: "dismissed", reason: "Price confirmed with the owner's deed" })).status).toBe(200);
    expect((await flagsOf(land.id)).find((f) => f.id === flag.id)).toMatchObject({ status: "dismissed", decided_by: adminId, reason: "Price confirmed with the owner's deed" });
    expect((await bo(cookies.admin).decide(land.id, flag.id, { decision: "resolved", reason: "again" })).body.error).toBe("flag_not_open");
    // The same check again: not raised.
    await bo(cookies.admin).dls(land.id, land.identifierId, { adminPricePerSqm: 200, dlsAreaSqm: land.area, lng: land.lng, lat: land.lat });
    expect((await open(land.id)).some((f) => f.type === "price_below_admin_value")).toBe(false);
    // Another administrative price: raised again.
    await bo(cookies.admin).dls(land.id, land.identifierId, { adminPricePerSqm: 210, dlsAreaSqm: land.area, lng: land.lng, lat: land.lat });
    expect((await open(land.id)).some((f) => f.type === "price_below_admin_value")).toBe(true);
  });
});

describe("price below the DLS administrative value (SPEC §31.2)", () => {
  it("is not raised for a unit in a building, whose parcel value is shared", async () => {
    const flat = await db("property_identifiers as i").join("listings as p", "p.property_id", "i.property_id").where({ "i.value_normalized": "018501200400456/4", "p.status": "published" }).first("i.id as ident", "p.id", "p.property_id");
    const p = (await db.raw("SELECT ST_X(point::geometry) AS lng, ST_Y(point::geometry) AS lat FROM properties WHERE id = ?", [flat.property_id])).rows[0];
    expect((await bo(cookies.admin).dls(flat.id, flat.ident, { adminPricePerSqm: 100000, dlsAreaSqm: 900, lng: p.lng, lat: p.lat })).status).toBe(201);
    expect((await open(flat.id)).some((f) => f.type === "price_below_admin_value")).toBe(false);
  });
});

describe("approval and bulk approve (SPEC §31.3)", () => {
  it("an open danger flag needs an explicit confirmation with a note; the flag is then resolved with the note, audited", async () => {
    await updateTestListing(db, land.id, { status: "pending", assigned_supervisor_id: null, review_started_at: db.fn.now() });
    const flag = (await open(land.id)).find((f) => f.type === "price_below_admin_value")!;
    const approve = (body: object) => bo(cookies.admin).approve(land.id, { confirmContactDetails: true, ...body });
    expect((await approve({})).body.error).toBe("confirm_danger");
    expect((await approve({ confirmDanger: true })).body.error).toBe("danger_note_required");
    expect((await listingsTable(db).where({ id: land.id }).first("status")).status).toBe("pending");
    expect((await approve({ confirmDanger: true, dangerNote: "Inherited plot, price checked with the deed" })).status).toBe(200);
    expect((await flagsOf(land.id)).find((f) => f.id === flag.id)).toMatchObject({ status: "resolved", decided_by: adminId, reason: "Inherited plot, price checked with the deed" });
    const audit = await db("audit_log").where({ entity_type: "listing", entity_id: land.id, action: "listing_approved" }).orderBy("id", "desc").first("after");
    expect(audit.after).toMatchObject({ danger_confirmed: ["price_below_admin_value"], danger_note: "Inherited plot, price checked with the deed" });
    // The lister's notification says "published", nothing about the flag.
    const note = await db("notifications").where({ entity_type: "listing", entity_id: land.id }).orderBy("id", "desc").first("kind", "data");
    expect(note.kind).toBe("listing_published");
    expect(JSON.stringify(note.data)).not.toMatch(/flag|danger|admin|risk/i);
  });

  it("bulk approve skips open warning and danger flags with the reason; info flags never block", async () => {
    const byType = async (type: string) =>
      (await db("listing_risk_flags as f").join("listings as p", "p.id", "f.listing_id").where({ "p.status": "pending", "f.type": type, "f.status": "open" }).first("p.id")).id as number;
    const duplicate = await byType("duplicate_match");
    const location = await byType("location_review");
    // A pending listing whose only open flag is the same-building hint.
    const infoOnly = (
      await listingsTable(db, "p")
        .where({ "p.status": "pending" })
        .whereExists(db("listing_risk_flags as f").whereRaw("f.listing_id = p.id").where({ "f.type": "same_building", "f.status": "open" }))
        .whereNotExists(db("listing_risk_flags as f").whereRaw("f.listing_id = p.id").where({ "f.status": "open" }).whereNot({ "f.level": "info" }))
        .first("p.id")
    ).id as number;
    await updateTestListing(db, infoOnly, { description_ar: "وصف", description_en: null });
    const res = await bo(cookies.admin).bulk([duplicate, location, infoOnly]);
    expect(res.status).toBe(200);
    expect(res.body.approved).toEqual([infoOnly]);
    expect(res.body.skipped).toEqual(
      expect.arrayContaining([
        { id: duplicate, reason: "duplicate_match" },
        { id: location, reason: "location_review" },
      ]),
    );
    // A flag never changes the status by itself.
    expect((await listingsTable(db).where({ id: duplicate }).first("status")).status).toBe("pending");
  });
});

describe("staff flags (SPEC §31.1)", () => {
  it("the supervisor in scope or the super_admin raises one with a reason; out of scope is not found; listers have no access", async () => {
    const pending = await listingsTable(db)
      .where({ status: "pending", assigned_supervisor_id: (await db("users").where({ email: "sup.amman@aqar.test" }).first("id")).id })
      .first("id");
    // The match flag (OR-0c PR 6a) has its own decision; this test is about the staff flag's confirmation.
    if (await db("listing_risk_flags").where({ listing_id: pending.id, type: "duplicate_match", status: "open" }).first("id")) {
      const decided = await request(app).post(`/api/v1/backoffice/listings/${pending.id}/matches/decision`).set("Cookie", cookies.admin).send({ decision: "different_property", reason: "Different unit" });
      expect(decided.status).toBe(200);
    }
    expect(pending).toBeDefined();
    expect((await bo(cookies.amman).raise(pending.id, { level: "danger" })).status).toBe(400);
    expect((await bo(cookies.regions).raise(pending.id, { level: "danger", reason: "x" })).status).toBe(404);
    expect((await bo(cookies.owner1).raise(pending.id, { level: "danger", reason: "x" })).status).toBe(403);
    const res = await bo(cookies.amman).raise(pending.id, { level: "danger", reason: "Same photos as a listing from last month" });
    expect(res.status).toBe(201);
    expect((await bo(cookies.amman).raise(pending.id, { level: "warning", reason: "again" })).body.error).toBe("flag_open");
    const flag = (await flagsOf(pending.id)).find((f) => f.id === res.body.id)!;
    expect(flag).toMatchObject({ type: "staff_concern", level: "danger", source: "staff", status: "open", reason: "Same photos as a listing from last month" });
    // A staff danger flag needs the same confirmation before approval.
    const flags = (await bo(cookies.amman).flags(pending.id)).body;
    expect(flags.open.find((f: { id: number }) => f.id === flag.id)).toMatchObject({ type: "staff_concern", level: "danger", raisedBy: expect.any(String) });
    expect((await bo(cookies.admin).approve(pending.id, { confirmLocation: true, confirmContactDetails: true, confirmLicenseRenewal: true })).body.error).toBe("confirm_danger");
    // Resolving needs a reason; recorded in the history and the audit log.
    expect((await bo(cookies.amman).decide(pending.id, flag.id, { decision: "resolved" })).status).toBe(400);
    expect((await bo(cookies.amman).decide(pending.id, flag.id, { decision: "resolved", reason: "Photos are the owner's own" })).status).toBe(200);
    expect(await db("status_history").where({ entity_type: "listing_risk_flag", entity_id: flag.id }).orderBy("id").pluck("to_status")).toEqual(["open", "resolved"]);
    expect(await db("audit_log").where({ entity_type: "listing", entity_id: pending.id }).whereIn("action", ["risk_flag_raised", "risk_flag_resolved"]).whereNotNull("actor_user_id").orderBy("id").pluck("action")).toEqual([
      "risk_flag_raised",
      "risk_flag_resolved",
    ]);
  });
});

describe("the 15-minute job (SPEC §31.1)", () => {
  it("re-checks every pending listing", async () => {
    const pending = (await listingsTable(db).where({ status: "pending" }).pluck("id")) as number[];
    const target = (await db("listing_risk_flags as f").join("listings as p", "p.id", "f.listing_id").where({ "p.status": "pending", "f.type": "location_review", "f.status": "open" }).first("p.id")).id as number;
    await db("listing_risk_flags").where({ listing_id: target }).delete();
    const result = await runAvailabilityJob(db);
    expect(result.riskChecked).toBe(pending.length);
    expect((await open(target)).map((f) => f.type)).toContain("location_review");
  });
});

describe("privacy (SPEC §31.4)", () => {
  it("the lister's own view of a flagged listing has no flag, reason or figures, and the back office is never cached", async () => {
    const flagged = await db("listing_risk_flags as f").join("listings as p", "p.id", "f.listing_id").join("users as u", "u.id", "p.owner_id").where({ "f.status": "open" }).first("p.id", "u.email");
    const cookie = cookies[flagged.email.split("@")[0] as "owner1" | "owner2" | "owner3"];
    const mine = await request(app).get(`/api/v1/my/listings/${flagged.id}`).set("Cookie", cookie);
    expect(mine.status).toBe(200);
    const text = JSON.stringify(mine.body);
    for (const word of ["risk", "flag", "location_review", "duplicate_identifier", "same_building", "needsReview", "condition cleared"]) expect(text).not.toContain(word);
    const notifications = JSON.stringify((await request(app).get("/api/v1/my/notifications").set("Cookie", cookie)).body);
    expect(notifications).not.toMatch(/risk_flag|location_review|price_below/);
    const review = await bo(cookies.admin).flags(flagged.id);
    expect(review.headers["cache-control"]).toBe("private, no-store");
    expect((await request(app).get(`/api/v1/backoffice/listings/${flagged.id}/flags`).set("Cookie", cookie)).status).toBe(403);
  });
});
