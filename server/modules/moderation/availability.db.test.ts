import { randomBytes } from "node:crypto";
import express from "express";
import type { Knex } from "knex";
import { RateLimiterMemory } from "rate-limiter-flexible";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { OPEN_LISTING_STATUSES } from "../../../app/kernel/shared/constants";
import { DEV_PASSWORD, seed, TEST_SEED } from "../../db/seeds/01_dev_data";
import { syncListings } from "../../db/test/listingCopy";
import { createTestDb } from "../../db/test/testDb";
import { requireSecrets } from "../../kernel/env";
import { reassignListing } from "./services/assignmentService";
import { createAuthCookies } from "../../kernel/services/authCookies";
import { createAuthService } from "../../kernel/services/authService";
import { runAvailabilityJob, supervisorStatus } from "./services/availabilityService";
import { resolveContactNumber } from "../listings";
import { createLimiters } from "../../kernel/services/rateLimitService";
import { canBeAssigned, findAssignee, listAssignable } from "../../kernel/services/scopeService";
import { LocalDiskStorage } from "../../kernel/services/storageService";
import { createApiRouter } from "../../app/api";

/**
 * Milestone 7b-2: supervisor availability (SPEC §4.2 B). Leave moves open listings to the
 * backup (or normal assignment) and hides the supervisor; the workload cap skips them; the
 * overdue job reminds at 1× the deadline and reassigns at 2×, exactly once, also with two
 * instances; contact numbers follow the new assignee; the lister's choice is refused for
 * unavailable or out-of-scope supervisors.
 */

let db: Knex;
let app: express.Express;

