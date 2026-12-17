import { randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import type { Knex } from "knex";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setDemoPhonesOnly } from "../../app/kernel/shared/phoneDemo";
import { createServer, type AqarServer } from "../app/createServer";
import { seed, TEST_SEED } from "../db/seeds/01_dev_data";
import { createTestDb } from "../db/test/testDb";
import { requireSecrets } from "./env";
import { createAccessVerifier } from "./services/accessService";
import { listingsTable } from "../db/test/listingSplit";

/**
 * Staging (docs/deploy/staging.md), end to end on the dev build: every request behind a valid Cloudflare
 * Access JWT (locally signed here), noindex and robots, the banner, demo phones only and no call links,
 * and the quick login on the staging host — the super_admin only for STAGING_ADMIN_EMAILS.
 */

const HOST = "staging.example.test";
const BASE = `https://${HOST}`;
const TEAM = "aqartest.cloudflareaccess.com";
const AUD = "b".repeat(64);
const ADMIN_EMAIL = "t.admin@example.test";

let db: Knex;
let server: AqarServer;
let sign: (claims: { email?: string; aud?: string; iss?: string; expSeconds?: number }, key?: CryptoKey) => Promise<string>;
let otherKey: CryptoKey;

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  otherKey = (await generateKeyPair("RS256")).privateKey;
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };
  sign = (c, key = privateKey) =>
    new SignJWT(c.email === undefined ? {} : { email: c.email })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(c.iss ?? `https://${TEAM}`)
      .setAudience(c.aud ?? AUD)
      .setIssuedAt()
      .setExpirationTime(Math.floor(Date.now() / 1000) + (c.expSeconds ?? 600))
      .sign(key);
  server = await createServer({
    isProduction: false,
    appEnv: "staging",
    port: 3995,
    publicBaseUrl: BASE,
    uploadDir: mkdtempSync(path.join(tmpdir(), "aqar-staging-up-")),
    privateUploadDir: mkdtempSync(path.join(tmpdir(), "aqar-staging-priv-")),
    db,
    authSecrets: { jwtSecret: randomBytes(32), refreshTokenSecret: randomBytes(32) },
    phoneSecrets: () => requireSecrets(),
    hmr: false,
    logRequests: false,
    staging: { host: HOST, adminEmails: [ADMIN_EMAIL], access: { teamDomain: TEAM, aud: AUD }, quickLogin: true, uploadQuotaBytes: 50 * 1024 * 1024 },
    accessVerifier: createAccessVerifier({ teamDomain: TEAM, aud: AUD, keys: createLocalJWKSet({ keys: [jwk] }) }),
  });
});

afterAll(async () => {
  setDemoPhonesOnly(false);
  await server?.close();
  await db?.destroy();
});

const get = async (url: string, email: string | null = "friend@example.test") => {
  const r = request(server.app).get(url).set("Host", HOST);
  return email ? r.set("Cf-Access-Jwt-Assertion", await sign({ email })) : r;
};

describe("whole site behind Cloudflare Access", () => {
  it("refuses every request without a valid Access JWT (403)", async () => {
    for (const url of ["/", "/en/jo/map", "/ar/login", "/api/v1/listings?country=JO&bbox=35,31,36,32", "/robots.txt", "/uploads/x.webp"]) {
      expect((await request(server.app).get(url).set("Host", HOST)).status, url).toBe(403);
    }
    const bad = [
      await sign({ email: "x@example.test", aud: "c".repeat(64) }),
      await sign({ email: "x@example.test", iss: "https://evil.cloudflareaccess.com" }),
      await sign({ email: "x@example.test", expSeconds: -60 }),
      await sign({ email: "x@example.test" }, otherKey),
      await sign({}), // no email
      "not-a-jwt",
    ];
    for (const token of bad) expect((await request(server.app).get("/en/jo/map").set("Host", HOST).set("Cf-Access-Jwt-Assertion", token)).status).toBe(403);
  });

  it("exempts only the health check from this machine, not through the tunnel", async () => {
    expect((await request(server.app).get("/api/v1/health")).status).toBe(200);
    expect((await request(server.app).get("/api/v1/health").set("Cf-Ray", "abc")).status).toBe(403);
    expect((await request(server.app).get("/api/v1/health").set("Cf-Connecting-Ip", "203.0.113.5")).status).toBe(403);
  });

  it("serves pages with a valid JWT, never indexed, with the demo banner in both languages", async () => {
    const en = await get("/en/jo/map");
    expect(en.status).toBe(200);
    expect(en.headers["x-robots-tag"]).toBe("noindex, nofollow");
    expect(en.text).toContain('<meta name="robots" content="noindex, nofollow"/>');
    expect(en.text).toContain("Test version — demo data");
    expect((await get("/ar/jo/map")).text).toContain("نسخة تجريبية — بيانات وهمية");
    const robots = await get("/robots.txt");
    expect(robots.text).toBe("User-agent: *\nDisallow: /\n");
  });
});

