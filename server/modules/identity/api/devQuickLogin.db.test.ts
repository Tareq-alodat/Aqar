import { randomBytes } from "node:crypto";
import express from "express";
import type { Knex } from "knex";
import { RateLimiterMemory } from "rate-limiter-flexible";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { QuickLoginFact, QuickLoginUser } from "../../../../app/modules/identity/shared";
import { createServer, type AqarServer } from "../../../app/createServer";
import { DEV_PASSWORD, seed, TEST_SEED } from "../../../db/seeds/01_dev_data";
import { createTestDb } from "../../../db/test/testDb";
import { requireSecrets } from "../../../kernel/env";
import { createAuthCookies } from "../../../kernel/services/authCookies";
import { createAuthService } from "../../../kernel/services/authService";
import { listQuickLoginUsers } from "../services/devQuickLoginService";
import { createLimiters } from "../../../kernel/services/rateLimitService";
import { createApiRouter } from "../../../app/api";
import { listingsTable } from "../../../db/test/listingSplit";

/**
 * Dev quick login (development only, SPEC §20): the endpoint exists only when enabled (404
 * otherwise), accepts only active seeded @aqar.test accounts, gives a normal session, is rate
 * limited and audited; the login page shows the panel only when enabled; production refuses it.
 */

let db: Knex;
const secrets = { jwtSecret: randomBytes(32), refreshTokenSecret: randomBytes(32) };

function buildApp(options: { enabled: boolean; quickLoginPoints?: number }) {
  const limiters = createLimiters();
  for (const k of ["api", "authIp", "loginEmail"] as const) limiters[k] = new RateLimiterMemory({ keyPrefix: `${k}_dql_${Math.random()}`, points: 1_000_000, duration: 60 });
  limiters.devQuickLogin = new RateLimiterMemory({ keyPrefix: `dql_${Math.random()}`, points: options.quickLoginPoints ?? 1_000, duration: 60 });
  const auth = createAuthService({ db, secrets, limiters, phoneSecrets: () => requireSecrets(), devQuickLogin: options.enabled });
  const cookies = createAuthCookies({ secure: false });
  const a = express();
  a.use(
    "/api/v1",
    createApiRouter({
      isProduction: false,
      checkDatabase: vi.fn().mockResolvedValue("ok" as const),
      auth: { service: auth, cookies },
      limiters,
      db,
      ...(options.enabled ? { devQuickLogin: { db, auth, cookies, ipHashSecret: secrets.refreshTokenSecret, limiter: limiters.devQuickLogin } } : {}),
    }),
  );
  return a;
}

const userId = async (email: string) => (await db("users").where({ email }).first("id")).id as number;
const cookieOf = (res: request.Response) => ((res.headers["set-cookie"] as unknown as string[]) ?? []).map((c) => c.split(";")[0]).join("; ");

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
});

afterAll(async () => {
  await db?.destroy();
});

