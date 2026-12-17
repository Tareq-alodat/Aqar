import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Knex } from "knex";
import { RateLimiterMemory } from "rate-limiter-flexible";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEV_PASSWORD, seed, TEST_SEED } from "../db/seeds/01_dev_data";
import { createTestDb } from "../db/test/testDb";
import { requireSecrets } from "../kernel/env";
import { readSystemStatus, type SystemStatusSources } from "../kernel/services/systemStatusService";
import { createLimiters } from "../kernel/services/rateLimitService";
import { createServer, type AqarServer } from "./createServer";

/**
 * The super_admin's "System status" card on the back-office home (SPEC §9): only the super_admin gets it (a
 * supervisor's page and loader data carry nothing of it, listers get 403), missing files show the fallback texts,
 * and no path, secret or extra field of the status files reaches the response.
 */

const BASE = "http://localhost:3996";
let db: Knex;
let server: AqarServer;
let root: string;
// The server keeps this object, so a test points it at another folder between requests.
const sources: SystemStatusSources = { releaseDir: "", statusDir: "" };
const SHA = "0123456789abcdef0123456789abcdef01234567";

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  root = mkdtempSync(path.join(tmpdir(), "aqar-status-"));
  server = await createServer({
    isProduction: false,
    port: 3996,
    publicBaseUrl: BASE,
    uploadDir: "./uploads",
    db,
    authSecrets: { jwtSecret: randomBytes(32), refreshTokenSecret: randomBytes(32) },
    phoneSecrets: () => requireSecrets(),
    hmr: false,
    logRequests: false,
    limiters: {
      ...createLimiters(),
      authIp: new RateLimiterMemory({ keyPrefix: "auth_ip_status", points: 1000, duration: 60 }),
      loginEmail: new RateLimiterMemory({ keyPrefix: "login_email_status", points: 1000, duration: 60 }),
    },
    systemStatus: sources,
  });
});

afterAll(async () => {
  await server?.close();
  await db?.destroy();
  if (root) rmSync(root, { recursive: true, force: true });
});

let n = 0;
beforeEach(() => {
  // A fresh, empty release folder for every test: no deploy file, no status file.
  sources.releaseDir = mkdtempSync(path.join(root, `release-${n++}-`));
  sources.statusDir = path.join(sources.releaseDir, ".status");
});

const cookieOf = (res: request.Response) => ((res.headers["set-cookie"] as unknown as string[]) ?? []).map((c) => c.split(";")[0]).join("; ");
async function login(email: string): Promise<string> {
  const res = await request(server.app).post("/api/v1/auth/login").set("Origin", BASE).send({ email, password: DEV_PASSWORD });
  expect(res.status, `login ${email}`).toBe(200);
  return cookieOf(res);
}
const get = (p: string, cookie: string) => request(server.app).get(p).set("Cookie", cookie);

async function latestMigration(): Promise<string> {
  const row = await db("knex_migrations").orderBy("id", "desc").first("name");
  return String(row.name).replace(/\.(ts|js)$/, "");
}

function writeStatus(parity: unknown) {
  writeFileSync(path.join(sources.releaseDir, ".deploy-info.json"), JSON.stringify({ commit: SHA, deployedAt: "2026-12-17T08:09:00Z" }));
  rmSync(sources.statusDir, { recursive: true, force: true });
  mkdirSync(sources.statusDir);
  writeFileSync(path.join(sources.statusDir, "parity.json"), typeof parity === "string" ? parity : JSON.stringify(parity));
}

