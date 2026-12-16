import type { Knex } from "knex";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { FEATURE_FLAG_KEYS } from "../../app/kernel/shared/featureFlags";
import { seed, TEST_SEED } from "../db/seeds/01_dev_data";
import { createTestDb } from "../db/test/testDb";
import { clientFeatureFlags, isFeatureEnabled, listFeatureFlags, loadFeatureFlags, setFeatureFlag, setFeatureFlagRowsForTests, setKillSwitch, startFeatureFlagRefresh, type FeatureFlagError } from "./services/featureFlagService";

/**
 * Feature flags, the server side (SPEC §32, milestone 7f-flags): only the super_admin changes a flag, with a reason;
 * every change is audited with before/after; the process that made it sees it at once and the others on the next
 * refresh; the kill switch; and the platform's reads with every flag off.
 */

let db: Knex;
let superAdmin: { id: number; role: "super_admin" };
let supervisor: { id: number; role: "supervisor" };
let owner: { id: number; role: "owner" };

const userId = async (email: string) => (await db("users").where({ email }).first("id")).id as number;
const expectCode = (p: Promise<unknown>, code: FeatureFlagError["code"]) => expect(p).rejects.toMatchObject({ code });

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  superAdmin = { id: await userId("admin@aqar.test"), role: "super_admin" };
  supervisor = { id: await userId("sup.amman@aqar.test"), role: "supervisor" };
  owner = { id: await userId("owner1@aqar.test"), role: "owner" };
});
afterEach(async () => {
  await db("feature_flags").delete();
  setFeatureFlagRowsForTests();
});
afterAll(async () => {
  await db.destroy();
});

describe("changing a flag (SPEC §32.2)", () => {
  it("only the super_admin, with a reason; an unknown key or user and a no-op are refused", async () => {
    await expectCode(setFeatureFlag(db, supervisor, { key: "alerts", level: "global", levelValue: null, value: "on" }, "why"), "forbidden");
    await expectCode(setFeatureFlag(db, superAdmin, { key: "alerts", level: "global", levelValue: null, value: "on" }, "   "), "reason_required");
    // @ts-expect-error an unknown key is a type error too
    await expectCode(setFeatureFlag(db, superAdmin, { key: "nope", level: "global", levelValue: null, value: "on" }, "why"), "unknown_flag");
    await expectCode(setFeatureFlag(db, superAdmin, { key: "alerts", level: "user", levelValue: "999999", value: "on" }, "why"), "not_found");
    await expectCode(setFeatureFlag(db, superAdmin, { key: "alerts", level: "global", levelValue: null, value: "clear" }, "why"), "no_change");
    await expectCode(listFeatureFlags(db, supervisor), "forbidden");
    expect(await db("feature_flags").count({ n: "*" }).first()).toMatchObject({ n: "0" });
  });

  it("is audited with before/after and applies at once in this process", async () => {
    expect(isFeatureEnabled("bulk_approve")).toBe(true);
    await setFeatureFlag(db, superAdmin, { key: "bulk_approve", level: "global", levelValue: null, value: "off" }, "Pause bulk approvals", { ipHash: "h" });
    expect(isFeatureEnabled("bulk_approve")).toBe(false);
    const audit = await db("audit_log").where({ action: "feature_flag_changed" }).orderBy("id", "desc").first();
    const row = await db("feature_flags").where({ key: "bulk_approve" }).first();
    expect(row).toMatchObject({ level: "global", level_value: null, enabled: false, kill_switch: false, reason: "Pause bulk approvals", updated_by: superAdmin.id });
    expect(audit).toMatchObject({ actor_user_id: superAdmin.id, entity_type: "feature_flag", entity_id: String(row.id), reason: "Pause bulk approvals", ip_hash: "h" });
    expect(audit.before).toEqual({ key: "bulk_approve", level: "global", level_value: null, enabled: null, kill_switch: false });
    expect(audit.after).toEqual({ key: "bulk_approve", level: "global", level_value: null, enabled: false, kill_switch: false });

    // Clearing removes the row (audited too) and the code default applies again.
    await setFeatureFlag(db, superAdmin, { key: "bulk_approve", level: "global", levelValue: null, value: "clear" }, "Back to the default");
    expect(await db("feature_flags").where({ key: "bulk_approve" }).first()).toBeUndefined();
    expect(isFeatureEnabled("bulk_approve")).toBe(true);
    const cleared = await db("audit_log").where({ action: "feature_flag_changed" }).orderBy("id", "desc").first();
    expect(cleared.after).toMatchObject({ enabled: null, kill_switch: false });
  });

  it("each level targets its context; the screen shows the values and what they resolve to", async () => {
    await setFeatureFlag(db, superAdmin, { key: "listing_intake", level: "environment", levelValue: "development", value: "off" }, "Not in dev");
    await setFeatureFlag(db, superAdmin, { key: "listing_intake", level: "user_group", levelValue: "role:supervisor", value: "on" }, "Supervisors try it");
    await setFeatureFlag(db, superAdmin, { key: "listing_intake", level: "user", levelValue: String(owner.id), value: "on" }, "One owner tries it");
    await setFeatureFlag(db, superAdmin, { key: "listing_intake", level: "country", levelValue: "JO", value: "off" }, "Not in Jordan yet");
    expect(isFeatureEnabled("listing_intake")).toBe(false);
    expect(isFeatureEnabled("listing_intake", { user: supervisor })).toBe(true);
    expect(isFeatureEnabled("listing_intake", { user: owner, country: "JO" })).toBe(true);
    expect(isFeatureEnabled("listing_intake", { user: { id: 123456, role: "owner" }, country: "JO" })).toBe(false);
    const view = (await listFeatureFlags(db, superAdmin)).find((f) => f.key === "listing_intake")!;
    expect(view.values.map((v) => v.level)).toEqual(["user", "user_group", "country", "environment"]);
    expect(view.effective.development).toEqual({ enabled: false, source: "environment" });
    expect(view.effective.production).toEqual({ enabled: false, source: "default" });
    expect(view.definition.built).toBe(true);
    // A flag whose milestone is not built stays off whatever is set, and the screen says why.
    await setFeatureFlag(db, superAdmin, { key: "alerts", level: "global", levelValue: null, value: "on" }, "Ahead of milestone 8");
    expect(isFeatureEnabled("alerts", { user: owner })).toBe(false);
    expect((await listFeatureFlags(db, superAdmin)).find((f) => f.key === "alerts")!.effective.development).toEqual({ enabled: false, source: "not_built" });
  });

  it("the kill switch overrides every level; turning it off keeps the value the admin set", async () => {
    await setFeatureFlag(db, superAdmin, { key: "listing_reports", level: "global", levelValue: null, value: "on" }, "On everywhere");
    await setFeatureFlag(db, superAdmin, { key: "listing_reports", level: "user", levelValue: String(owner.id), value: "on" }, "This user");
    await expectCode(setKillSwitch(db, supervisor, "listing_reports", true, "why"), "forbidden");
    await setKillSwitch(db, superAdmin, "listing_reports", true, "Spam reports");
    expect(isFeatureEnabled("listing_reports", { user: owner })).toBe(false);
    await expectCode(setKillSwitch(db, superAdmin, "listing_reports", true, "again"), "no_change");
    await setKillSwitch(db, superAdmin, "listing_reports", false, "Fixed");
    expect(await db("feature_flags").where({ key: "listing_reports", level: "global" }).first()).toMatchObject({ enabled: true, kill_switch: false });
    expect(isFeatureEnabled("listing_reports")).toBe(true);

    // A kill switch alone (no value): turning it off removes the row.
    await setKillSwitch(db, superAdmin, "alerts", true, "Stop");
    expect(await db("feature_flags").where({ key: "alerts" }).first()).toMatchObject({ enabled: null, kill_switch: true });
    await setKillSwitch(db, superAdmin, "alerts", false, "Go");
    expect(await db("feature_flags").where({ key: "alerts" }).first()).toBeUndefined();
  });

  it("the database refuses rows the service would never write", async () => {
    const base = { key: "alerts", reason: "x", updated_by: superAdmin.id };
    await expect(db("feature_flags").insert({ ...base, level: "global", level_value: "JO", enabled: true })).rejects.toThrow();
    await expect(db("feature_flags").insert({ ...base, level: "country", level_value: "JO", enabled: true, kill_switch: true })).rejects.toThrow();
    await expect(db("feature_flags").insert({ ...base, level: "user", level_value: "abc", enabled: true })).rejects.toThrow();
    await expect(db("feature_flags").insert({ ...base, level: "global", level_value: null, enabled: null })).rejects.toThrow();
    await db("feature_flags").insert({ ...base, level: "global", level_value: null, enabled: true });
    await expect(db("feature_flags").insert({ ...base, level: "global", level_value: null, enabled: false })).rejects.toThrow();
  });
});