describe("dev quick login endpoint", () => {
  it("does not exist when disabled (404), whatever the body", async () => {
    const app = buildApp({ enabled: false });
    const res = await request(app).post("/api/v1/dev/quick-login").send({ userId: await userId("admin@aqar.test") });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "not_found" });
    expect(res.headers["set-cookie"]).toBeUndefined();
  });

  it("refuses the service call itself when the auth service was not created for it", async () => {
    const auth = createAuthService({ db, secrets, limiters: createLimiters(), phoneSecrets: () => requireSecrets() });
    await expect(auth.startDevSession(await userId("admin@aqar.test"), { ip: "127.0.0.1" })).rejects.toThrow(/disabled/);
  });

  it("signs in as a seeded user with a normal session, and audits it", async () => {
    const app = buildApp({ enabled: true });
    const id = await userId("sup.amman@aqar.test");
    const res = await request(app).post("/api/v1/dev/quick-login").send({ userId: id });
    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({ id, name: expect.any(String), role: "supervisor" });
    const cookie = cookieOf(res);
    expect(cookie).toMatch(/aqar_at=/);
    expect(cookie).toMatch(/aqar_rt=/);
    // The same session as a password login: /auth/me works and a refresh-token family exists.
    const me = await request(app).get("/api/v1/auth/me").set("Cookie", cookie);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe("sup.amman@aqar.test");
    const families = await db("refresh_tokens").where({ user_id: id }).whereNull("revoked_at").count<{ n: string }[]>("id as n");
    expect(Number(families[0]!.n)).toBeGreaterThan(0);
    const audit = await db("audit_log").where({ action: "dev_quick_login", entity_id: id }).first("actor_user_id", "entity_type", "ip_hash");
    expect(audit).toMatchObject({ actor_user_id: id, entity_type: "user" });
    expect(audit.ip_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("accepts only active seeded @aqar.test accounts", async () => {
    const app = buildApp({ enabled: true });
    const [other] = await db("users").insert({ email: "someone@example.com", name: "Someone", role: "owner", password_hash: "x" }).returning("id");
    expect((await request(app).post("/api/v1/dev/quick-login").send({ userId: other.id })).status).toBe(404);
    expect((await request(app).post("/api/v1/dev/quick-login").send({ userId: 99_999_999 })).status).toBe(404);
    expect((await request(app).post("/api/v1/dev/quick-login").send({ userId: "1" })).status).toBe(400);
    const owner3 = await userId("owner3@aqar.test");
    await db("users").where({ id: owner3 }).update({ status: "suspended" });
    try {
      expect((await request(app).post("/api/v1/dev/quick-login").send({ userId: owner3 })).status).toBe(404);
    } finally {
      await db("users").where({ id: owner3 }).update({ status: "active" });
      await db("users").where({ id: other.id }).delete();
    }
  });

  it("is rate limited", async () => {
    const app = buildApp({ enabled: true, quickLoginPoints: 2 });
    const id = await userId("owner1@aqar.test");
    expect((await request(app).post("/api/v1/dev/quick-login").send({ userId: id })).status).toBe(200);
    expect((await request(app).post("/api/v1/dev/quick-login").send({ userId: id })).status).toBe(200);
    const limited = await request(app).post("/api/v1/dev/quick-login").send({ userId: id });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("password login still works next to it", async () => {
    const app = buildApp({ enabled: true });
    expect((await request(app).post("/api/v1/auth/login").send({ email: "owner2@aqar.test", password: DEV_PASSWORD })).status).toBe(200);
  });
});

describe("seeded accounts in the panel", () => {
  let users: QuickLoginUser[];
  const byEmail = (email: string) => users.find((u) => u.email === email)!;
  const fact = <K extends QuickLoginFact["kind"]>(email: string, kind: K) => byEmail(email)?.facts.find((f): f is Extract<QuickLoginFact, { kind: K }> => f.kind === kind);

  beforeAll(async () => {
    users = await listQuickLoginUsers(db);
  });

  it("lists every role the brief asks for, with a description", () => {
    expect(byEmail("admin@aqar.test").role).toBe("super_admin");
    expect(fact("admin@aqar.test", "all_areas")).toBeDefined();
    expect(fact("sup.amman@aqar.test", "scope")?.en).toContain("Amman");
    expect(byEmail("sup.regions@aqar.test").role).toBe("supervisor");
    expect(fact("sup.leave@aqar.test", "on_leave")).toMatchObject({ backup: expect.any(String) });
    expect(fact("owner1@aqar.test", "listings")?.returned).toBeGreaterThan(0);
    expect(fact("agent1@aqar.test", "company")).toBeDefined();
    expect(fact("agent1@aqar.test", "licence")).toBeDefined();
    expect(fact("new.agent@aqar.test", "registered_as_agent")).toBeDefined();
    expect(fact("new.agent@aqar.test", "agent_application")?.status).toMatch(/submitted|under_review/);
    expect(fact("agent.grace@aqar.test", "licence")?.status.state).toBe("grace");
  });

  it("lists only active @aqar.test users, staff first (the order of ROLES)", () => {
    expect(users.every((u) => u.email.endsWith("@aqar.test"))).toBe(true);
    const ranks = users.map((u) => ["super_admin", "supervisor", "agent", "owner", "financier"].indexOf(u.role));
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
    // Never personal data beyond name, email and role.
    expect(JSON.stringify(users)).not.toMatch(/phone|password|\+962/);
  });

  it("seeds the supervisor on leave without giving them listings (backup takes them)", async () => {
    const leave = await userId("sup.leave@aqar.test");
    expect(await listingsTable(db).where({ assigned_supervisor_id: leave }).count("id as n").first()).toEqual({ n: "0" });
  });
});

describe("login page and production", () => {
  let dev: AqarServer;
  let off: AqarServer;

  beforeAll(async () => {
    const base = {
      isProduction: false,
      publicBaseUrl: "http://localhost:3998",
      port: 3998,
      uploadDir: "./uploads",
      db,
      authSecrets: secrets,
      phoneSecrets: () => requireSecrets(),
      hmr: false,
      logRequests: false,
    };
    dev = await createServer({ ...base, devQuickLogin: true });
    off = await createServer({ ...base, devQuickLogin: false });
  });

  afterAll(async () => {
    await dev?.close();
    await off?.close();
  });

  it("shows the DEVELOPMENT ONLY panel with the seeded users only when enabled", async () => {
    const on = await request(dev.app).get("/en/login");
    expect(on.status).toBe(200);
    expect(on.text).toContain("data-dev-quick-login");
    expect(on.text).toContain("DEVELOPMENT ONLY");
    expect(on.text).toContain("sup.leave@aqar.test");
    const ar = await request(dev.app).get("/ar/login");
    expect(ar.text).toContain("للتطوير فقط");

    const hidden = await request(off.app).get("/en/login");
    expect(hidden.status).toBe(200);
    expect(hidden.text).not.toContain("data-dev-quick-login");
    expect(hidden.text).not.toContain("sup.leave@aqar.test");
    expect((await request(off.app).post("/api/v1/dev/quick-login").set("Origin", "http://localhost:3998").send({ userId: 1 })).status).toBe(404);
  });

  it("works end to end through the real server (origin check included)", async () => {
    const id = await userId("agent.grace@aqar.test");
    const res = await request(dev.app).post("/api/v1/dev/quick-login").set("Origin", "http://localhost:3998").send({ userId: id });
    expect(res.status).toBe(200);
    const page = await request(dev.app).get("/en/login").set("Cookie", cookieOf(res));
    // Signed in: the login page redirects away.
    expect(page.status).toBe(302);
  });

  it("stays off (endpoint not registered, warning logged) when PUBLIC_BASE_URL is not local", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const remote = await createServer({
      isProduction: false,
      publicBaseUrl: "https://aqar.example",
      port: 3996,
      uploadDir: "./uploads",
      db,
      authSecrets: secrets,
      phoneSecrets: () => requireSecrets(),
      hmr: false,
      logRequests: false,
      devQuickLogin: true,
    });
    try {
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/not a localhost or 127\.0\.0\.1 address/));
      const id = await userId("admin@aqar.test");
      expect((await request(remote.app).post("/api/v1/dev/quick-login").set("Origin", "https://aqar.example").send({ userId: id })).status).toBe(404);
      const page = await request(remote.app).get("/en/login");
      expect(page.status).toBe(200);
      expect(page.text).not.toContain("data-dev-quick-login");
    } finally {
      warn.mockRestore();
      await remote.close();
    }
  });

  it("refuses to create a production server with the dev quick login on", async () => {
    await expect(
      createServer({
        isProduction: true,
        publicBaseUrl: "http://localhost:3997",
        port: 3997,
        uploadDir: "./uploads",
        db,
        authSecrets: secrets,
        phoneSecrets: () => requireSecrets(),
        devQuickLogin: true,
      }),
    ).rejects.toThrow(/development only/);
  });
});