describe("no real phone numbers", () => {
  it("every seeded phone is in the demo range", async () => {
    const supervisors = (await db("supervisor_profiles").pluck("work_phone_e164")) as string[];
    const contacts = (await db("contact_numbers").pluck("phone_number")) as string[];
    for (const p of [...supervisors, ...contacts]) expect(p).toMatch(/^\+96279000\d{4}$/);
  });

  it("the listing page shows the demo number with the call and WhatsApp buttons disabled", async () => {
    const l = await listingsTable(db).where({ status: "published" }).first("id", "slug");
    const page = await get(`/en/property/${l.id}-${l.slug}`);
    expect(page.status).toBe(200);
    expect(page.text).not.toMatch(/href="tel:|wa\.me\/\d/);
    expect(page.text).toContain("Calls and WhatsApp are off in the test version.");
    expect(page.text).toMatch(/\+962 79 000/);
  });

  it("refuses any phone outside the demo range (registration)", async () => {
    const register = async (phone: string, email: string) =>
      request(server.app)
        .post("/api/v1/auth/register")
        .set("Host", HOST)
        .set("Origin", BASE)
        .set("Cf-Access-Jwt-Assertion", await sign({ email: "friend@example.test" }))
        .send({ name: "Tester", email, password: "correct-password", phone });
    const real = await register("0791234567", "real-phone@example.test");
    expect(real.status).toBe(400);
    expect(real.body.fields?.phone).toBeDefined();
    expect((await register("079 000 4321", "demo-phone@example.test")).status).toBe(201);
  });
});

describe("quick login on staging", () => {
  const panel = (email: string) => get("/en/login", email);
  const quick = async (userId: number, email: string, host = HOST) =>
    request(server.app)
      .post("/api/v1/dev/quick-login")
      .set("Host", host)
      .set("Origin", BASE)
      .set("Cf-Access-Jwt-Assertion", await sign({ email }))
      .send({ userId });
  const userId = async (email: string) => (await db("users").where({ email }).first("id")).id as number;

  it("lists every demo account but the super_admin for testers; the super_admin only for STAGING_ADMIN_EMAILS", async () => {
    const tester = await panel("friend@example.test");
    expect(tester.text).toContain("data-dev-quick-login");
    expect(tester.text).toContain("sup.amman@aqar.test");
    expect(tester.text).toContain("new.agent@aqar.test");
    expect(tester.text).not.toContain("admin@aqar.test");
    const admin = await panel("T.Admin@Example.test");
    expect(admin.text).toContain("admin@aqar.test");
  });

  it("refuses the super_admin to testers, allows it to the listed email, and audits the Access email", async () => {
    const adminId = await userId("admin@aqar.test");
    expect((await quick(adminId, "friend@example.test")).status).toBe(404);
    const ok = await quick(adminId, "T.ADMIN@example.test");
    expect(ok.status).toBe(200);
    expect(ok.body.user.role).toBe("super_admin");
    const supervisor = await quick(await userId("sup.amman@aqar.test"), "friend@example.test");
    expect(supervisor.status).toBe(200);
    const audit = (await db("audit_log").where({ action: "dev_quick_login" }).orderBy("id").pluck("reason")) as string[];
    expect(audit).toEqual(["Cloudflare Access: t.admin@example.test", "Cloudflare Access: friend@example.test"]);
  });

  it("works only on the staging host", async () => {
    expect((await quick(await userId("owner1@aqar.test"), "friend@example.test", "other.example.test")).status).toBe(404);
    const page = await request(server.app).get("/en/login").set("Host", "other.example.test").set("Cf-Access-Jwt-Assertion", await sign({ email: "friend@example.test" }));
    expect(page.text).not.toContain("data-dev-quick-login");
  });
});

describe("configuration guards", () => {
  const base = {
    port: 3994,
    publicBaseUrl: BASE,
    uploadDir: "./uploads",
    authSecrets: { jwtSecret: randomBytes(32), refreshTokenSecret: randomBytes(32) },
    phoneSecrets: () => requireSecrets(),
    hmr: false,
    logRequests: false,
  };
  const staging = { host: HOST, adminEmails: [], access: { teamDomain: TEAM, aud: AUD }, quickLogin: true, uploadQuotaBytes: null };

  it("refuses staging settings outside APP_ENV=staging, and staging without them", async () => {
    await expect(createServer({ ...base, db, isProduction: false, appEnv: "development", staging })).rejects.toThrow(/APP_ENV=staging/);
    await expect(createServer({ ...base, db, isProduction: true, appEnv: "staging" })).rejects.toThrow(/needs its settings/);
  });

  it("a staging build never starts as production and vice versa (build/build-mode.json)", async () => {
    // Its own build folders, never the checkout's last build (which may be either mode).
    const buildWith = (mode: string | null) => {
      const dir = mkdtempSync(path.join(tmpdir(), "aqar-build-"));
      if (mode) writeFileSync(path.join(dir, "build-mode.json"), JSON.stringify({ mode }));
      return dir;
    };
    await expect(createServer({ ...base, db, isProduction: true, appEnv: "staging", staging, buildDir: buildWith(null) })).rejects.toThrow(/build-mode\.json is missing/);
    await expect(createServer({ ...base, db, isProduction: true, appEnv: "staging", staging, buildDir: buildWith("production") })).rejects.toThrow(/production build but APP_ENV is staging/);
    await expect(createServer({ ...base, db, isProduction: true, appEnv: "production", buildDir: buildWith("staging") })).rejects.toThrow(/staging build but APP_ENV is production/);
  });
});

describe("STAGING_REQUIRE_ACCESS=false (access: null)", () => {
  let open: AqarServer;
  beforeAll(async () => {
    open = await createServer({
      isProduction: false,
      appEnv: "staging",
      port: 3993,
      publicBaseUrl: BASE,
      uploadDir: mkdtempSync(path.join(tmpdir(), "aqar-staging-open-up-")),
      privateUploadDir: mkdtempSync(path.join(tmpdir(), "aqar-staging-open-priv-")),
      db,
      authSecrets: { jwtSecret: randomBytes(32), refreshTokenSecret: randomBytes(32) },
      phoneSecrets: () => requireSecrets(),
      hmr: false,
      logRequests: false,
      staging: { host: HOST, adminEmails: [ADMIN_EMAIL], access: null, quickLogin: true, uploadQuotaBytes: 50 * 1024 * 1024 },
    });
  });
  afterAll(async () => {
    await open?.close();
  });

  const userId = async (email: string) => (await db("users").where({ email }).first("id")).id as number;
  const quick = (id: number, host = HOST) => request(open.app).post("/api/v1/dev/quick-login").set("Host", host).set("Origin", BASE).send({ userId: id });

  it("serves every request without any Access JWT, still never indexed and with the banner", async () => {
    for (const url of ["/en/jo/map", "/ar/login", "/robots.txt"]) {
      expect((await request(open.app).get(url).set("Host", HOST)).status, url).toBe(200);
    }
    // A bogus token is not checked either: there is no gate.
    expect((await request(open.app).get("/en/jo/map").set("Host", HOST).set("Cf-Access-Jwt-Assertion", "not-a-jwt")).status).toBe(200);
    const page = await request(open.app).get("/en/jo/map").set("Host", HOST);
    expect(page.headers["x-robots-tag"]).toBe("noindex, nofollow");
    expect(page.text).toContain("Test version — demo data");
  });

  it("the quick login lists and allows every demo account, super_admin included, and audits it as Access disabled", async () => {
    const panel = await request(open.app).get("/en/login").set("Host", HOST);
    expect(panel.text).toContain("data-dev-quick-login");
    expect(panel.text).toContain("admin@aqar.test");
    expect(panel.text).toContain("sup.amman@aqar.test");
    const adminId = await userId("admin@aqar.test");
    const ok = await quick(adminId);
    expect(ok.status).toBe(200);
    expect(ok.body.user.role).toBe("super_admin");
    const last = await db("audit_log").where({ action: "dev_quick_login", entity_id: adminId }).orderBy("id", "desc").first("reason");
    expect(last.reason).toBe("Cloudflare Access: disabled");
  });

  it("still works only on the staging host", async () => {
    expect((await quick(await userId("owner1@aqar.test"), "other.example.test")).status).toBe(404);
    expect((await request(open.app).get("/en/login").set("Host", "other.example.test")).text).not.toContain("data-dev-quick-login");
  });
});
