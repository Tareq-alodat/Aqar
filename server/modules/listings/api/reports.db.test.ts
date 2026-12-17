import { randomBytes } from "node:crypto";
import express from "express";
import type { Knex } from "knex";
import { RateLimiterMemory } from "rate-limiter-flexible";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEV_PASSWORD, seed, TEST_SEED } from "../../../db/seeds/01_dev_data";
import { createTestDb } from "../../../db/test/testDb";
import { requireSecrets } from "../../../kernel/env";
import { createAuthCookies } from "../../../kernel/services/authCookies";
import { createAuthService } from "../../../kernel/services/authService";
import { createLimiters } from "../../../kernel/services/rateLimitService";
import { createApiRouter } from "../../../app/api";
import { listingRouter } from "./listing";
import { reportsBackofficeRouter } from "./reportsBackoffice";
import { addImage, SubmissionError } from "../services/submissionService";
import { listingsTable, propertyOfListing } from "../../../db/test/listingSplit";

/**
 * UI-3 (SPEC §10, §4.4): "Report a problem with this listing" — the public endpoint (visitors and users, once a
 * day per listing, IP rate limit, flag off = 404), the supervisor's queue (scope, masked note, never the reporter)
 * and handling (status history + audit; a report never changes the listing) — and floor plans kept apart from
 * the photos in public output.
 */

let db: Knex;
let app: express.Express;
const viewSecret = randomBytes(32);

function buildApp({ reportLimit = false } = {}) {
  const limiters = createLimiters();
  limiters.api = new RateLimiterMemory({ keyPrefix: "api_test", points: 1_000_000, duration: 60 });
  limiters.authIp = new RateLimiterMemory({ keyPrefix: "auth_test", points: 1_000_000, duration: 60 });
  if (!reportLimit) limiters.reports = new RateLimiterMemory({ keyPrefix: "reports_test", points: 1_000_000, duration: 60 });
  const service = createAuthService({
    db,
    secrets: { jwtSecret: randomBytes(32), refreshTokenSecret: randomBytes(32) },
    limiters,
    phoneSecrets: () => requireSecrets(),
  });
  const a = express();
  a.use(
    "/api/v1",
    createApiRouter({
      isProduction: true,
      checkDatabase: vi.fn().mockResolvedValue("ok" as const),
      auth: { service, cookies: createAuthCookies({ secure: false }) },
      limiters,
      db,
      views: { secret: viewSecret, secure: false },
      backoffice: { db, ipHashSecret: randomBytes(32), phoneSecrets: () => requireSecrets() },
    }),
  );
  return a;
}

const cookieOf = (res: request.Response) =>
  ((res.headers["set-cookie"] as unknown as string[]) ?? [])
    .map((c) => c.split(";")[0] ?? "")
    .filter((c) => c && !c.endsWith("="))
    .join("; ");
const sessions = new Map<string, string>();
async function login(email: string): Promise<string> {
  const cached = sessions.get(email);
  if (cached) return cached;
  const res = await request(app).post("/api/v1/auth/login").send({ email, password: DEV_PASSWORD });
  expect(res.status, `login ${email}`).toBe(200);
  sessions.set(email, cookieOf(res));
  return sessions.get(email)!;
}
const userId = async (email: string) => (await db("users").where({ email }).first("id")).id as number;

/** Published listings assigned to the Amman supervisor (in her scope). */
async function ammanListings(): Promise<number[]> {
  return (await listingsTable(db).where({ status: "published", assigned_supervisor_id: await userId("sup.amman@aqar.test") }).orderBy("id").pluck("id")) as number[];
}

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  app = buildApp();
});
afterAll(async () => {
  await db.destroy();
});

