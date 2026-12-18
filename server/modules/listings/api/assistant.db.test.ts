import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import type { Knex } from "knex";
import { RateLimiterMemory } from "rate-limiter-flexible";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEV_PASSWORD, seed, TEST_SEED } from "../../../db/seeds/01_dev_data";
import { createTestDb } from "../../../db/test/testDb";
import { requireSecrets } from "../../../kernel/env";
import { createAuthCookies } from "../../../kernel/services/authCookies";
import { createAuthService } from "../../../kernel/services/authService";
import { createLimiters } from "../../../kernel/services/rateLimitService";
import { LocalDiskStorage } from "../../../kernel/services/storageService";
import { createApiRouter } from "../../../app/api";
import type { AssistantConfig } from "../assistant/config";
import type { ExtractionProvider, ExtractionRequest, RawFact } from "../assistant/provider";
import { assistantStatus } from "../services/assistantService";

/**
 * Listing assistant, listing intake phase 2 (SPEC §37.3, §37.3a): the extract endpoint (contact details masked
 * before the provider, only checked suggestions back, nothing saved), the daily limit and the monthly cost cap
 * counted from the database, the "assistant filled" marks, and the flag off (the platform works and the endpoint
 * and save step act as if absent).
 */

let db: Knex;
let app: express.Express;
let appOff: express.Express;
const uploadDir = mkdtempSync(path.join(tmpdir(), "aqar-assistant-"));
const SECRETS = { jwtSecret: randomBytes(32), refreshTokenSecret: randomBytes(32) };

const CONFIG: AssistantConfig = { provider: "anthropic", model: "test-model", apiKey: "k", dailyLimit: 3, monthlyCapUsd: 5, priceInputPerMTok: 1, priceOutputPerMTok: 5 };
const sent: ExtractionRequest[] = [];
let nextFacts: RawFact[] = [];
let failNext = false;
const provider: ExtractionProvider = {
  name: "anthropic",
  async extract(req) {
    sent.push(req);
    if (failNext) {
      failNext = false;
      throw new Error("network down");
    }
    return { facts: nextFacts, outcome: "ok", usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0 } };
  },
};

function buildApp(config: AssistantConfig | null) {
  const limiters = createLimiters();
  limiters.api = new RateLimiterMemory({ keyPrefix: "api_assist", points: 1_000_000, duration: 60 });
  limiters.authIp = new RateLimiterMemory({ keyPrefix: "auth_ip_assist", points: 1_000_000, duration: 60 });
  const auth = createAuthService({ db, secrets: SECRETS, limiters, phoneSecrets: () => requireSecrets() });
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
      submission: { db, storage: new LocalDiskStorage(uploadDir), phoneSecrets: () => requireSecrets(), submissionsPerDay: 100, intakeEnabled: true, assistant: { config, provider } },
    }),
  );
  return a;
}

async function login(email: string): Promise<string> {
  const res = await request(app).post("/api/v1/auth/login").send({ email, password: DEV_PASSWORD });
  expect(res.status).toBe(200);
  return ((res.headers["set-cookie"] as unknown as string[]) ?? []).map((c) => c.split(";")[0]).join("; ");
}

let owner: string;
let agent: string;
let ownerId: number;

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  app = buildApp(CONFIG);
  appOff = buildApp(null);
  owner = await login("owner1@aqar.test");
  agent = await login("agent2@aqar.test");
  ownerId = (await db("users").where({ email: "owner1@aqar.test" }).first("id")).id;
});
beforeEach(async () => {
  await db("listing_assistant_runs").del();
  sent.length = 0;
  nextFacts = [];
});
afterAll(async () => {
  await db.destroy();
  rmSync(uploadDir, { recursive: true, force: true });
});

const api = (cookie: string, target: express.Express = app) => ({
  create: (body: object) => request(target).post("/api/v1/my/listings").set("Cookie", cookie).send({ country: "jo", ...body }),
  get: (id: number) => request(target).get(`/api/v1/my/listings/${id}`).set("Cookie", cookie),
  patch: (id: number, step: string, data: object) => request(target).patch(`/api/v1/my/listings/${id}`).set("Cookie", cookie).send({ step, data }),
  extract: (id: number, text: string) => request(target).post(`/api/v1/my/listings/${id}/assistant/extract`).set("Cookie", cookie).send({ text }),
});

async function draft(cookie = owner, target = app): Promise<number> {
  const res = await api(cookie, target).create({ propertyType: "apartment", listingType: "sale", rentPeriod: null });
  expect(res.status).toBe(201);
  return res.body.id as number;
}

const AD = "شقة للبيع ٣ غرف نوم، السعر 85,000 قابل للتفاوض. للاتصال 0791234567 أو واتساب. معفى من رسوم التسجيل";