describe("reading from memory (SPEC §32.2)", () => {
  it("another process's change arrives with the next refresh", async () => {
    await loadFeatureFlags(db);
    expect(isFeatureEnabled("listing_intake")).toBe(true);
    // Written by "another process" (straight into the table): not seen until the refresh.
    await db("feature_flags").insert({ key: "listing_intake", level: "global", level_value: null, enabled: false, reason: "elsewhere", updated_by: superAdmin.id });
    expect(isFeatureEnabled("listing_intake")).toBe(true);
    const stop = startFeatureFlagRefresh(db, { intervalMs: 20 });
    try {
      await expect.poll(() => isFeatureEnabled("listing_intake"), { timeout: 2000, interval: 20 }).toBe(false);
    } finally {
      stop();
    }
  });

  it("rows of keys no longer in the registry are ignored", async () => {
    await db("feature_flags").insert({ key: "retired_flag", level: "global", level_value: null, enabled: true, reason: "old", updated_by: superAdmin.id });
    await loadFeatureFlags(db);
    expect((await listFeatureFlags(db, superAdmin)).some((f) => (f.key as string) === "retired_flag")).toBe(false);
  });
});

describe("with every flag off (SPEC §32.3)", () => {
  it("every reader answers off and nothing throws", async () => {
    for (const key of FEATURE_FLAG_KEYS) await setKillSwitch(db, superAdmin, key, true, "All off");
    for (const key of FEATURE_FLAG_KEYS) {
      expect(isFeatureEnabled(key), key).toBe(false);
      expect(isFeatureEnabled(key, { user: owner, country: "JO" }), key).toBe(false);
    }
    expect(Object.values(clientFeatureFlags({ user: owner })).every((v) => v === false)).toBe(true);
  });
});
