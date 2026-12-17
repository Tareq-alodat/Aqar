import { randomUUID } from "node:crypto";
import type { Knex } from "knex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seed, TEST_SEED } from "../../db/seeds/01_dev_data";
import { createTestDb } from "../../db/test/testDb";
import { getUserDetail, searchUsers, setUserStatus } from "./services/userAdminService";
import { listingsTable } from "../../db/test/listingSplit";

/**
 * Milestone 7g: the users screen (SPEC §9). Find users; suspend / reactivate with a required reason (status history
 * and audit); never yourself or a super_admin; a supervisor with an active profile is deactivated on the supervisors
 * screen first; suspending revokes the account's sessions.
 */

let db: Knex;
let superAdmin: { id: number; role: "super_admin" };
const userId = async (email: string) => (await db("users").where({ email }).first("id")).id as number;

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  superAdmin = { id: await userId("admin@aqar.test"), role: "super_admin" };
});
afterAll(async () => {
  await db.destroy();
});

describe("users screen (SPEC §9)", () => {
  it("finds users by part of a name or email, by id, role and status; super_admin only", async () => {
    const owner = await userId("owner1@aqar.test");
    expect((await searchUsers(db, superAdmin, { q: "OWNER1@" })).users.map((u) => u.id)).toEqual([owner]);
    expect((await searchUsers(db, superAdmin, { q: String(owner) })).users.some((u) => u.id === owner)).toBe(true);
    expect((await searchUsers(db, superAdmin, { role: "supervisor" })).users.every((u) => u.role === "supervisor")).toBe(true);
    // LIKE wildcards are literal.
    expect((await searchUsers(db, superAdmin, { q: "%" })).users).toEqual([]);
    const sup = { id: await userId("sup.amman@aqar.test"), role: "supervisor" as const };
    await expect(searchUsers(db, sup, {})).rejects.toMatchObject({ code: "forbidden" });
    await expect(setUserStatus(db, sup, owner, "suspended", "x")).rejects.toMatchObject({ code: "forbidden" });
  });

  it("suspends with a reason: status history, audit, sessions revoked; reactivates the same way", async () => {
    const owner = await userId("owner2@aqar.test");
    await db("refresh_tokens").insert({ user_id: owner, token_hash: "t".repeat(64), family_id: randomUUID(), family_started_at: new Date(), expires_at: new Date(Date.now() + 86_400_000) });
    expect(await db("refresh_tokens").where({ user_id: owner }).whereNull("revoked_at").first()).toBeDefined();
    await expect(setUserStatus(db, superAdmin, owner, "suspended", "  ")).rejects.toMatchObject({ code: "reason_required" });
    const out = await setUserStatus(db, superAdmin, owner, "suspended", "Repeated fake listings");
    expect(out.status).toBe("suspended");
    const sh = await db("status_history").where({ entity_type: "user", entity_id: owner }).orderBy("id", "desc").first();
    expect(sh).toMatchObject({ from_status: "active", to_status: "suspended", actor_user_id: superAdmin.id, reason: "Repeated fake listings" });
    expect(await db("audit_log").where({ action: "user_suspended", entity_id: owner }).first()).toMatchObject({ actor_user_id: superAdmin.id, reason: "Repeated fake listings" });
    expect(await db("refresh_tokens").where({ user_id: owner }).whereNull("revoked_at").first()).toBeUndefined();
    // Listings stay as they are.
    expect(await listingsTable(db).where({ owner_id: owner }).whereNot("status", "archived").first()).toBeDefined();
    await expect(setUserStatus(db, superAdmin, owner, "suspended", "again")).rejects.toMatchObject({ code: "no_change" });

    await setUserStatus(db, superAdmin, owner, "active", "Appeal accepted");
    const detail = await getUserDetail(db, superAdmin, owner);
    expect(detail.status).toBe("active");
    expect(detail.history.map((h) => h.to)).toEqual(["active", "suspended"]);
    expect(detail.history[0]).toMatchObject({ reason: "Appeal accepted", actorName: expect.any(String) });
  });

  it("never yourself, never a super_admin, and an active supervisor only after deactivation", async () => {
    await expect(setUserStatus(db, superAdmin, superAdmin.id, "suspended", "x")).rejects.toMatchObject({ code: "cannot_suspend_self" });
    const [other] = await db("users").insert({ email: "admin2@aqar.test", name: "Second Admin", role: "super_admin", password_hash: "x" }).returning("id");
    await expect(setUserStatus(db, superAdmin, other.id, "suspended", "x")).rejects.toMatchObject({ code: "cannot_suspend_super_admin" });
    const sup = await userId("sup.regions@aqar.test");
    expect((await getUserDetail(db, superAdmin, sup)).activeSupervisor).toBe(true);
    await expect(setUserStatus(db, superAdmin, sup, "suspended", "x")).rejects.toMatchObject({ code: "supervisor_active" });
    await expect(getUserDetail(db, superAdmin, 999_999)).rejects.toMatchObject({ code: "not_found" });
  });
});