function buildApp() {
  const limiters = createLimiters();
  for (const k of ["api", "uploads", "authIp", "loginEmail"] as const) limiters[k] = new RateLimiterMemory({ keyPrefix: `${k}_av`, points: 1_000_000, duration: 60 });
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
      submission: { db, storage: new LocalDiskStorage("./uploads"), phoneSecrets: () => requireSecrets(), submissionsPerDay: 100 },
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

const userId = async (email: string) => (await db("users").where({ email }).first("id")).id as number;
const today = async () => (await db.raw<{ rows: Array<{ d: string }> }>("SELECT to_char((now() AT TIME ZONE 'Asia/Amman')::date, 'YYYY-MM-DD') AS d")).rows[0]!.d;
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const openOf = (supervisorId: number) => db("properties").where({ assigned_supervisor_id: supervisorId }).whereIn("status", [...OPEN_LISTING_STATUSES]).orderBy("id").pluck("id") as Promise<number[]>;

let ids: { admin: number; amman: number; amman2: number; regions: number; owner1: number };
let ammanCity: number;
let abdoun: number;
let admin: string;

beforeAll(() => {
  db = createTestDb();
  app = buildApp();
});
afterAll(async () => {
  await db.destroy();
});

beforeEach(async () => {
  await seed(db, TEST_SEED);
  ammanCity = (await db("admin_areas").where({ country_code: "JO", level: "city", name_ar: "عمان" }).first("id")).id;
  abdoun = (await db("admin_areas").where({ country_code: "JO", name_ar: "عبدون" }).first("id")).id;
  // A second supervisor for Amman city: the backup. Like the seeded supervisors, it gets room for the
  // whole seed (more than the default cap of 30 open listings in Amman); the cap tests set their own.
  const hash = (await db("users").where({ email: "sup.amman@aqar.test" }).first("password_hash")).password_hash;
  const [sup2] = await db("users").insert({ email: "sup.amman2@aqar.test", name: "مشرف ثانٍ", role: "supervisor", password_hash: hash }).returning("id");
  await db("supervisor_profiles").insert({ user_id: sup2.id, work_phone_e164: "+962790000777", title_ar: "مشرف عمّان ٢", title_en: "Amman supervisor 2", max_open_listings: 300 });
  await db("supervisor_scopes").insert({ supervisor_id: sup2.id, admin_area_id: ammanCity });
  ids = {
    admin: await userId("admin@aqar.test"),
    amman: await userId("sup.amman@aqar.test"),
    amman2: sup2.id,
    regions: await userId("sup.regions@aqar.test"),
    owner1: await userId("owner1@aqar.test"),
  };
  admin = await login("admin@aqar.test");
});

const recordLeave = (cookie: string, path: string, body: object) => request(app).post(`/api/v1/backoffice${path}`).set("Cookie", cookie).send(body);

describe("leave (SPEC §4.2 B1)", () => {
  it("moves the open listings to the backup at once, hides the supervisor, and contact numbers follow", async () => {
    const before = await openOf(ids.amman);
    expect(before.length).toBeGreaterThan(5);
    const day = await today();
    const res = await recordLeave(admin, `/supervisors/${ids.amman}/leaves`, { startsOn: day, endsOn: addDays(day, 6), backupId: ids.amman2 });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.moved).toBe(before.length);
    expect(await openOf(ids.amman)).toEqual([]);
    expect(await openOf(ids.amman2)).toEqual(expect.arrayContaining(before));
    const audit = await db("audit_log").where({ action: "listing_reassigned", reason: "leave" }).count({ n: "*" }).first();
    expect(Number(audit!.n)).toBe(before.length);
    expect(await db("audit_log").where({ action: "supervisor_leave_recorded", entity_id: ids.amman }).count({ n: "*" }).first()).toEqual({ n: "1" });

    // Hidden: not offered to listers, skipped by automatic assignment, refused by canBeAssigned.
    const listing = { adminAreaId: abdoun, ownerId: ids.owner1 };
    expect((await listAssignable(db, listing)).map((s) => s.id)).toEqual([ids.amman2]);
    expect(await findAssignee(db, listing)).toBe(ids.amman2);
    expect(await canBeAssigned(db, ids.amman, listing)).toBe(false);
    expect((await supervisorStatus(db, ids.amman)).state).toBe("on_leave");

    // The public contact of a moved listing is the backup's work mobile.
    const moved = await db("properties").where({ id: before[0] }).first("id", "admin_area_id", "country_code", "assigned_supervisor_id");
    const contact = await resolveContactNumber(db, { id: moved.id, adminAreaId: moved.admin_area_id, countryCode: moved.country_code.trim(), assignedSupervisorId: moved.assigned_supervisor_id });
    expect(contact?.phone).toBe("+962790000777");

    // After the leave ends: new listings come back; moved ones stay with the backup.
    await db("supervisor_leaves").where({ supervisor_id: ids.amman }).update({ starts_on: addDays(day, -10), ends_on: addDays(day, -1) });
    expect(await canBeAssigned(db, ids.amman, listing)).toBe(true);
    expect((await listAssignable(db, listing)).map((s) => s.id).sort()).toEqual([ids.amman, ids.amman2].sort());
    expect(await openOf(ids.amman)).toEqual([]);
  });

  it("listings the backup can't take go to normal assignment", async () => {
    const before = await openOf(ids.amman);
    const backupOpen = (await openOf(ids.amman2)).length;
    // The backup has room for exactly 2 more.
    await db("supervisor_profiles").where({ user_id: ids.amman2 }).update({ max_open_listings: backupOpen + 2 });
    const day = await today();
    expect((await recordLeave(admin, `/supervisors/${ids.amman}/leaves`, { startsOn: day, endsOn: day, backupId: ids.amman2 })).status).toBe(201);
    expect(await openOf(ids.amman2)).toHaveLength(backupOpen + 2);
    // Nobody else covers Amman city: the rest wait in the super_admin's queue.
    const queued = await db("properties").whereIn("id", before).whereNull("assigned_supervisor_id").count({ n: "*" }).first();
    expect(Number(queued!.n)).toBe(before.length - 2);
  });

  it("checks the backup, the dates and overlaps; a supervisor records their own leave only", async () => {
    const day = await today();
    const path = `/supervisors/${ids.amman}/leaves`;
    // The regions supervisor does not cover Amman city.
    expect((await recordLeave(admin, path, { startsOn: day, endsOn: day, backupId: ids.regions })).body.error).toBe("backup_not_covering");
    expect((await recordLeave(admin, path, { startsOn: day, endsOn: day, backupId: ids.amman })).body.error).toBe("backup_invalid");
    expect((await recordLeave(admin, path, { startsOn: addDays(day, -1), endsOn: day, backupId: ids.amman2 })).body.error).toBe("invalid_dates");
    expect((await recordLeave(admin, path, { startsOn: addDays(day, 3), endsOn: addDays(day, 2), backupId: ids.amman2 })).status).toBe(400);
    expect((await recordLeave(admin, path, { startsOn: addDays(day, 3), endsOn: addDays(day, 5), backupId: ids.amman2 })).status).toBe(201);
    expect((await recordLeave(admin, path, { startsOn: addDays(day, 5), endsOn: addDays(day, 8), backupId: ids.amman2 })).body.error).toBe("leave_overlap");

    const sup = await login("sup.amman@aqar.test");
    expect((await recordLeave(sup, `/supervisors/${ids.amman}/leaves`, { startsOn: addDays(day, 10), endsOn: addDays(day, 11), backupId: ids.amman2 })).status).toBe(403);
    expect((await recordLeave(sup, "/me/leaves", { startsOn: addDays(day, 10), endsOn: addDays(day, 11), backupId: ids.amman2 })).status).toBe(201);
    const mine = await request(app).get("/api/v1/backoffice/me/availability").set("Cookie", sup);
    expect(mine.body.leaves).toHaveLength(2);
    expect(mine.body.backups.map((b: { id: number }) => b.id)).toEqual([ids.amman2]);
    // Another supervisor can't cancel it; the owner can.
    const leaveId = mine.body.leaves[0].id as number;
    expect((await request(app).post(`/api/v1/backoffice/leaves/${leaveId}/cancel`).set("Cookie", await login("sup.regions@aqar.test"))).status).toBe(403);
    expect((await request(app).post(`/api/v1/backoffice/leaves/${leaveId}/cancel`).set("Cookie", sup)).status).toBe(200);
  });

  it("a future leave is started by the job, once", async () => {
    const before = await openOf(ids.amman);
    const day = await today();
    expect((await recordLeave(admin, `/supervisors/${ids.amman}/leaves`, { startsOn: addDays(day, 1), endsOn: addDays(day, 3), backupId: ids.amman2 })).body.moved).toBe(0);
    expect(await runAvailabilityJob(db)).toMatchObject({ leavesStarted: 0 });
    expect(await openOf(ids.amman)).toEqual(before);
    // The day arrives.
    await db("supervisor_leaves").where({ supervisor_id: ids.amman }).update({ starts_on: day });
    expect(await runAvailabilityJob(db)).toMatchObject({ leavesStarted: 1, listingsMoved: before.length });
    expect(await runAvailabilityJob(db)).toMatchObject({ leavesStarted: 0, listingsMoved: 0 });
    expect(await openOf(ids.amman)).toEqual([]);
  });
});

