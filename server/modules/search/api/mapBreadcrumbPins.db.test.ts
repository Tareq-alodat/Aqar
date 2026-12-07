import express from "express";
import type { Knex } from "knex";
import { RateLimiterMemory } from "rate-limiter-flexible";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { canReuse, countUnits, padBBox, pinsToDraw, roundBBox, searchBBoxAfterMove, type PointsCacheEntry } from "../../../../app/modules/search/components/pointsCache";
import type { PointFeature } from "../../../../app/modules/search/components/types";
import type { BBox } from "../../../../app/kernel/shared/geo";
import { seed, TEST_SEED } from "../../../db/seeds/01_dev_data";
import { createTestDb } from "../../../db/test/testDb";
import { createLimiters, type Limiters } from "../../../kernel/services/rateLimitService";
import { createApiRouter } from "../../../app/api";

/**
 * Map bugs (STEP 5): the breadcrumb at a point, the own rate limit of /areas/at, and pins drawn =
 * list total for the same search after a pan and a zoom-out with "search as I move" off — against
 * the real API and the client's own decisions (pointsCache.ts).
 */

let db: Knex;

function buildApp(limiters: Limiters = createLimiters()) {
  const a = express();
  a.use("/api/v1", createApiRouter({ isProduction: true, checkDatabase: vi.fn().mockResolvedValue("ok" as const), limiters, db }));
  return a;
}

const bboxParam = (b: BBox) => b.map((n) => n.toFixed(5)).join(",");

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
});
afterAll(async () => {
  await db.destroy();
});

describe("breadcrumb: GET /api/v1/areas/at", () => {
  it("lat 32.34148, lng 35.74696 is in Ajloun, at every zoom the governorates show", async () => {
    const app = buildApp();
    for (const z of [7, 9, 12, 15]) {
      const res = await request(app).get(`/api/v1/areas/at?country=JO&lng=35.74696&lat=32.34148&z=${z}`);
      expect(res.status).toBe(200);
      expect(res.body.path.map((a: { nameEn: string }) => a.nameEn)).toEqual(["Ajloun"]);
      expect(res.body.path[0]).toMatchObject({ level: "governorate", nameAr: "عجلون" });
    }
  });

  it("has its own rate limit, outside the general 100/min", async () => {
    const limiters = createLimiters();
    limiters.api = new RateLimiterMemory({ keyPrefix: `api_at_${Math.random()}`, points: 1, duration: 60 });
    limiters.areasAt = new RateLimiterMemory({ keyPrefix: `at_${Math.random()}`, points: 3, duration: 60 });
    const app = buildApp(limiters);
    const at = () => request(app).get("/api/v1/areas/at?country=JO&lng=35.74696&lat=32.34148&z=9");
    // Not counted in the general limit (1 point here): three map moves pass.
    for (let i = 0; i < 3; i++) expect((await at()).status).toBe(200);
    const limited = await at();
    expect(limited.status).toBe(429);
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
    // The general budget is untouched by those calls.
    expect((await request(app).get("/api/v1/areas/tree?country=JO")).status).toBe(200);
  });
});

describe("pins drawn = list total for the same search (search as I move off)", () => {
  const app = () => buildApp();
  async function fetchCache(box: BBox): Promise<PointsCacheEntry> {
    const padded = padBBox(box);
    const res = await request(app()).get(`/api/v1/map/points?country=JO&bbox=${bboxParam(padded)}`);
    expect(res.status).toBe(200);
    return { filtersKey: "", bbox: padded, truncated: res.body.truncated, features: res.body.features as PointFeature[] };
  }
  async function listTotal(box: BBox): Promise<number> {
    const res = await request(app()).get(`/api/v1/listings?country=JO&bbox=${bboxParam(box)}`);
    expect(res.status).toBe(200);
    return res.body.total as number;
  }

  it("after a pan and a zoom-out, then after 'Search this area'", async () => {
    // West Amman: the first search (the map's view, rounded like the request).
    let box = roundBBox([35.80123, 31.93456, 35.90789, 32.00321]);
    let cache = await fetchCache(box);
    expect(cache.truncated).toBe(false);
    const first = await listTotal(box);
    expect(first).toBeGreaterThan(0);
    expect(countUnits(pinsToDraw(cache, "view", box))).toBe(first);

    // Search as I move off: pan, then zoom out. The search keeps its box; the pins in the new view outside it are not drawn.
    const panned: BBox = [35.85, 31.95, 35.96, 32.02];
    const zoomedOut: BBox = [35.6, 31.8, 36.2, 32.15];
    for (const moved of [panned, zoomedOut]) {
      box = searchBBoxAfterMove(box, moved, false)!;
      expect(countUnits(pinsToDraw(cache, "view", box))).toBe(first);
      expect(await listTotal(box)).toBe(first);
    }

    // "Search this area" on the zoomed-out view: outside the cache, so the pins are refetched; they agree again.
    box = roundBBox(zoomedOut);
    expect(canReuse(cache, "", box)).toBe(false);
    cache = await fetchCache(box);
    const wider = await listTotal(box);
    expect(wider).toBeGreaterThan(first);
    expect(countUnits(pinsToDraw(cache, "view", box))).toBe(wider);
  });
});