describe("extracting from a pasted ad", () => {
  it("masks contact details before the provider and returns checked suggestions only, saving nothing", async () => {
    const id = await draft();
    nextFacts = [
      { field: "bedrooms", value: "3", quote: "٣ غرف نوم" },
      { field: "price", value: "85000", quote: "السعر 85,000" },
      { field: "priceState", value: "negotiable", quote: "قابل للتفاوض" },
      { field: "registrationFeeExempt", value: "true", quote: "معفى من رسوم التسجيل" },
      { field: "bathrooms", value: "2", quote: "2 حمام" }, // not in the ad: dropped
    ];
    const res = await api(owner).extract(id, AD);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body.proposals).toEqual([
      { field: "bedrooms", step: "details", value: 3, quote: "٣ غرف نوم" },
      { field: "price", step: "ownership", value: 85000, quote: "السعر 85,000" },
      { field: "priceState", step: "ownership", value: "negotiable", quote: "قابل للتفاوض" },
      { field: "registrationFeeExempt", step: "ownership", value: true, quote: "معفى من رسوم التسجيل" },
    ]);
    expect(res.body.dropped).toBe(1);
    expect(res.body.remainingToday).toBe(2);

    // Only the masked ad and the listing's type went to the provider: no phone, no lister.
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).not.toContain("0791234567");
    expect(sent[0]!.text).not.toMatch(/واتساب/);
    expect(Object.keys(sent[0]!).sort()).toEqual(["currency", "fields", "listingType", "propertyType", "text"]);
    expect(sent[0]!.fields).not.toContain("landZoning");
    expect(sent[0]!.fields).not.toContain("finishes.homeSystemsQualityIndex");

    // Nothing filled until the lister confirms.
    const view = (await api(owner).get(id)).body.draft;
    expect(view.details.bedrooms).toBeNull();
    expect(view.details.price).toBeNull();

    // The run is counted with its cost; the text and values are not stored.
    const runs = await db("listing_assistant_runs").select("*");
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ user_id: ownerId, listing_id: id, provider: "anthropic", model: "test-model", outcome: "ok", input_tokens: 1000, output_tokens: 200, proposed_count: 4, dropped_count: 1 });
    expect(Number(runs[0].cost_usd)).toBeCloseTo(0.002);
  });

  it("is the lister's own editable draft only", async () => {
    const id = await draft();
    expect((await api(agent).extract(id, AD)).status).toBe(404);
    expect((await request(app).post(`/api/v1/my/listings/${id}/assistant/extract`).send({ text: AD })).status).toBe(401);
    expect((await api(owner).extract(id, "short")).status).toBe(400);
    expect((await api(owner).extract(id, "x".repeat(5001))).status).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it("stops at the daily limit, counted from the database, with when to retry", async () => {
    const id = await draft(agent);
    for (let i = 0; i < 3; i++) expect((await api(agent).extract(id, AD)).status).toBe(200);
    const res = await api(agent).extract(id, AD);
    expect(res.status).toBe(429);
    expect(res.body.error).toBe("assistant_daily_limit");
    expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
    expect(sent).toHaveLength(3);
  });

  it("does not count a failed provider call towards the limit", async () => {
    const id = await draft(agent);
    failNext = true;
    const res = await api(agent).extract(id, AD);
    expect(res.status).toBe(502);
    expect(res.body.error).toBe("assistant_failed");
    expect(await db("listing_assistant_runs").where({ outcome: "error" }).count({ n: "*" }).first()).toEqual({ n: "1" });
    expect((await api(agent).extract(id, AD)).body.remainingToday).toBe(2);
  });

  it("switches off when the monthly cost cap is reached (SPEC §37)", async () => {
    const id = await draft();
    await db("listing_assistant_runs").insert({ user_id: ownerId, provider: "anthropic", model: "m", outcome: "ok", cost_usd: 5 });
    const res = await api(owner).extract(id, AD);
    expect(res.status).toBe(404);
    expect(await assistantStatus({ db, config: CONFIG }, { id: ownerId, role: "owner" })).toBeNull();
    expect(sent).toHaveLength(0);
  });
});

describe("the assistant-filled marks", () => {
  it("marks confirmed fields while they hold the confirmed value; a manual edit clears the mark", async () => {
    const id = await draft();
    const a = api(owner);
    // Confirming = saving the value through the ordinary steps (same checks), then the marks.
    await a.patch(id, "details", { bedrooms: 3, price: 85000 });
    await a.patch(id, "intake", { priceState: "negotiable" });
    const res = await a.patch(id, "assistant", { filled: { bedrooms: 3, price: 85000, priceState: "negotiable", landZoning: "residential_a", made_up: 1 } });
    expect(res.status).toBe(200);
    // Not this type's field, not a catalog field: dropped.
    expect(res.body.draft.assistantFilled).toEqual({ bedrooms: 3, price: 85000, priceState: "negotiable" });

    const edited = await a.patch(id, "details", { bedrooms: 4 });
    expect(edited.body.draft.assistantFilled).toEqual({ price: 85000, priceState: "negotiable" });
  });

  it("refuses a value the details step refuses, whoever proposed it", async () => {
    const id = await draft();
    const res = await api(owner).patch(id, "details", { bedrooms: 51 });
    expect(res.status).toBe(400);
  });
});

describe("with the assistant off", () => {
  it("the platform works, and the endpoint and save step act as if absent", async () => {
    const id = await draft(owner, appOff);
    const off = api(owner, appOff);
    expect((await off.extract(id, AD)).status).toBe(404);
    expect((await off.patch(id, "assistant", { filled: { bedrooms: 3 } })).status).toBe(400);
    expect((await off.patch(id, "details", { bedrooms: 3, price: 85000 })).status).toBe(200);
    expect((await off.get(id)).body.draft.assistantFilled).toEqual({});
    expect(await assistantStatus({ db, config: null }, { id: ownerId, role: "owner" })).toBeNull();
    expect(sent).toHaveLength(0);
  });
});