describe("workload cap (SPEC §4.2 B2)", () => {
  it("at the cap a supervisor is skipped and hidden; the lister's choice is refused; the super_admin may still assign", async () => {
    const listing = { adminAreaId: abdoun, ownerId: ids.owner1 };
    const open = (await openOf(ids.amman)).length;
    const res = await request(app).put(`/api/v1/backoffice/supervisors/${ids.amman}/capacity`).set("Cookie", admin).send({ maxOpenListings: open });
    expect(res.status).toBe(200);
    expect(res.body.status).toMatchObject({ state: "at_capacity", openListings: open, maxOpenListings: open });
    expect(await db("audit_log").where({ action: "supervisor_capacity_changed", entity_id: ids.amman }).first("after")).toEqual({ after: { max_open_listings: open } });
    expect(await canBeAssigned(db, ids.amman, listing)).toBe(false);
    expect((await listAssignable(db, listing)).map((s) => s.id)).toEqual([ids.amman2]);
    expect(await findAssignee(db, listing)).toBe(ids.amman2);
    // A listing already assigned to them does not count against itself (a resubmit stays).
    const own = (await openOf(ids.amman))[0]!;
    expect(await canBeAssigned(db, ids.amman, { ...listing, id: own })).toBe(true);
    // No one available → the super_admin's queue.
    await db("supervisor_profiles").where({ user_id: ids.amman2 }).update({ is_active: false });
    expect(await findAssignee(db, listing)).toBeNull();
    // The super_admin's deliberate reassignment may go over the cap.
    const other = await db("properties").where({ status: "published", assigned_supervisor_id: null }).whereNotNull("admin_area_id").first("id");
    const queued = other ?? (await db("properties").where({ status: "published" }).whereNot({ assigned_supervisor_id: ids.amman }).where({ admin_area_id: abdoun }).first("id"));
    if (queued) {
      await db("properties").where({ id: queued.id }).update({ admin_area_id: abdoun, assigned_supervisor_id: null, assigned_at: null });
      await syncListings(db); // OR-0b: the services read the listing
      await expect(reassignListing(db, { id: ids.admin, role: "super_admin" }, queued.id, { supervisorId: ids.amman, reason: "Covering" })).resolves.toMatchObject({ assignedSupervisorId: ids.amman });
    }
    expect((await request(app).put(`/api/v1/backoffice/supervisors/${ids.amman}/capacity`).set("Cookie", admin).send({ maxOpenListings: 0 })).status).toBe(400);
    expect((await request(app).put(`/api/v1/backoffice/supervisors/${ids.amman}/capacity`).set("Cookie", await login("sup.amman@aqar.test")).send({ maxOpenListings: 999 })).status).toBe(403);
  });

  it("the lister's choice is refused for supervisors on leave, at the cap, or out of scope", async () => {
    const owner = await login("owner1@aqar.test");
    const draft = await db("properties")
      .insert({ owner_id: ids.owner1, country_code: "JO", property_type: "apartment", listing_type: "sale", status: "draft", admin_area_id: abdoun })
      .returning("id");
    const id = draft[0].id as number;
    await syncListings(db, [id]);
    const offered = async () => ((await request(app).get(`/api/v1/my/listings/${id}/supervisors`).set("Cookie", owner)).body.supervisors as Array<{ id: number }>).map((s) => s.id).sort();
    expect(await offered()).toEqual([ids.amman, ids.amman2].sort());
    await db("supervisor_profiles").where({ user_id: ids.amman }).update({ max_open_listings: 1 });
    expect(await offered()).toEqual([ids.amman2]);
    await db("supervisor_profiles").where({ user_id: ids.amman }).update({ max_open_listings: 1000 });
    const day = await today();
    await db("supervisor_leaves").insert({ supervisor_id: ids.amman2, starts_on: day, ends_on: day, backup_supervisor_id: ids.amman, listings_moved_at: db.fn.now() });
    expect(await offered()).toEqual([ids.amman]);
    expect(await canBeAssigned(db, ids.regions, { adminAreaId: abdoun, ownerId: ids.owner1 })).toBe(false);
  });
});

