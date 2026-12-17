import { randomBytes } from "node:crypto";
import type { Knex } from "knex";
import { RateLimiterMemory } from "rate-limiter-flexible";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FEATURE_FLAG_KEYS } from "../../app/kernel/shared/featureFlags";
import { DEV_PASSWORD, seed, TEST_SEED } from "../db/seeds/01_dev_data";
import { createTestDb } from "../db/test/testDb";
import { requireSecrets } from "../kernel/env";
import { createLimiters } from "../kernel/services/rateLimitService";
import { loadFeatureFlags, setFeatureFlagRowsForTests, setKillSwitch } from "../kernel/services/featureFlagService";
import { createServer, type AqarServer } from "./createServer";
import { listingsTable } from "../db/test/listingSplit";

/**
 * The platform with **every feature flag off** (SPEC §32.3, milestone 7f-flags), through the real dev server: the
 * public pages and the back office still work, a switched-off feature leaves no dead button, and its endpoints
 * answer as if they did not exist. Then the super_admin's flags screen: super_admin only, a reason required.
 */

const BASE = "http://localhost:3995";
let db: Knex;
let server: AqarServer;
let listing: { id: number; slug: string };

const cookieOf = (res: request.Response) => ((res.headers["set-cookie"] as unknown as string[]) ?? []).map((c) => c.split(";")[0]).join("; ");
async function login(email: string): Promise<string> {
  const res = await request(server.app).post("/api/v1/auth/login").set("Origin", BASE).send({ email, password: DEV_PASSWORD });
  expect(res.status, `login ${email}`).toBe(200);
  return cookieOf(res);
}
const get = (path: string, cookie?: string) => (cookie ? request(server.app).get(path).set("Cookie", cookie) : request(server.app).get(path));
const api = (path: string, cookie: string, body: object) => request(server.app).post(path).set("Origin", BASE).set("Cookie", cookie).send(body);
const page = (path: string, cookie: string, form: Record<string, string>) => request(server.app).post(path).set("Host", new URL(BASE).host).set("Origin", BASE).set("Cookie", cookie).type("form").send(form);

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  const admin = (await db("users").where({ email: "admin@aqar.test" }).first("id")).id as number;
  for (const key of FEATURE_FLAG_KEYS) await setKillSwitch(db, { id: admin, role: "super_admin" }, key, true, "Every flag off");
  listing = await listingsTable(db).where({ status: "published" }).orderBy("id").first("id", "slug");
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
      authIp: new RateLimiterMemory({ keyPrefix: "auth_ip_flags", points: 1000, duration: 60 }),
      loginEmail: new RateLimiterMemory({ keyPrefix: "login_email_flags", points: 1000, duration: 60 }),
    },
  });
});

afterAll(async () => {
  await server?.close();
  await db("feature_flags").delete();
  setFeatureFlagRowsForTests();
  await db?.destroy();
});

describe("every flag off (SPEC §32.3)", () => {
  it("public pages work and show no switched-off feature", async () => {
    expect((await get("/ar/jo/map")).status).toBe(200);
    expect((await get("/api/v1/health")).status).toBe(200);
    const res = await get(`/en/property/${listing.id}-${listing.slug}`);
    expect(res.status).toBe(200);
    expect(res.text).not.toContain("Report a problem");
    // "Report a problem" is absent: its endpoint answers 404.
    expect((await request(server.app).post(`/api/v1/listings/${listing.id}/reports`).set("Origin", BASE).send({ reason: "wrong_price" })).status).toBe(404);
  });

  it("the back office works; bulk approve, reports and reference deals are gone", async () => {
    const admin = await login("admin@aqar.test");
    const shell = await get("/en/backoffice/listings", admin);
    expect(shell.status).toBe(200);
    expect(shell.text).not.toContain('id="bulk-approve"');
    expect(shell.text).not.toContain("/en/backoffice/reports");
    expect(shell.text).not.toContain("/en/backoffice/reference-deals");
    expect(shell.text).toContain("/en/backoffice/flags");
    expect((await api("/api/v1/backoffice/listings/bulk-approve", admin, { ids: [listing.id] })).status).toBe(404);
    expect((await page("/en/backoffice/listings", admin, { ids: String(listing.id) })).status).toBe(404);
    expect((await get("/en/backoffice/reports", admin)).status).toBe(404);
    expect((await get("/en/backoffice/reference-deals", admin)).status).toBe(404);
    expect((await get("/api/v1/backoffice/reports", admin)).status).toBe(404);
    expect((await get("/api/v1/backoffice/reference-deals/batches", admin)).status).toBe(404);
  });

  it("the submit wizard works without the intake steps and the assistant", async () => {
    const owner = await login("owner1@aqar.test");
    const res = await get("/en/listings/new", owner);
    expect([200, 302]).toContain(res.status);
  });
});