describe("POST /api/v1/listings/:id/reports", () => {
  it("takes a visitor's report without changing the listing, notifies the assigned supervisor, once a day per IP", async () => {
    const [id] = await ammanListings();
    const before = await listingsTable(db).where({ id }).first("status", "updated_at", "price");
    const notesBefore = Number((await db("notifications").where({ kind: "listing_report" }).count({ n: "*" }).first())!.n);

    const res = await request(app).post(`/api/v1/listings/${id}/reports`).send({ reason: "wrong_price", note: "  The price says 1 JOD  " });
    expect(res.status).toBe(201);
    const row = await db("listing_reports").where({ listing_id: id }).first();
    expect(row).toMatchObject({ reason: "wrong_price", note: "The price says 1 JOD", status: "open", reporter_user_id: null });
    expect(row.reporter_ip_hash).toMatch(/^[0-9a-f]{64}$/);

    // A report never changes the listing by itself.
    expect(await listingsTable(db).where({ id }).first("status", "updated_at", "price")).toEqual(before);
    const notes = await db("notifications").where({ kind: "listing_report" }).orderBy("id", "desc");
    expect(notes.length).toBe(notesBefore + 1);
    expect(notes[0]).toMatchObject({ user_id: await userId("sup.amman@aqar.test"), entity_type: "listing", entity_id: String(id) });
    expect(JSON.stringify(notes[0].data)).not.toContain("reporter");

    const again = await request(app).post(`/api/v1/listings/${id}/reports`).send({ reason: "other" });
    expect(again.status).toBe(409);
    expect(again.body.error).toBe("already_reported");
  });

  it("counts a signed-in user by account, not by IP", async () => {
    const [id] = await ammanListings();
    const cookie = await login("owner2@aqar.test");
    const res = await request(app).post(`/api/v1/listings/${id}/reports`).set("Cookie", cookie).send({ reason: "not_available" });
    expect(res.status).toBe(201);
    expect(await db("listing_reports").where({ listing_id: id, reporter_user_id: await userId("owner2@aqar.test") }).first("id")).toBeTruthy();
    const again = await request(app).post(`/api/v1/listings/${id}/reports`).set("Cookie", cookie).send({ reason: "other" });
    expect(again.status).toBe(409);
  });

  it("validates the reason and the note, and refuses listings that are not on the market", async () => {
    const [, id] = await ammanListings();
    expect((await request(app).post(`/api/v1/listings/${id}/reports`).send({ reason: "spam" })).status).toBe(400);
    expect((await request(app).post(`/api/v1/listings/${id}/reports`).send({ reason: "other", note: "x".repeat(501) })).status).toBe(400);
    const draft = await listingsTable(db).whereNotIn("status", ["published", "reserved"]).first("id");
    expect((await request(app).post(`/api/v1/listings/${draft.id}/reports`).send({ reason: "other" })).status).toBe(404);
    expect((await request(app).post(`/api/v1/listings/999999999/reports`).send({ reason: "other" })).status).toBe(404);
  });

  it("limits visitors by IP (5 an hour)", async () => {
    const limited = buildApp({ reportLimit: true });
    const ids = (await listingsTable(db).where({ status: "published" }).orderBy("id", "desc").limit(6).pluck("id")) as number[];
    const codes: number[] = [];
    for (const id of ids) codes.push((await request(limited).post(`/api/v1/listings/${id}/reports`).send({ reason: "wrong_details" })).status);
    expect(codes.slice(0, 5).every((c) => c === 201 || c === 409)).toBe(true);
    expect(codes[5]).toBe(429);
  });

  it("does not exist while the flag is off", async () => {
    const off = express();
    off.use(express.json());
    off.use(listingRouter({ db, views: { secret: viewSecret, secure: false }, reportsEnabled: false }));
    off.use("/backoffice", reportsBackofficeRouter({ db, ipHashSecret: randomBytes(32), enabled: false }));
    const [id] = await ammanListings();
    expect((await request(off).post(`/listings/${id}/reports`).send({ reason: "other" })).status).toBe(404);
    expect((await request(off).get(`/backoffice/reports`)).status).toBe(404);
  });
});