describe("overdue reviews (SPEC §4.2 B3)", () => {
  /** A pending Amman listing assigned to sup.amman whose review started `hours` ago. */
  async function waiting(hours: number): Promise<number> {
    const row = await db("properties").where({ status: "pending", assigned_supervisor_id: ids.amman }).orderBy("id").first("id");
    await db("properties").where({ id: row.id }).update({ review_started_at: db.raw(`now() - make_interval(hours => ?)`, [hours]), review_reminded_at: null, overdue_reassigned_at: null });
    // Keep the other seeded pending listings out of the way.
    await db("properties").where({ status: "pending" }).whereNot({ id: row.id }).update({ review_started_at: db.fn.now() });
    await syncListings(db); // OR-0b: the services read the listing
    return row.id as number;
  }
  const notes = (kind: string, id: number) => db("notifications").where({ kind, entity_id: id }).orderBy("user_id").pluck("user_id");

  it("reminds the assignee and the super_admin once after the deadline; the queue shows it overdue", async () => {
    const id = await waiting(47);
    expect((await runAvailabilityJob(db)).reminded).toBe(0);
    await waiting(49);
    expect((await runAvailabilityJob(db)).reminded).toBe(1);
    expect(await notes("review_overdue", id)).toEqual([ids.admin, ids.amman].sort((a, b) => a - b));
    expect((await runAvailabilityJob(db)).reminded).toBe(0);
    expect(await notes("review_overdue", id)).toHaveLength(2);
    const queue = await request(app).get("/api/v1/backoffice/listings?queue=all").set("Cookie", admin);
    expect(queue.body.items.find((i: { id: number }) => i.id === id).overdue).toBe(true);
    expect((await supervisorStatus(db, ids.amman)).overdue).toBe(1);
  });

  it("reassigns once after twice the deadline, to another available supervisor in scope; audited", async () => {
    const id = await waiting(97);
    const r = await runAvailabilityJob(db);
    expect(r).toMatchObject({ reminded: 1, reassigned: 1 });
    expect((await db("properties").where({ id }).first("assigned_supervisor_id")).assigned_supervisor_id).toBe(ids.amman2);
    expect(await db("audit_log").where({ action: "listing_reassigned", entity_id: id, reason: "overdue" }).first("before", "after", "actor_user_id")).toEqual({
      before: { assigned_supervisor_id: ids.amman },
      after: { assigned_supervisor_id: ids.amman2 },
      actor_user_id: null,
    });
    expect(await notes("review_reassigned", id)).toEqual([ids.amman2]);
    // Exactly once, even though it is still overdue for its new supervisor.
    expect((await runAvailabilityJob(db)).reassigned).toBe(0);
    expect(await db("audit_log").where({ action: "listing_reassigned", entity_id: id, reason: "overdue" }).count({ n: "*" }).first()).toEqual({ n: "1" });
  });

  it("with no one else available, an overdue listing goes to the super_admin's queue", async () => {
    await db("supervisor_profiles").where({ user_id: ids.amman2 }).update({ is_active: false });
    const id = await waiting(100);
    expect((await runAvailabilityJob(db)).reassigned).toBe(1);
    expect((await db("properties").where({ id }).first("assigned_supervisor_id")).assigned_supervisor_id).toBeNull();
  });

  it("two instances at once do the work once", async () => {
    const id = await waiting(97);
    const [a, b] = await Promise.all([runAvailabilityJob(db), runAvailabilityJob(db)]);
    expect(a.reminded + b.reminded).toBe(1);
    expect(a.reassigned + b.reassigned).toBe(1);
    expect(await notes("review_overdue", id)).toHaveLength(2);
    expect(await db("audit_log").where({ action: "listing_reassigned", entity_id: id, reason: "overdue" }).count({ n: "*" }).first()).toEqual({ n: "1" });
  });
});

describe("back office shows availability (SPEC §4.2 B4)", () => {
  it("lists each supervisor's state with open and overdue counts", async () => {
    const day = await today();
    await recordLeave(admin, `/supervisors/${ids.amman}/leaves`, { startsOn: day, endsOn: addDays(day, 2), backupId: ids.amman2 });
    const list = await request(app).get("/api/v1/backoffice/supervisors").set("Cookie", admin);
    const byId = new Map((list.body.supervisors as Array<{ id: number; availability: { state: string; leaveUntil: string | null } }>).map((s) => [s.id, s.availability]));
    expect(byId.get(ids.amman)).toMatchObject({ state: "on_leave", leaveUntil: addDays(day, 2) });
    expect(byId.get(ids.amman2)).toMatchObject({ state: "available" });
    expect((await request(app).get(`/api/v1/backoffice/supervisors/${ids.amman}/availability`).set("Cookie", admin)).body.status).toMatchObject({ state: "on_leave" });
  });
});
