import { randomBytes } from "node:crypto";
import express from "express";
import type { Knex } from "knex";
import { RateLimiterMemory } from "rate-limiter-flexible";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEV_PASSWORD, seed, TEST_SEED } from "../../db/seeds/01_dev_data";
import { createTestDb } from "../../db/test/testDb";
import { listingsTable, updateTestListing } from "../../db/test/listingSplit";
import { env, requireSecrets } from "../../kernel/env";
import { createAuthCookies } from "../../kernel/services/authCookies";
import { createAuthService } from "../../kernel/services/authService";
import { EncryptedDiskStorage } from "../../kernel/services/privateStorage";
import { createLimiters } from "../../kernel/services/rateLimitService";
import { LocalDiskStorage } from "../../kernel/services/storageService";
import { createApiRouter } from "../../app/api";
import { createDraft, draftCountryChoice, saveStep, SubmissionError, type Lister } from "./services/submissionService";

/**
 * The listing's country (SPEC §7, owner decisions 2026-12-18). An office member is never asked: the listing takes
 * the office's country (its office area's); an office approved in several countries picks one of those; an office
 * with none is refused, never given Jordan. An individual chooses the country (any active one). The pin must be in
 * the chosen country (checked on save, also for offices), and the country is fixed once the listing is submitted.
 * Supervisors do not list. The super_admin approves an office's extra countries (reason, audited).
 */

let db: Knex;
let app: express.Express;
const deps = () => ({ db, storage: new LocalDiskStorage("./uploads"), phoneSecrets: () => requireSecrets() });
const TYPE = { propertyType: "apartment", listingType: "sale", rentPeriod: null } as const;
const AMMAN = { lng: 35.9106, lat: 31.9539 };
let kuwaitPin: { lng: number; lat: number };
let kuwaitArea: number;
let dar: number;
const ids: Record<string, number> = {};

function buildApp() {
  const limiters = createLimiters();
  for (const k of ["api", "uploads", "authIp", "loginEmail"] as const) limiters[k] = new RateLimiterMemory({ keyPrefix: `${k}_country`, points: 1_000_000, duration: 60 });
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
const countryOf = async (id: number) => ((await listingsTable(db).where({ id }).first("country_code")).country_code as string).trim();
const agent = (): Lister => ({ id: ids.agent1!, role: "agent" });
const owner = (): Lister => ({ id: ids.owner1!, role: "owner" });
const setOffice = (areaId: number | null) => db("organizations").where({ id: dar }).update({ office_admin_area_id: areaId });

beforeAll(async () => {
  db = createTestDb();
  // Kuwait as an active test market (its placeholder boundaries and synthetic listings).
  await seed(db, { ...TEST_SEED, markets: ["KW"] });
  app = buildApp();
  for (const [k, email] of Object.entries({ agent1: "agent1@aqar.test", owner1: "owner1@aqar.test", supAmman: "sup.amman@aqar.test", admin: "admin@aqar.test" })) {
    ids[k] = (await db("users").where({ email }).first("id")).id as number;
  }
  dar = (await db("organization_members").where({ user_id: ids.agent1 }).whereNull("removed_at").first("organization_id")).organization_id as number;
  const area = await db("admin_areas")
    .where({ country_code: "KW", is_active: true })
    .whereNotNull("parent_id")
    .orderBy("id")
    .first("id", db.raw("ST_X(centroid::geometry) AS lng"), db.raw("ST_Y(centroid::geometry) AS lat"));
  kuwaitArea = area.id;
  kuwaitPin = { lng: Number(area.lng), lat: Number(area.lat) };
}, 180_000);

afterAll(async () => {
  // Leave the shared test database as the other files expect it (they run after this one): the plain test seed
  // (Kuwait switched off again, its synthetic listings gone) and no Kuwait boundaries.
  await seed(db, TEST_SEED);
  await db("admin_areas").where({ country_code: "KW" }).delete();
  await db.destroy();
}, 180_000);

describe("an office member's listing takes the office's country", () => {
  it("an office in Kuwait: the draft is in Kuwait whatever was pre-filled, and the country is not a question", async () => {
    const before = (await db("organizations").where({ id: dar }).first("office_admin_area_id")).office_admin_area_id as number;
    await setOffice(kuwaitArea);
    const id = await createDraft(deps(), agent(), "JO", TYPE);
    expect(await countryOf(id)).toBe("KW");
    expect(await draftCountryChoice(db, agent(), id)).toBeNull();
    // The member cannot move it to another country.
    const { fieldErrors } = await saveStep(deps(), agent(), id, { step: "location", data: { country: "jo" } });
    expect(fieldErrors.country).toBe("organization");
    // The pin must be in the office's country too.
    const out = await saveStep(deps(), agent(), id, { step: "location", data: { point: AMMAN } });
    expect(out.fieldErrors.point).toBe("outside_country");
    expect(out.draft.location.point).toBeNull();
    const inside = await saveStep(deps(), agent(), id, { step: "location", data: { point: kuwaitPin } });
    expect(inside.fieldErrors.point).toBeUndefined();
    expect(inside.draft.location.point).not.toBeNull();
    await setOffice(before);
  });

  it("an office with no country is refused, never given Jordan", async () => {
    const before = (await db("organizations").where({ id: dar }).first("office_admin_area_id")).office_admin_area_id as number;
    await setOffice(null);
    await expect(createDraft(deps(), agent(), "JO", TYPE)).rejects.toMatchObject({ code: "organization_country_missing" });
    const cookie = await login("agent1@aqar.test");
    const res = await request(app).post("/api/v1/my/listings").set("Cookie", cookie).send({ country: "jo", ...TYPE });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "organization_country_missing" });
    await setOffice(before);
  });

  it("an office approved in two countries: the member picks one of them, and only those", async () => {
    const admin = await login("admin@aqar.test");
    const add = await request(app).post(`/api/v1/backoffice/organizations/${dar}/countries`).set("Cookie", admin).send({ country: "kw", reason: "KW licence 123" });
    expect(add.status).toBe(200);
    expect(add.body.countries).toMatchObject({ office: "JO", extra: [{ code: "KW", reason: "KW licence 123" }] });
    expect(await db("audit_log").where({ action: "org_country_added", entity_id: dar }).first("reason")).toEqual({ reason: "KW licence 123" });

    const kw = await createDraft(deps(), agent(), "KW", TYPE);
    expect(await countryOf(kw)).toBe("KW");
    expect(await draftCountryChoice(db, agent(), kw)).toEqual(["JO", "KW"]);
    // A pre-fill outside the office's countries starts at the office's own.
    const other = await createDraft(deps(), agent(), "EG", TYPE);
    expect(await countryOf(other)).toBe("JO");
    expect((await saveStep(deps(), agent(), other, { step: "location", data: { country: "kw" } })).draft.countryCode.trim()).toBe("KW");

    // A supervisor cannot change an office's countries; the super_admin withdraws it with a reason.
    const sup = await login("sup.amman@aqar.test");
    expect((await request(app).post(`/api/v1/backoffice/organizations/${dar}/countries/remove`).set("Cookie", sup).send({ country: "kw", reason: "x" })).status).toBe(403);
    expect((await request(app).post(`/api/v1/backoffice/organizations/${dar}/countries/remove`).set("Cookie", admin).send({ country: "kw", reason: "licence ended" })).status).toBe(200);
    expect(await draftCountryChoice(db, agent(), kw)).toBeNull();
    // Already-created listings stay where they are.
    expect(await countryOf(kw)).toBe("KW");
  });
});

