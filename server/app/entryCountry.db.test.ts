import { randomBytes } from "node:crypto";
import type { Knex } from "knex";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type AqarServer } from "./createServer";
import { createTestDb } from "../db/test/testDb";
import { clearActiveCountriesCache } from "../kernel/services/countryService";
import { setFeatureFlagRowsForTests } from "../kernel/services/featureFlagService";

/**
 * The default country of the entry points (SPEC §2.1 "Default country", §5.2) through the real dev server: `/`,
 * `/ar` and `/en` redirect (302, never cached) to the remembered or regional country when it is active, else Jordan;
 * crawlers always get Jordan; a URL that names a country is never redirected; with `default_country_by_region` off
 * every answer is Jordan.
 */

const BROWSER = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
let db: Knex;
let server: AqarServer;
let kwWasActive = false;

beforeAll(async () => {
  db = createTestDb();
  kwWasActive = Boolean((await db("countries").where({ code: "KW" }).first("is_active"))?.is_active);
  await db("countries").where({ code: "KW" }).update({ is_active: true });
  clearActiveCountriesCache();
  server = await createServer({
    isProduction: false,
    port: 3994,
    publicBaseUrl: "http://localhost:3994",
    uploadDir: "./uploads",
    db,
    authSecrets: { jwtSecret: randomBytes(32), refreshTokenSecret: randomBytes(32) },
    phoneSecrets: () => ({ encryptionKey: randomBytes(32), phoneHashKey: randomBytes(32) }),
    hmr: false,
    logRequests: false,
  });
});

afterAll(async () => {
  await server?.close();
  setFeatureFlagRowsForTests();
  await db("countries").where({ code: "KW" }).update({ is_active: kwWasActive });
  clearActiveCountriesCache();
  await db?.destroy();
});

const entry = (path: string, headers: Record<string, string> = {}) => {
  let r = request(server.app).get(path).set("User-Agent", BROWSER);
  for (const [k, v] of Object.entries(headers)) r = r.set(k, v);
  return r;
};

describe("default country by region (flag on, its development default)", () => {
  it("redirects / and /:lang to the request's active country, temporarily and uncached", async () => {
    const res = await entry("/", { "CF-IPCountry": "KW" });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/ar/kw/map");
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect((await entry("/en", { "Accept-Language": "en-KW,en;q=0.8" })).headers.location).toBe("/en/kw/map");
  });

  it("the remembered choice wins; an inactive country falls through to Jordan", async () => {
    expect((await entry("/ar", { Cookie: "country=jo", "CF-IPCountry": "KW" })).headers.location).toBe("/ar/jo/map");
    expect((await entry("/en", { "CF-IPCountry": "SA" })).headers.location).toBe("/en/jo/map");
  });

  it("crawlers get Jordan", async () => {
    const res = await request(server.app).get("/en").set("User-Agent", "Googlebot/2.1").set("CF-IPCountry", "KW");
    expect(res.headers.location).toBe("/en/jo/map");
  });

  it("?country= works outside production", async () => {
    expect((await entry("/?country=kw")).headers.location).toBe("/ar/kw/map");
  });

  it("never redirects a URL that names a country", async () => {
    const res = await entry("/ar/jo/map", { "CF-IPCountry": "KW", Cookie: "country=kw" });
    expect(res.status).toBe(200);
  });
});

describe("flag default_country_by_region off", () => {
  it("every entry point opens Jordan", async () => {
    setFeatureFlagRowsForTests([{ key: "default_country_by_region", level: "global", levelValue: null, enabled: null, killSwitch: true }]);
    expect((await entry("/", { "CF-IPCountry": "KW", Cookie: "country=kw" })).headers.location).toBe("/ar/jo/map");
    expect((await entry("/en?country=kw", { "Accept-Language": "en-KW" })).headers.location).toBe("/en/jo/map");
    setFeatureFlagRowsForTests();
  });
});