describe("System status card", () => {
  it("is shown to the super_admin only: not to a supervisor (page and loader data), listers get 403", async () => {
    writeStatus({ check: "listings_parity", result: "ok", checkedAt: "2026-12-17T08:10:00Z", properties: 271, listings: 271, tables: 11, listingMismatches: 0, listingIdMismatches: 0 });
    const migration = await latestMigration();

    const admin = await login("admin@aqar.test");
    for (const lang of ["ar", "en"]) {
      const res = await get(`/${lang}/backoffice`, admin);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.text).toContain('data-testid="system-status"');
      expect(res.text).toContain("0123456");
      expect(res.text).toContain(migration);
    }
    const en = await get("/en/backoffice", admin);
    expect(en.text).toContain("System status");
    expect(en.text).toContain("271 properties, 271 listings, listing_id on 11 tables");
    expect(en.text).toContain(">OK<");

    for (const email of ["sup.amman@aqar.test", "sup.regions@aqar.test"]) {
      const sup = await login(email);
      for (const p of ["/en/backoffice", "/en/backoffice.data"]) {
        const res = await get(p, sup);
        expect(res.status, `${email} ${p}`).toBe(200);
        expect(res.text).not.toContain("system-status");
        expect(res.text).not.toContain("System status");
        expect(res.text).not.toContain("0123456");
        expect(res.text).not.toContain(migration);
        expect(res.text).not.toContain("listings_parity");
      }
    }
    for (const email of ["owner1@aqar.test", "agent1@aqar.test"]) {
      const res = await get("/en/backoffice", await login(email));
      expect(res.status, email).toBe(403);
      expect(res.text).not.toContain("0123456");
    }
  });

  it("missing files show the fallbacks; the latest migration still comes from the database", async () => {
    const admin = await login("admin@aqar.test");
    const en = await get("/en/backoffice", admin);
    expect(en.text).toContain('data-testid="system-status"');
    expect(en.text).toMatch(/Deployed commit<\/dt><dd[^>]*>unknown</);
    expect(en.text).toContain("not reported yet");
    expect(en.text).toContain(await latestMigration());
    const ar = await get("/ar/backoffice", admin);
    expect(ar.text).toContain("غير معروف");
    expect(ar.text).toContain("لم يُبلَّغ عنه بعد");
  });

  it("a release from an older deploy.sh: the commit from .deployed-sha and its file time", async () => {
    const file = path.join(sources.releaseDir, ".deployed-sha");
    writeFileSync(file, `${SHA}\n`);
    utimesSync(file, new Date("2026-12-16T12:00:00Z"), new Date("2026-12-16T12:00:00Z"));
    const status = await readSystemStatus(db, sources);
    expect(status.deploy).toEqual({ commit: "0123456", deployedAt: "2026-12-16T12:00:00.000Z" });
    expect(status.parity).toBeNull();
  });

  it("a mismatch shows the counts; a broken or foreign status file shows 'not reported yet'", async () => {
    writeStatus({ check: "listings_contract", result: "mismatch", checkedAt: "2026-12-17T09:00:00Z", properties: 10, listings: 9, tables: 11, listingMismatches: 1, listingIdMismatches: 2 });
    const admin = await login("admin@aqar.test");
    const res = await get("/en/backoffice", admin);
    expect(res.text).toContain("Problems found");
    expect(res.text).toContain("1 listing or property problems, 2 rows with a missing or wrong listing_id");
    expect(res.text).toContain("Last listings contract check");

    writeStatus({ result: "error", checkedAt: "2026-12-17T09:00:00Z" });
    expect((await get("/en/backoffice", admin)).text).toContain("The check did not run");

    for (const bad of ["not json", { result: "maybe", checkedAt: "2026-12-17T09:00:00Z" }, { result: "ok" }, { result: "ok", checkedAt: "yesterday" }]) {
      writeStatus(bad);
      expect((await readSystemStatus(db, sources)).parity, JSON.stringify(bad)).toBeNull();
    }
  });

  it("no path, secret or extra field of the files reaches the response", async () => {
    writeStatus({
      check: "listings_parity",
      result: "mismatch",
      checkedAt: "2026-12-17T09:00:00Z",
      properties: 1,
      listings: 1,
      tables: 11,
      listingMismatches: 1,
      listingIdMismatches: 0,
      report: "/opt/aqar/releases/x DATABASE_URL=postgres://aqar_app:hunter2@localhost/aqar",
      rows: [{ id: 424242, problem: "columns" }],
    });
    writeFileSync(path.join(sources.releaseDir, ".deploy-info.json"), JSON.stringify({ commit: SHA, deployedAt: "2026-12-17T08:09:00Z", host: "staging.internal.example" }));
    const status = await readSystemStatus(db, sources);
    expect(Object.keys(status.parity ?? {}).sort()).toEqual(["checkedAt", "listingIdMismatches", "listingMismatches", "listings", "properties", "result", "tables"]);
    expect(Object.keys(status.deploy ?? {}).sort()).toEqual(["commit", "deployedAt"]);

    const admin = await login("admin@aqar.test");
    for (const p of ["/en/backoffice", "/en/backoffice.data"]) {
      const text = (await get(p, admin)).text;
      expect(text, p).toContain("0123456");
      for (const leak of [root, sources.releaseDir, ".status", ".deploy-info", "parity.json", "/opt/aqar", "hunter2", "DATABASE_URL", "424242", "staging.internal", SHA, process.env.DATABASE_URL ?? "postgres://"]) {
        expect(text, `${p} contains ${leak}`).not.toContain(leak);
      }
    }
  });

  it("a database role without SELECT on knex_migrations gets 'unknown', never the error", async () => {
    const denied = (() => {
      throw new Error("permission denied for table knex_migrations");
    }) as unknown as Knex;
    const status = await readSystemStatus(denied, sources);
    expect(status.migration).toBeNull();
  });
});
