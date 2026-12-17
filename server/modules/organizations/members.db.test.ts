import { randomBytes } from "node:crypto";
import express from "express";
import type { Knex } from "knex";
import { RateLimiterMemory } from "rate-limiter-flexible";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEV_PASSWORD, seed, TEST_SEED } from "../../db/seeds/01_dev_data";
import { createTestDb } from "../../db/test/testDb";
import { env, requireSecrets } from "../../kernel/env";
import { createAuthCookies } from "../../kernel/services/authCookies";
import { createAuthService } from "../../kernel/services/authService";
import { EncryptedDiskStorage } from "../../kernel/services/privateStorage";
import { createLimiters } from "../../kernel/services/rateLimitService";
import { LocalDiskStorage } from "../../kernel/services/storageService";
import { createApiRouter } from "../../app/api";
import { createDraft, getDraft, listDrafts, SubmissionError } from "../listings/services/submissionService";
import { listingsTable } from "../../db/test/listingSplit";

/**
 * Milestone 7h: organizations with a flat membership (SPEC §3.1). Staff (the super_admin, or a supervisor whose scope
 * holds the organization's office area) add and remove members; out of scope is 404, a lister is refused. One active
 * membership per user; staff and suspended accounts can't join; a broker's organization has one member. Removing
 * needs a reason and moves the member's listings to the member the remover picks (the organization never changes);
 * the last member's listings wait for the next member added. Every member manages the organization's listings; a
 * removed member loses access at once. Audited in `audit_log` and `status_history`. The member's own page shows
 * names and dates only.
 */

let db: Knex;
let app: express.Express;

function buildApp() {
  const limiters = createLimiters();
  for (const k of ["api", "uploads", "authIp", "loginEmail"] as const) limiters[k] = new RateLimiterMemory({ keyPrefix: `${k}_members`, points: 1_000_000, duration: 60 });
  const auth = createAuthService({ db, secrets: { jwtSecret: randomBytes(32), refreshTokenSecret: randomBytes(32) }, limiters, phoneSecrets: () => requireSecrets() });
  const storage = new LocalDiskStorage("./uploads");
  const agents = { db, files: new EncryptedDiskStorage(env.PRIVATE_UPLOAD_DIR, () => requireSecrets().encryptionKey), publicStorage: storage, phoneSecrets: () => requireSecrets() };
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
      submission: { db, storage, phoneSecrets: () => requireSecrets(), submissionsPerDay: 100 },
      backoffice: { db, ipHashSecret: randomBytes(32), phoneSecrets: () => requireSecrets(), agents },
      agents,
    }),
  );
  return a;
}

const cookieOf = (res: request.Response) => ((res.headers["set-cookie"] as unknown as string[]) ?? []).map((c) => c.split(";")[0]).join("; ");
async function login(email: string): Promise<string> {
  const res = await request(app).post("/api/v1/auth/login").send({ email, password: DEV_PASSWORD });
  expect(res.status, `login ${email}`).toBe(200);
  return cookieOf(res);
}
const userId = async (email: string) => (await db("users").where({ email }).first("id")).id as number;
const orgOf = async (id: number) => ((await db("organization_members").where({ user_id: id }).whereNull("removed_at").first("organization_id"))?.organization_id as number | undefined) ?? null;
const role = async (id: number) => (await db("users").where({ id }).first("role")).role as string;

const ids: Record<string, number> = {};
let dar: number;
let nukhba: number;
let admin: string;
let amman: string;
let regions: string;

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  app = buildApp();
  for (const [k, email] of Object.entries({
    admin: "admin@aqar.test",
    amman: "sup.amman@aqar.test",
    regions: "sup.regions@aqar.test",
    agent1: "agent1@aqar.test",
    agent2: "agent2@aqar.test",
    grace: "agent.grace@aqar.test",
    owner1: "owner1@aqar.test",
    owner2: "owner2@aqar.test",
  })) ids[k] = await userId(email);
  dar = (await orgOf(ids.agent1!))!;
  nukhba = (await orgOf(ids.grace!))!;
  [admin, amman, regions] = [await login("admin@aqar.test"), await login("sup.amman@aqar.test"), await login("sup.regions@aqar.test")];
});

afterAll(async () => {
  await db.destroy();
});

const add = (cookie: string, org: number, user: number) => request(app).post(`/api/v1/backoffice/organizations/${org}/members`).set("Cookie", cookie).send({ userId: user });
const remove = (cookie: string, org: number, body: Record<string, unknown>) => request(app).post(`/api/v1/backoffice/organizations/${org}/members/remove`).set("Cookie", cookie).send(body);