describe("each flag off on its own (SPEC §32.3: a test per flag)", () => {
  let admin = "";
  let owner = "";
  beforeAll(async () => {
    admin = await login("admin@aqar.test");
    owner = await login("owner1@aqar.test");
  });
  afterAll(async () => {
    // Back to the table's rows (every flag killed) for the tests below.
    await loadFeatureFlags(db);
  });

  it.each(FEATURE_FLAG_KEYS)("%s off: the map, a listing, the wizard and the back office still work", async (key) => {
    // Only this flag off (kill switch); every other flag at its development default.
    setFeatureFlagRowsForTests([{ key, level: "global", levelValue: null, enabled: null, killSwitch: true }]);
    expect((await get("/en/jo/map")).status, "map").toBe(200);
    expect((await get(`/ar/property/${listing.id}-${listing.slug}`)).status, "listing").toBe(200);
    expect([200, 302], "wizard").toContain((await get("/en/listings/new", owner)).status);
    expect((await get("/en/backoffice/listings", admin)).status, "queue").toBe(200);
    expect((await get("/en/backoffice", admin)).status, "back office").toBe(200);
    expect((await get("/en/backoffice/flags", admin)).status, "flags screen").toBe(200);
  });
});

describe("the feature flags screen (SPEC §32.2)", () => {
  it("is for the super_admin only, needs a reason, and applies a change at once", async () => {
    const sup = await login("sup.amman@aqar.test");
    expect((await get("/en/backoffice/flags", sup)).status).toBe(403);
    expect((await get("/api/v1/backoffice/flags", sup)).status).toBe(403);

    const admin = await login("admin@aqar.test");
    const screen = await get("/ar/backoffice/flags", admin);
    expect(screen.status).toBe(200);
    expect(screen.headers["cache-control"]).toContain("no-store");
    expect(screen.text).toContain("ai.master_kill_switch");
    expect(screen.text).toContain("bulk_approve");

    const noReason = await api("/api/v1/backoffice/flags/kill-switch", admin, { key: "bulk_approve", on: "false", reason: "" });
    expect(noReason.status).toBe(400);
    expect(noReason.body.error).toBe("reason_required");
    expect((await api("/api/v1/backoffice/flags", admin, { key: "nope", level: "global", value: "on", reason: "x" })).body.error).toBe("unknown_flag");

    // Through the page: lift bulk approve's kill switch; its default (on) applies again at once.
    const lifted = await page("/en/backoffice/flags", admin, { intent: "kill", key: "bulk_approve", on: "false", reason: "Back on" });
    expect(lifted.status).toBe(200);
    const queue = await get("/en/backoffice/listings?queue=all", admin);
    expect(queue.status).toBe(200);
    // The API sees it too (the same process); another process would within a minute.
    expect((await api("/api/v1/backoffice/listings/bulk-approve", admin, { ids: [listing.id] })).status).not.toBe(404);
    await loadFeatureFlags(db);
  });
});