describe("the report queue (/api/v1/backoffice/reports)", () => {
  it("shows reports in scope only, with the note masked and never the reporter", async () => {
    const [, , id] = await ammanListings();
    await request(app).post(`/api/v1/listings/${id}/reports`).set("Cookie", await login("owner3@aqar.test")).send({ reason: "wrong_details", note: "Call me on 0791234567" });

    const amman = await request(app).get("/api/v1/backoffice/reports?status=open&lang=en").set("Cookie", await login("sup.amman@aqar.test"));
    expect(amman.status).toBe(200);
    expect(amman.headers["cache-control"]).toBe("private, no-store");
    const mine = amman.body.items.find((r: { listingId: number; reason: string }) => r.listingId === id && r.reason === "wrong_details");
    expect(mine).toBeTruthy();
    expect(mine.reporterKind).toBe("user");
    expect(mine.note).not.toContain("0791234567");
    const body = JSON.stringify(amman.body);
    for (const leak of ["reporter_ip_hash", "reporterIpHash", "reporter_user_id", "owner3@aqar.test", "email"]) expect(body).not.toContain(leak);
    expect(amman.body.counts.open).toBeGreaterThanOrEqual(1);

    const regions = await request(app).get("/api/v1/backoffice/reports").set("Cookie", await login("sup.regions@aqar.test"));
    expect(regions.status).toBe(200);
    expect(regions.body.items.some((r: { listingId: number }) => r.listingId === id)).toBe(false);

    expect((await request(app).get("/api/v1/backoffice/reports").set("Cookie", await login("owner1@aqar.test"))).status).toBe(403);
    expect((await request(app).get("/api/v1/backoffice/reports")).status).toBe(401);
  });

  it("handles a report with status history and audit; out of scope is 404, twice is 409", async () => {
    const report = await db("listing_reports as r").join("listings as p", "p.id", "r.listing_id").where({ "r.status": "open", "p.assigned_supervisor_id": await userId("sup.amman@aqar.test") }).first("r.id", "r.listing_id");
    const listingBefore = await listingsTable(db).where({ id: report.listing_id }).first("status", "updated_at");

    const out = await request(app).post(`/api/v1/backoffice/reports/${report.id}/resolve`).set("Cookie", await login("sup.regions@aqar.test")).send({ outcome: "handled" });
    expect(out.status).toBe(404);

    const cookie = await login("sup.amman@aqar.test");
    const res = await request(app).post(`/api/v1/backoffice/reports/${report.id}/resolve`).set("Cookie", cookie).send({ outcome: "dismissed", note: "Price is right" });
    expect(res.status).toBe(200);
    expect(await db("listing_reports").where({ id: report.id }).first("status", "handled_by", "handled_note")).toEqual({ status: "dismissed", handled_by: await userId("sup.amman@aqar.test"), handled_note: "Price is right" });
    expect(await db("status_history").where({ entity_type: "listing_report", entity_id: report.id }).first("from_status", "to_status")).toEqual({ from_status: "open", to_status: "dismissed" });
    expect(await db("audit_log").where({ entity_type: "listing_report", entity_id: report.id }).first("action")).toEqual({ action: "listing_report_dismissed" });
    expect(await listingsTable(db).where({ id: report.listing_id }).first("status", "updated_at")).toEqual(listingBefore);

    const twice = await request(app).post(`/api/v1/backoffice/reports/${report.id}/resolve`).set("Cookie", cookie).send({ outcome: "handled" });
    expect(twice.status).toBe(409);
    expect((await request(app).post(`/api/v1/backoffice/reports/${report.id}/resolve`).set("Cookie", cookie).send({ outcome: "fixed" })).status).toBe(400);
  });
});

describe("floor plans (SPEC §4.4)", () => {
  it("are listed apart from the photos, never the cover, at most 3 per listing", async () => {
    const id = (await db("property_images").join("listings as p", "p.id", "property_images.listing_id").where("p.status", "published").first("p.id")).id as number;
    const cover = (await db("property_images").where({ listing_id: id, kind: "photo" }).orderBy("order_index").first("thumbnail_url")).thumbnail_url;
    const plan = { listing_id: id, property_id: await propertyOfListing(db, id), kind: "floor_plan", url: "/uploads/plan-a.webp", thumbnail_url: "/uploads/plan-a-thumb.webp", width: 800, height: 600 };
    await db("property_images").insert([0, 1, 2].map((order_index) => ({ ...plan, url: `/uploads/plan-${order_index}.webp`, order_index })));
    await expect(db("property_images").insert({ ...plan, order_index: 3 })).rejects.toThrow(/property_images_order_range/);

    const res = await request(app).get(`/api/v1/listings/${id}?lang=en`);
    expect(res.status).toBe(200);
    expect(res.body.listing.floorPlans.map((p: { url: string }) => p.url)).toEqual(["/uploads/plan-0.webp", "/uploads/plan-1.webp", "/uploads/plan-2.webp"]);
    expect(res.body.listing.images.some((p: { url: string }) => p.url.includes("plan-"))).toBe(false);
    expect(res.body.listing.images[0].thumbnailUrl).toBe(cover);
  });

  it("refuses a floor-plan upload while the listing-intake flag is off", async () => {
    const owner = { id: await userId("owner1@aqar.test"), role: "owner" as const };
    const deps = { db, storage: null as never, phoneSecrets: () => requireSecrets(), intakeEnabled: false };
    await expect(addImage(deps, owner, 1, Buffer.alloc(1), "floor_plan")).rejects.toEqual(new SubmissionError("invalid_input"));
  });
});