describe("the Organization members screen (SPEC §3.1, §9)", () => {
  it("staff only, by the organization's office area: out of scope is 404, a lister is refused", async () => {
    const list = await request(app).get("/api/v1/backoffice/organizations").set("Cookie", amman);
    expect(list.status).toBe(200);
    expect(list.headers["cache-control"]).toBe("private, no-store");
    expect(list.body.items.map((o: { id: number }) => o.id)).toEqual([dar]);
    expect((await request(app).get("/api/v1/backoffice/organizations").set("Cookie", admin)).body.items.map((o: { id: number }) => o.id).sort()).toEqual([dar, nukhba].sort());
    expect((await request(app).get(`/api/v1/backoffice/organizations/${dar}`).set("Cookie", regions)).status).toBe(404);
    expect((await add(regions, dar, ids.owner1!)).status).toBe(404);
    const detail = await request(app).get(`/api/v1/backoffice/organizations/${dar}`).set("Cookie", amman);
    expect(detail.body.organization).toMatchObject({ id: dar, kind: "company", seatLimit: null, formerMembers: [] });
    expect(detail.body.organization.members.map((m: { userId: number }) => m.userId)).toEqual([ids.agent1, ids.agent2]);
    expect((await request(app).get("/api/v1/backoffice/organizations").set("Cookie", await login("agent1@aqar.test"))).status).toBe(403);
    expect((await request(app).get(`/api/v1/backoffice/organizations/${dar}/candidates?q=owner1`).set("Cookie", amman)).body.candidates).toEqual([
      { id: ids.owner1, name: expect.any(String), email: "owner1@aqar.test", role: "owner", state: "eligible" },
    ]);
  });

  it("adds an existing owner: they become an agent (signed out once), audited and notified", async () => {
    await db("refresh_tokens").where({ user_id: ids.owner1 }).delete();
    const cookie = await login("owner1@aqar.test");
    const res = await add(amman, dar, ids.owner1!);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await role(ids.owner1!)).toBe("agent");
    expect(await orgOf(ids.owner1!)).toBe(dar);
    // The role change ends the account's sessions (SPEC §13).
    expect((await request(app).post("/api/v1/auth/refresh").set("Cookie", cookie)).status).toBe(401);
    expect(await db("audit_log").where({ entity_type: "organization", entity_id: dar, action: "org_member_added" }).orderBy("id", "desc").first("actor_user_id", "after")).toMatchObject({
      actor_user_id: ids.amman,
      after: { user_id: ids.owner1, role_before: "owner" },
    });
    expect(await db("status_history").where({ entity_type: "organization_member", entity_id: res.body.membershipId }).first("from_status", "to_status", "actor_user_id")).toEqual({ from_status: null, to_status: "active", actor_user_id: ids.amman });
    expect(await db("notifications").where({ user_id: ids.owner1, kind: "org_member_added" }).first("entity_type", "entity_id")).toEqual({ entity_type: "organization", entity_id: String(dar) });
  });

  it("refuses: one active membership, staff and suspended accounts, a broker's second member, a member twice", async () => {
    expect((await add(admin, dar, ids.grace!)).body).toEqual({ error: "member_elsewhere" });
    expect((await add(admin, dar, ids.agent1!)).body).toEqual({ error: "already_member" });
    expect((await add(admin, dar, ids.amman!)).body).toEqual({ error: "user_not_eligible" });
    await db("users").where({ id: ids.owner2 }).update({ status: "suspended" });
    expect((await add(admin, dar, ids.owner2!)).body).toEqual({ error: "user_not_eligible" });
    await db("users").where({ id: ids.owner2 }).update({ status: "active" });
    await db("organizations").where({ id: nukhba }).update({ kind: "broker" });
    const broker = await add(admin, nukhba, ids.owner2!);
    expect(broker.status).toBe(409);
    expect(broker.body).toEqual({ error: "broker_single_member" });
    await db("organizations").where({ id: nukhba }).update({ kind: "company" });
    expect((await add(admin, dar, 999_999)).body).toEqual({ error: "user_not_found" });
  });

  it("every member manages the organization's listings, equally", async () => {
    const deps = { db, storage: new LocalDiskStorage("./uploads"), phoneSecrets: () => requireSecrets() };
    const draft = await createDraft(deps, { id: ids.agent1!, role: "agent" }, "JO", { propertyType: "apartment", listingType: "sale", rentPeriod: null });
    expect(await listingsTable(db).where({ id: draft }).first("owner_id", "organization_id")).toEqual({ owner_id: ids.agent1, organization_id: dar });
    // Another member opens and lists it; someone outside the organization can't.
    expect((await getDraft(db, { id: ids.owner1!, role: "agent" }, draft)).id).toBe(draft);
    expect((await listDrafts(db, { id: ids.agent2!, role: "agent" })).map((d) => d.id)).toContain(draft);
    await expect(getDraft(db, { id: ids.grace!, role: "agent" }, draft)).rejects.toBeInstanceOf(SubmissionError);
    ids.draft = draft;
  });

  it("removing needs a reason and a new holder for the listings; the removed member loses access at once", async () => {
    expect((await remove(amman, dar, { userId: ids.agent1, reassignTo: ids.agent2 })).body).toMatchObject({ error: "invalid_input", fields: { reason: "reason_required" } });
    expect((await remove(amman, dar, { userId: ids.agent1, reason: "غادر المكتب" })).body).toEqual({ error: "reassign_required" });
    expect((await remove(amman, dar, { userId: ids.agent1, reason: "غادر المكتب", reassignTo: ids.grace })).body).toEqual({ error: "reassign_invalid" });
    expect((await remove(amman, dar, { userId: ids.owner2, reason: "x", reassignTo: ids.agent2 })).body).toEqual({ error: "not_member" });
    const held = (await listingsTable(db).where({ owner_id: ids.agent1 }).pluck("id")) as number[];
    expect(held.length).toBeGreaterThan(1);
    expect(await listingsTable(db).whereIn("id", held).distinct("organization_id").pluck("organization_id")).toEqual([dar]);

    const res = await remove(amman, dar, { userId: ids.agent1, reason: "غادر المكتب", reassignTo: ids.agent2 });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(await listingsTable(db).whereIn("id", held).distinct("owner_id", "organization_id")).toEqual([{ owner_id: ids.agent2, organization_id: dar }]);
    expect(await role(ids.agent1!)).toBe("owner");
    expect(await orgOf(ids.agent1!)).toBeNull();
    await expect(getDraft(db, { id: ids.agent1!, role: "owner" }, ids.draft!)).rejects.toBeInstanceOf(SubmissionError);
    expect(await db("organization_members").where({ user_id: ids.agent1 }).first("removed_by", "removal_reason")).toEqual({ removed_by: ids.amman, removal_reason: "غادر المكتب" });
    const audits = await db("audit_log").where({ entity_type: "organization", entity_id: dar }).whereIn("action", ["org_member_removed", "org_listings_reassigned"]).orderBy("id").select("action", "reason", "after");
    expect(audits.map((a) => a.action)).toEqual(["org_member_removed", "org_listings_reassigned"]);
    expect(audits[0]).toMatchObject({ reason: "غادر المكتب", after: { reassign_to: ids.agent2 } });
    expect(audits[1].after).toMatchObject({ to_user_id: ids.agent2, cause: "member_removed" });
    expect(audits[1].after.listing_ids.sort()).toEqual([...held].sort());
    const membership = (await db("organization_members").where({ user_id: ids.agent1 }).first("id")).id;
    // (The seeded membership has no "active" row: the seed inserts it directly.)
    expect(await db("status_history").where({ entity_type: "organization_member", entity_id: membership }).orderBy("id").select("from_status", "to_status", "reason")).toEqual([
      { from_status: "active", to_status: "removed", reason: "غادر المكتب" },
    ]);
    // They may be added again later (a new membership row).
    expect((await add(admin, nukhba, ids.agent1!)).status).toBe(201);
  });

  it("the last member leaves: the organization keeps its listings and licence, and the next member added takes them over", async () => {
    expect((await remove(admin, dar, { userId: ids.agent2, reason: "انتقل", reassignTo: ids.owner1 })).status).toBe(200);
    expect((await remove(admin, dar, { userId: ids.owner1, reason: "أغلق", reassignTo: ids.owner1 })).body).toEqual({ error: "reassign_invalid" });
    expect((await remove(admin, dar, { userId: ids.owner1, reason: "أغلق" })).status).toBe(200);
    expect(await db("organization_members").where({ organization_id: dar }).whereNull("removed_at").count({ n: "*" }).first()).toEqual({ n: "0" });
    const listings = (await listingsTable(db).where({ organization_id: dar }).pluck("id")) as number[];
    expect(await listingsTable(db).whereIn("id", listings).distinct("owner_id").pluck("owner_id")).toEqual([ids.owner1]);
    const detail = await request(app).get(`/api/v1/backoffice/organizations/${dar}`).set("Cookie", amman);
    expect(detail.body.organization.members).toEqual([]);
    expect(detail.body.organization.formerMembers.length).toBe(3);

    expect((await add(amman, dar, ids.owner2!)).status).toBe(201);
    expect(await listingsTable(db).whereIn("id", listings).distinct("owner_id").pluck("owner_id")).toEqual([ids.owner2]);
    // owner2's own listings from before they joined stay private owner listings.
    expect(await listingsTable(db).where({ owner_id: ids.owner2 }).whereNull("organization_id").count({ n: "*" }).first()).not.toEqual({ n: "0" });
  });

  it("the member's own organization: names and joining dates only, read-only", async () => {
    const res = await request(app).get("/api/v1/my/organization").set("Cookie", await login("owner2@aqar.test"));
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body.organization).toMatchObject({ id: dar, members: [{ name: expect.any(String), joinedAt: expect.any(String), isMe: true }] });
    expect(Object.keys(res.body.organization.members[0]).sort()).toEqual(["isMe", "joinedAt", "name"]);
    expect(JSON.stringify(res.body)).not.toMatch(/@aqar\.test|phone/);
    expect((await request(app).get("/api/v1/my/organization").set("Cookie", await login("owner3@aqar.test"))).body).toEqual({ organization: null });
    // Members can't add anyone.
    expect((await add(await login("owner2@aqar.test"), dar, ids.owner1!)).status).toBe(403);
  });
});