describe("an individual chooses the country", () => {
  it("chose Kuwait: the draft is in Kuwait and any active country can still be picked while it is a draft", async () => {
    const id = await createDraft(deps(), owner(), "KW", TYPE);
    expect(await countryOf(id)).toBe("KW");
    expect(await draftCountryChoice(db, owner(), id)).toEqual(expect.arrayContaining(["JO", "KW"]));
  });

  it("no country: refused (no default)", async () => {
    await expect(createDraft(deps(), owner(), null, TYPE)).rejects.toBeInstanceOf(SubmissionError);
    await expect(createDraft(deps(), owner(), null, TYPE)).rejects.toMatchObject({ code: "country_required" });
    const cookie = await login("owner1@aqar.test");
    const res = await request(app).post("/api/v1/my/listings").set("Cookie", cookie).send(TYPE);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "country_required" });
  });

  it("a pin in Jordan with the country Kuwait is rejected with a field error", async () => {
    const id = await createDraft(deps(), owner(), "KW", TYPE);
    const { draft, fieldErrors } = await saveStep(deps(), owner(), id, { step: "location", data: { point: AMMAN } });
    expect(fieldErrors.point).toBe("outside_country");
    expect(draft.location.point).toBeNull();
  });

  it("changing the country clears the pin and the address; it is fixed once submitted", async () => {
    const id = await createDraft(deps(), owner(), "KW", TYPE);
    expect((await saveStep(deps(), owner(), id, { step: "location", data: { point: kuwaitPin } })).draft.location.point).not.toBeNull();
    const moved = await saveStep(deps(), owner(), id, { step: "location", data: { country: "jo" } });
    expect(moved.fieldErrors.country).toBeUndefined();
    expect(moved.draft.countryCode.trim()).toBe("JO");
    expect(moved.draft.location.point).toBeNull();
    expect(moved.draft.location.areaPath).toEqual([]);
    // The pin and the country in one save: checked against the new country.
    const both = await saveStep(deps(), owner(), id, { step: "location", data: { country: "kw", point: kuwaitPin } });
    expect(both.draft.countryCode.trim()).toBe("KW");
    expect(both.draft.location.point).not.toBeNull();

    // Submitted and returned for changes (a phone is part of a submitted listing).
    const phone = await db("listings").whereNotNull("owner_phone_hash").first("owner_phone_encrypted", "owner_phone_hash");
    await updateTestListing(db, id, { status: "returned", status_reason: "Move the pin", ...phone });
    expect(await draftCountryChoice(db, owner(), id)).toBeNull();
    const fixed = await saveStep(deps(), owner(), id, { step: "location", data: { country: "jo" } });
    expect(fixed.fieldErrors.country).toBe("fixed");
    expect(await countryOf(id)).toBe("KW");
  });
});

describe("supervisors", () => {
  it("a supervisor (Jordan scope; Kuwait has none yet) does not create listings", async () => {
    await expect(createDraft(deps(), { id: ids.supAmman!, role: "supervisor" } as unknown as Lister, "KW", TYPE)).rejects.toMatchObject({ code: "forbidden" });
  });
});
