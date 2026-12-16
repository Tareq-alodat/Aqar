import express from "express";
import type { Knex } from "knex";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { countInView, padBBox } from "../../../../app/modules/search/components/pointsCache";
import type { BBox } from "../../../../app/kernel/shared/geo";
import { encodePolygon } from "../../../../app/modules/search/shared";
import { seed, TEST_SEED } from "../../../db/seeds/01_dev_data";
import { createTestDb } from "../../../db/test/testDb";
import { clearOutlineCache } from "../../geo";
import { clearActiveCountriesCache } from "../../../kernel/services/countryService";
import { loadMapPage } from "../../../../app/modules/search/mapSearch.server";
import { createLimiters } from "../../../kernel/services/rateLimitService";
import { createApiRouter } from "../../../app/api";
import { syncListings } from "../../../db/test/listingCopy";

const JORDAN = "34.9,29.1,39.4,33.4";

type Feature = { id?: number; geometry: { coordinates: [number, number] }; properties: Record<string, unknown> & { count?: number; group_id?: string } };
/** Listings a points response stands for: a building feature counts its matching units (SPEC §5.4). */
const unitCount = (fs: Feature[]) => fs.reduce((n, f) => n + (f.properties.count ?? 1), 0);
/** The listings behind the features: a building feature expands to its matching units (/map/groups with the same search). */
async function unitFeatures(fs: Feature[], qs: string): Promise<Array<{ id: number; properties: Record<string, unknown> }>> {
  const out: Array<{ id: number; properties: Record<string, unknown> }> = [];
  for (const f of fs) {
    if (!f.properties.count) {
      out.push({ id: f.id!, properties: f.properties });
      continue;
    }
    const res = await request(app).get(`/api/v1/map/groups/${f.properties.group_id}?${qs}&lang=en`);
    expect(res.status, `${qs}: ${JSON.stringify(res.body)}`).toBe(200);
    const units = res.body.units as Array<Record<string, unknown>>;
    for (const u of units) out.push({ id: u.id as number, properties: { listing_type: u.listingType, property_type: u.propertyType, price: u.price } });
  }
  return out;
}
let db: Knex;
let app: express.Express;

function buildApp() {
  const a = express();
  a.use(
    "/api/v1",
    createApiRouter({ isProduction: true, checkDatabase: vi.fn().mockResolvedValue("ok" as const), limiters: createLimiters(), db, views: { secret: Buffer.alloc(32, 1), secure: false } }),
  );
  return a;
}

const area = (level: string, nameAr: string) => db("admin_areas").where({ country_code: "JO", level, name_ar: nameAr }).first();
const centroid = async (id: number) =>
  (await db.raw("SELECT ST_X(centroid::geometry) AS lng, ST_Y(centroid::geometry) AS lat FROM admin_areas WHERE id = ?", [id])).rows[0] as {
    lng: number;
    lat: number;
  };
const outlineRing = async (id: number): Promise<Array<[number, number]>> => {
  const r = await db.raw("SELECT ST_AsGeoJSON(ST_ExteriorRing(ST_GeometryN(boundary::geometry, 1)), 6) AS g FROM admin_areas WHERE id = ?", [id]);
  return JSON.parse(r.rows[0].g).coordinates;
};

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  clearOutlineCache();
  app = buildApp();
});
afterAll(async () => {
  await db.destroy();
});

describe("GET /api/v1/map/points", () => {
  it("returns only published listings, with allow-listed properties", async () => {
    const res = await request(app).get(`/api/v1/map/points?country=JO&bbox=${JORDAN}`);
    expect(res.status).toBe(200);
    const published = await db("properties").where({ status: "published" }).count({ n: "*" }).first();
    // A building (2+ units, SPEC §4.3) is one feature counting its units.
    expect(unitCount(res.body.features)).toBe(Number(published!.n));
    expect(res.body.features.some((f: Feature) => f.properties.count)).toBe(true);
    expect(res.body.truncated).toBe(false);
    for (const f of res.body.features) {
      if (f.properties.count) {
        expect(Object.keys(f.properties).sort()).toEqual(["count", "currency", "group_id", "listing_types", "min_price", "rent_period", "unit_types"]);
        continue;
      }
      // A unit carries its building's id (SPEC §4.3); nothing else is added.
      const keys = Object.keys(f.properties).filter((k) => k !== "group_id").sort();
      expect(keys).toEqual(["currency", "id", "listing_type", "price", "property_type", "rent_period"]);
    }
  });

  it("uses display_point, never the true point", async () => {
    const res = await request(app).get(`/api/v1/map/points?country=JO&bbox=${JORDAN}`);
    const rows = await db("properties")
      .where({ status: "published", location_precision: "approximate" })
      .select("id", "location_group_id", db.raw("ST_X(display_point::geometry) AS dx"), db.raw("ST_X(point::geometry) AS px"));
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      // A listing's own feature, or its building's (the building's point is its units' public point).
      const f = res.body.features.find((x: Feature) => x.id === r.id) ?? res.body.features.find((x: Feature) => x.properties.count && x.properties.group_id === r.location_group_id);
      expect(f.geometry.coordinates[0]).toBeCloseTo(Number(r.dx), 6);
      expect(Math.abs(f.geometry.coordinates[0] - Number(r.px))).toBeGreaterThan(1e-7);
    }
  });

  it("applies filters", async () => {
    const get = async (qs: string) => unitFeatures((await request(app).get(`/api/v1/map/points?country=JO&bbox=${JORDAN}&${qs}`)).body.features, qs);
    const ids = (fs: Array<{ id: number }>) => fs.map((f) => f.id);

    for (const f of await get("type=rent")) expect(f.properties.listing_type).toBe("rent");
    for (const f of await get("pt=land&type=sale")) expect(f.properties).toMatchObject({ property_type: "land", listing_type: "sale" });
    for (const f of await get("g=commercial")) expect(["shop", "office", "clinic", "showroom", "warehouse", "commercial_building", "mixed_use_building", "hotel"]).toContain(f.properties.property_type);
    // Old links: cat=land is pt=land.
    expect(ids(await get("cat=land"))).toEqual(ids(await get("pt=land")));

    const priced = await get("minPrice=100000&maxPrice=200000");
    for (const f of priced) expect(f.properties.price).toBeGreaterThanOrEqual(100000);
    for (const f of priced) expect(f.properties.price).toBeLessThanOrEqual(200000);

    const fivePlus = ids(await get("beds=5"));
    const rows = await db("properties").whereIn("id", fivePlus).pluck("bedrooms");
    for (const b of rows) expect(b).toBeGreaterThanOrEqual(5);

    const pool = ids(await get("amen=pool,parking"));
    for (const r of await db("properties").whereIn("id", pool).select("pool", "parking")) expect(r).toEqual({ pool: true, parking: true });

    const amman = await area("city", "عمان");
    const inAmman = ids(await get(`area=${amman.id}`));
    expect(inAmman.length).toBeGreaterThan(0);
    const outside = await db("properties as p")
      .whereIn("p.id", inAmman)
      .whereRaw(
        "NOT EXISTS (WITH RECURSIVE up AS (SELECT id, parent_id FROM admin_areas WHERE id = p.admin_area_id UNION ALL SELECT a.id, a.parent_id FROM admin_areas a JOIN up ON a.id = up.parent_id) SELECT 1 FROM up WHERE id = ?)",
        [amman.id],
      )
      .count({ n: "*" })
      .first();
    expect(Number(outside!.n)).toBe(0);
  });

  it("refuses bad input", async () => {
    expect((await request(app).get("/api/v1/map/points?country=JO")).body).toEqual({ error: "invalid_input", fields: ["bbox"] });
    expect((await request(app).get(`/api/v1/map/points?country=SA&bbox=${JORDAN}`)).status).toBe(400);
    expect((await request(app).get("/api/v1/map/points?country=JO&bbox=36,32,35,31")).status).toBe(400);
    const bad = await request(app).get(`/api/v1/map/points?country=JO&bbox=${JORDAN}&type=castle&beds=x`);
    expect(bad.body.fields.sort()).toEqual(["beds", "type"]);
    expect((await request(app).get(`/api/v1/map/points?country=JO&bbox=${JORDAN}&type=sale&type=rent`)).status).toBe(400);
  });
});

describe("POST /api/v1/map/points (draw to search)", () => {
  it("returns only listings inside the polygon", async () => {
    const abdoun = await area("area", "عبدون");
    const ring = await outlineRing(abdoun.id);
    const res = await request(app)
      .post("/api/v1/map/points")
      .send({ country: "JO", polygon: { type: "Polygon", coordinates: [ring] }, filters: {} });
    expect(res.status).toBe(200);
    expect(res.body.features.length).toBeGreaterThan(0);
    const inside = await db.raw(
      `SELECT count(*)::int AS n FROM properties p, admin_areas a
        WHERE a.id = ? AND p.status = 'published' AND ST_Covers(a.boundary, p.display_point)`,
      [abdoun.id],
    );
    expect(res.body.features.length).toBe(inside.rows[0].n);
  });

  it("refuses a self-intersecting polygon and malformed bodies", async () => {
    const bowtie = [[35.8, 31.9], [35.9, 32.0], [35.9, 31.9], [35.8, 32.0], [35.8, 31.9]];
    const res = await request(app).post("/api/v1/map/points").send({ country: "JO", polygon: { type: "Polygon", coordinates: [bowtie] } });
    expect(res.status).toBe(400);
    expect(res.body.fields).toEqual(["poly"]);
    expect((await request(app).post("/api/v1/map/points").send({ country: "JO" })).status).toBe(400);
    const open = [[35.8, 31.9], [35.9, 32.0], [35.9, 31.9], [35.85, 31.8]];
    expect((await request(app).post("/api/v1/map/points").send({ country: "JO", polygon: { type: "Polygon", coordinates: [open] } })).status).toBe(400);
  });
});

describe("GET /api/v1/listings", () => {
  it("pages result cards with a total matching the map", async () => {
    const features = (await request(app).get(`/api/v1/map/points?country=JO&bbox=${JORDAN}`)).body.features as Feature[];
    const p1 = await request(app).get(`/api/v1/listings?country=JO&bbox=${JORDAN}&lang=ar`);
    expect(p1.status).toBe(200);
    // total counts listings (units); cards count the cards over all pages: a building is one card (SPEC §5.4).
    expect(p1.body).toMatchObject({ total: unitCount(features), cards: features.length, page: 1, pageSize: 20 });
    expect(p1.body.items).toHaveLength(20);
    const p2 = await request(app).get(`/api/v1/listings?country=JO&bbox=${JORDAN}&page=2`);
    expect(p2.body.items).toHaveLength(features.length - 20);
    expect(Object.keys(p1.body.items.find((i: { building?: unknown }) => !i.building)).sort()).toEqual(
      ["areaName", "areaSqm", "bathrooms", "bedrooms", "currency", "id", "listingType", "price", "priceDrop", "propertyType", "publishedAt", "rentPeriod", "slug", "thumbnailUrl", "title"].sort(),
    );
    expect(JSON.stringify(p1.body)).not.toMatch(/phone|"point"|address|identifier/i);
  });

  it("sorts by price with listings without a price last", async () => {
    const res = await request(app).get(`/api/v1/listings?country=JO&bbox=${JORDAN}&sort=price_asc&page=1`);
    const prices = res.body.items.map((i: { price: number | null }) => i.price).filter((p: number | null) => p !== null);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
    const desc = await request(app).get(`/api/v1/listings?country=JO&bbox=${JORDAN}&sort=price_desc`);
    expect(desc.body.items[0].price).toBeGreaterThanOrEqual(desc.body.items[1].price);
  });

  it("gives titles and area names in the requested language, falling back to Arabic", async () => {
    const all = async (lang: string) => {
      const out = [];
      for (let page = 1; page <= 3; page++) {
        out.push(...(await request(app).get(`/api/v1/listings?country=JO&bbox=${JORDAN}&lang=${lang}&page=${page}`)).body.items);
      }
      return out as Array<{ id: number; title: string; areaName: string }>;
    };
    const en = await all("en");
    const arOnly = await db("properties").where({ status: "published" }).whereNull("title_en").pluck("id");
    expect(arOnly.length).toBeGreaterThan(0);
    for (const item of en) {
      if (arOnly.includes(item.id)) expect(item.title).toMatch(/[؀-ۿ]/);
      else expect(item.title).toMatch(/^[A-Za-z]/);
    }
    expect(en.some((i) => i.areaName === "Abdoun")).toBe(true);
  });

  it("accepts a polygon in the query (poly=)", async () => {
    const abdoun = await area("area", "عبدون");
    const poly = encodeURIComponent(encodePolygon(await outlineRing(abdoun.id)));
    const res = await request(app).get(`/api/v1/listings?country=JO&poly=${poly}`);
    expect(res.status).toBe(200);
    expect(res.body.total).toBeGreaterThan(0);
    for (const i of res.body.items) expect(i.areaName).toBe("عبدون");
  });
});

describe("price per m² and price change (SPEC §5.7)", () => {
  type Item = { id: number; price: number | null; areaSqm: number | null; publishedAt: string | null; priceDrop: { pct: number; at: string } | null };
  const all = async (qs: string): Promise<Item[]> => {
    const out: Item[] = [];
    for (let page = 1; ; page++) {
      const res = await request(app).get(`/api/v1/listings?country=JO&bbox=${JORDAN}&${qs}&page=${page}`);
      expect(res.status, qs).toBe(200);
      out.push(...res.body.items);
      if (res.body.items.length < res.body.pageSize) return out;
    }
  };

  it("price per m²: only listings with an area, inside the range", async () => {
    const items = await all("ppm2Min=300&ppm2Max=1500");
    expect(items.length).toBeGreaterThan(0);
    for (const i of items) {
      expect(i.areaSqm, `${i.id}`).toBeGreaterThan(0);
      const ppm2 = i.price! / i.areaSqm!;
      expect(ppm2).toBeGreaterThanOrEqual(300);
      expect(ppm2).toBeLessThanOrEqual(1500);
    }
    // A reversed range is read in order.
    expect((await all("ppm2Min=1500&ppm2Max=300")).map((i) => i.id).sort()).toEqual(items.map((i) => i.id).sort());
  });

  it("price reduced: the latest change was a drop of 2 % or more within the period; the card says by how much and when", async () => {
    const reduced = await all("pc=reduced");
    expect(reduced.length).toBeGreaterThan(0);
    for (const i of reduced) {
      expect(i.priceDrop, `${i.id}`).not.toBeNull();
      expect(i.priceDrop!.pct).toBeGreaterThanOrEqual(2);
      expect(Number.isNaN(Date.parse(i.priceDrop!.at))).toBe(false);
    }
    // Every card with a recent drop is in the filter, and every other card has none (seeded drops are all recent).
    const everything = await all("");
    expect(everything.filter((i) => i.priceDrop).map((i) => i.id).sort()).toEqual(reduced.map((i) => i.id).sort());
    expect(everything.every((i) => i.publishedAt === null || !Number.isNaN(Date.parse(i.publishedAt)))).toBe(true);
  });

  it("a drop older than the period leaves the filter but keeps the tag; a later rise or a drop under 2 % removes both", async () => {
    const [target] = await all("pc=reduced");
    const id = target!.id;
    const history = await db("price_history").where({ property_id: id }).orderBy([{ column: "changed_at", order: "desc" }, { column: "id", order: "desc" }]);
    const latest = history[0] as { id: number; changed_at: Date };
    const listing = (await db("properties").where({ id }).first("price", "currency")) as { price: string; currency: string };
    try {
      await db("price_history").where({ id: latest.id }).update({ changed_at: db.raw("now() - interval '40 days'") });
      await db("price_history").whereIn("id", history.slice(1).map((h: { id: number }) => h.id)).update({ changed_at: db.raw("now() - interval '60 days'") });
      expect((await all("pc=reduced")).some((i) => i.id === id)).toBe(false);
      expect((await all("pc=reduced&pcDays=90")).some((i) => i.id === id)).toBe(true);
      expect((await all("")).find((i) => i.id === id)!.priceDrop).not.toBeNull();

      // The price goes back up: no tag, not "reduced".
      const raised = Math.round(Number(listing.price) * 1.1);
      const [rise] = await db("price_history").insert({ property_id: id, price: raised, currency: listing.currency.trim() }).returning("id");
      await db("properties").where({ id }).update({ price: raised });
      await syncListings(db, [id]);
      expect((await all("")).find((i) => i.id === id)!.priceDrop).toBeNull();
      expect((await all("pc=reduced&pcDays=90")).some((i) => i.id === id)).toBe(false);

      // A drop of 1 % is not a reduction.
      const small = Math.round(raised * 0.99);
      const [drop] = await db("price_history").insert({ property_id: id, price: small, currency: listing.currency.trim() }).returning("id");
      await db("properties").where({ id }).update({ price: small });
      await syncListings(db, [id]);
      expect((await all("")).find((i) => i.id === id)!.priceDrop).toBeNull();
      expect((await all("pc=reduced")).some((i) => i.id === id)).toBe(false);
      await db("price_history").whereIn("id", [rise.id ?? rise, drop.id ?? drop]).delete();
    } finally {
      await db("properties").where({ id }).update({ price: listing.price });
      await syncListings(db, [id]);
      for (const h of history as Array<{ id: number; changed_at: Date }>) await db("price_history").where({ id: h.id }).update({ changed_at: h.changed_at });
    }
  });

  it("the price-change filter never changes the order", async () => {
    const reduced = new Set((await all("pc=reduced")).map((i) => i.id));
    const ordered = (await all("")).map((i) => i.id).filter((id) => reduced.has(id));
    expect((await all("pc=reduced")).map((i) => i.id)).toEqual(ordered);
  });
});

describe("building cards rank like single listings (SPEC §5.4, §14.4)", () => {
  // A building is placed by its most recently published matching unit, exactly like a single listing: no bonus
  // for having many units, so size never turns into prominence.
  it("under 'newest', every card is placed by its newest unit's published_at", async () => {
    const cards: Array<{ id: number; building?: { groupId: string; count: number } }> = [];
    for (let page = 1; page <= 3; page++) {
      const res = await request(app).get(`/api/v1/listings?country=JO&bbox=${JORDAN}&sort=newest&page=${page}`);
      cards.push(...res.body.items);
    }
    expect(cards.some((c) => c.building)).toBe(true);
    const published = new Map<number, number>(
      (await db("properties").whereIn("id", cards.map((c) => c.id)).select("id", "published_at")).map((r: { id: number; published_at: Date }) => [r.id, r.published_at.getTime()]),
    );
    for (const c of cards.filter((x) => x.building)) {
      // The card stands at its newest unit (not its cheapest, not the one with a photo).
      const units = (await request(app).get(`/api/v1/map/groups/${c.building!.groupId}?country=JO&lang=en`)).body.units as Array<{ id: number }>;
      const newest = await db("properties").whereIn("id", units.map((u) => u.id)).max({ at: "published_at" }).first();
      expect(published.get(c.id), `building ${c.building!.groupId} sits at its newest unit`).toBe((newest as { at: Date }).at.getTime());
    }
    // Together, buildings and single listings are one sequence, newest first.
    const times = cards.map((c) => published.get(c.id)!);
    expect(times).toEqual([...times].sort((a, b) => b - a));
  });

  it("the number of units gives no head start: a newer single listing precedes an older building", async () => {
    const res = await request(app).get(`/api/v1/listings?country=JO&bbox=${JORDAN}&sort=newest&page=1`);
    const items = res.body.items as Array<{ id: number; building?: { count: number } }>;
    const rows = await db("properties").whereIn("id", items.map((i) => i.id)).select("id", "published_at");
    const at = new Map<number, number>(rows.map((r: { id: number; published_at: Date }) => [r.id, r.published_at.getTime()]));
    items.forEach((it, i) => {
      for (const later of items.slice(i + 1)) expect(at.get(it.id)!, `card ${it.id} (units: ${it.building?.count ?? 1}) before ${later.id}`).toBeGreaterThanOrEqual(at.get(later.id)!);
    });
  });
});

describe("/api/v1/areas", () => {
  it("lists jump-to areas and the zoom of each level", async () => {
    const res = await request(app).get("/api/v1/areas/tree?country=JO");
    expect(res.status).toBe(200);
    expect(res.body.levels).toEqual([
      { level: "governorate", position: 1, minZoom: 6 },
      { level: "city", position: 2, minZoom: 9 },
      { level: "area", position: 3, minZoom: 12 },
    ]);
    const byLevel = (l: string) => res.body.areas.filter((a: { level: string }) => a.level === l);
    expect(byLevel("governorate")).toHaveLength(12);
    expect(byLevel("city")).toHaveLength(4);
    for (const a of res.body.areas) expect(a.bbox[0]).toBeLessThan(a.bbox[2]);
  });

  it("serves simplified outlines with label points", async () => {
    const res = await request(app).get("/api/v1/areas/outlines?country=JO&level=area");
    expect(res.status).toBe(200);
    expect(res.body.features.length).toBeGreaterThanOrEqual(140);
    const f = res.body.features[0];
    expect(f.properties).toMatchObject({ level: "area" });
    expect(f.properties.label).toHaveLength(2);
    expect(["Polygon", "MultiPolygon"]).toContain(f.geometry.type);
    expect(res.headers["cache-control"]).toMatch(/max-age/);
    expect((await request(app).get("/api/v1/areas/outlines?country=JO&level=block")).status).toBe(404);
  });

  it("gives the address path at a point for the zoom level", async () => {
    const abdoun = await area("area", "عبدون");
    const c = await centroid(abdoun.id);
    const at = async (z: number) =>
      ((await request(app).get(`/api/v1/areas/at?country=JO&lng=${c.lng}&lat=${c.lat}&z=${z}`)).body.path as Array<{ nameEn: string; level: string }>).map(
        (p) => `${p.level}:${p.nameEn}`,
      );
    expect(await at(13)).toEqual(["governorate:Amman", "city:Amman", "area:Abdoun"]);
    expect(await at(10)).toEqual(["governorate:Amman", "city:Amman"]);
    expect(await at(7)).toEqual(["governorate:Amman"]);
    expect(await at(4)).toEqual([]);
  });
});

describe("selected-area filter (area=, SPEC §5.2)", () => {
  it("excludes a listing inside the area's bounding box but outside the area (the Zarqa/east Amman bug)", async () => {
    const zarqa = await area("governorate", "الزرقاء");
    const ammanGov = (await db("admin_areas").where({ id: (await area("city", "عمان")).id }).first("parent_id")).parent_id as number;
    const box = (await db.raw("SELECT ST_XMin(g) AS a, ST_YMin(g) AS b, ST_XMax(g) AS c, ST_YMax(g) AS d FROM (SELECT boundary::geometry AS g FROM admin_areas WHERE id = ?) s", [zarqa.id]))
      .rows[0] as { a: number; b: number; c: number; d: number };
    const bbox = [box.a, box.b, box.c, box.d].map((n) => n.toFixed(5)).join(",");
    // A point in Amman governorate inside Zarqa's bounding box.
    const outside = (
      await db.raw(
        `SELECT ST_X(p) AS lng, ST_Y(p) AS lat, ST_Covers(z.boundary, p::geography) AS in_zarqa
           FROM admin_areas z, admin_areas a,
                LATERAL (SELECT ST_PointOnSurface(ST_Intersection(a.boundary::geometry, ST_Envelope(z.boundary::geometry))) AS p) s
          WHERE z.id = ? AND a.id = ?`,
        [zarqa.id, ammanGov],
      )
    ).rows[0] as { lng: number; lat: number; in_zarqa: boolean };
    expect(outside.in_zarqa).toBe(false);

    const listing = await db("properties").where({ status: "published" }).orderBy("id").first("id", "admin_area_id", "point", "display_point");
    const pt = db.raw("ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography", [outside.lng, outside.lat]);
    await db("properties").where({ id: listing.id }).update({ admin_area_id: ammanGov, point: pt, display_point: pt });
    await syncListings(db, [listing.id]);
    try {
      const ids = async (extra: string) =>
        ((await request(app).get(`/api/v1/map/points?country=JO&bbox=${bbox}${extra}`)).body.features as Array<{ id: number }>).map((f) => f.id);
      expect(await ids("")).toContain(listing.id);
      const inArea = await ids(`&area=${zarqa.id}`);
      expect(inArea).not.toContain(listing.id);
      expect(inArea.length).toBeGreaterThan(0);
      // Every result is in Zarqa or below it.
      const under = await db.raw(
        `WITH RECURSIVE d AS (SELECT id FROM admin_areas WHERE id = ? UNION ALL SELECT a.id FROM admin_areas a JOIN d ON a.parent_id = d.id)
         SELECT p.id FROM properties p WHERE p.id = ANY(?) AND p.admin_area_id NOT IN (SELECT id FROM d)`,
        [zarqa.id, inArea],
      );
      expect(under.rows).toEqual([]);
      // The list and its count agree with the pins.
      const list = await request(app).get(`/api/v1/listings?country=JO&bbox=${bbox}&area=${zarqa.id}`);
      expect(list.body.total).toBe(inArea.length);
      expect(list.body.items.map((i: { id: number }) => i.id)).not.toContain(listing.id);
    } finally {
      await db("properties").where({ id: listing.id }).update({ admin_area_id: listing.admin_area_id, point: listing.point, display_point: listing.display_point });
      await syncListings(db, [listing.id]);
    }
  });

  it("the jump tree lists the top level (governorates) first, so the dropdowns show governorates", async () => {
    const res = await request(app).get("/api/v1/areas/tree?country=JO");
    const levels = (res.body.areas as Array<{ level: string }>).map((a) => a.level);
    const firstCity = levels.indexOf("city");
    expect(levels[0]).toBe("governorate");
    expect(levels.slice(firstCity).every((l) => l === "city")).toBe(true);
    expect(levels.filter((l) => l === "governorate")).toHaveLength(12);
  });

  it("GET /areas/:id gives the area with its ancestors, root first", async () => {
    const zarqa = await area("governorate", "الزرقاء");
    const amman = await area("city", "عمان");
    const abdoun = await area("area", "عبدون");
    const gov = await request(app).get(`/api/v1/areas/${zarqa.id}?country=JO`);
    expect(gov.status).toBe(200);
    expect(gov.body.path.map((a: { id: number }) => a.id)).toEqual([zarqa.id]);
    const deep = await request(app).get(`/api/v1/areas/${abdoun.id}?country=JO`);
    expect(deep.body.path.map((a: { level: string }) => a.level)).toEqual(["governorate", "city", "area"]);
    expect(deep.body.path[1].id).toBe(amman.id);
    expect(Object.keys(deep.body.path[2]).sort()).toEqual(["bbox", "id", "level", "nameAr", "nameEn", "parentId"]);
    expect((await request(app).get("/api/v1/areas/999999?country=JO")).status).toBe(404);
    expect((await request(app).get(`/api/v1/areas/${zarqa.id}?country=KW`)).status).toBe(400);
    expect((await request(app).get("/api/v1/areas/abc?country=JO")).status).toBe(400);
    // Routes registered before it still win.
    expect((await request(app).get("/api/v1/areas/suggest?country=JO&q=عبدون")).body.items.length).toBeGreaterThan(0);
  });
});

describe("pins and list agree for the same search (map/list sync)", () => {
  it("the points count equals the cards total for every search state", async () => {
    const zarqa = await area("governorate", "الزرقاء");
    const amman = await area("city", "عمان");
    const states = [
      `bbox=${JORDAN}`,
      "bbox=35.80,31.90,35.95,32.02",
      "bbox=34.95,29.45,35.10,29.60",
      `bbox=${JORDAN}&type=sale`,
      `bbox=${JORDAN}&type=rent&pt=apartment`,
      "bbox=35.80,31.90,35.95,32.02&minPrice=50000&maxPrice=400000",
      `bbox=${JORDAN}&beds=2,3`,
      `bbox=${JORDAN}&area=${zarqa.id}`,
      `bbox=35.80,31.90,35.95,32.02&area=${amman.id}&pt=villa`,
      "q=%D8%B9%D8%A8%D8%AF%D9%88%D9%86",
      "q=apartment&bbox=35.80,31.90,35.95,32.02&in=view",
      "near=35.87,31.95&radius=5",
      `bbox=${JORDAN}&pc=reduced`,
      `bbox=${JORDAN}&pc=reduced&pcDays=7`,
      `bbox=${JORDAN}&ppm2Min=300&ppm2Max=1500`,
    ];
    for (const st of states) {
      const points = await request(app).get(`/api/v1/map/points?country=JO&${st}`);
      const list = await request(app).get(`/api/v1/listings?country=JO&${st}`);
      expect(points.status, st).toBe(200);
      expect(list.status, st).toBe(200);
      expect(points.body.truncated).toBe(false);
      expect(unitCount(points.body.features), st).toBe(list.body.total);
    }
    // A drawn polygon: POST points vs poly= in the list.
    const abdoun = await area("area", "عبدون");
    const ring = await outlineRing(abdoun.id);
    const poly = encodePolygon(ring);
    const points = await request(app).post("/api/v1/map/points").send({ country: "JO", polygon: { type: "Polygon", coordinates: [ring] }, filters: {} });
    expect(points.status).toBe(200);
    const list = await request(app).get(`/api/v1/listings?country=JO&poly=${encodeURIComponent(poly)}`);
    expect(unitCount(points.body.features)).toBe(list.body.total);
  });
});

describe("map view = a flat lng/lat rectangle (dev hydration fix)", () => {
  it("the list total equals the pins the client counts in the view, also near the edges of a wide view", async () => {
    // Country zoom. A geography envelope has great-circle edges that bow north, so a listing just
    // north of the view's top edge was in the list but not among the pins counted in the view.
    const view: BBox = [34.85591, 31.346, 36.96529, 32.5578];
    const edge = { lng: 35.91, lat: 32.5585 };
    const geodesic = await db.raw(
      "SELECT ST_Intersects(ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography, ST_MakeEnvelope(?, ?, ?, ?, 4326)::geography) AS hit",
      [edge.lng, edge.lat, ...view],
    );
    expect(geodesic.rows[0].hit).toBe(true); // the case that used to disagree
    const listing = await db("properties").where({ status: "published" }).orderBy("id").first("id", db.raw("ST_AsText(display_point::geometry) AS wkt"));
    await db("properties").where({ id: listing.id }).update({ display_point: db.raw("ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography", [edge.lng, edge.lat]) });
    await syncListings(db, [listing.id]);
    try {
      const padded = padBBox(view);
      const points = await request(app).get(`/api/v1/map/points?country=JO&bbox=${padded.join(",")}`);
      const list = await request(app).get(`/api/v1/listings?country=JO&bbox=${view.join(",")}`);
      expect(points.status).toBe(200);
      expect(points.body.features.some((f: { id: number }) => f.id === listing.id)).toBe(true);
      expect(list.body.total).toBe(countInView(points.body.features, view));
    } finally {
      await db("properties").where({ id: listing.id }).update({ display_point: db.raw("ST_GeomFromText(?, 4326)::geography", [listing.wkt]) });
      await syncListings(db, [listing.id]);
    }
  });
});

describe("rate limits", () => {
  it("gives /map/points its own 60/min, not counted in the general 100/min", async () => {
    const fresh = buildApp();
    for (let i = 0; i < 60; i++) expect((await request(fresh).get(`/api/v1/map/points?country=JO&bbox=${JORDAN}`)).status).toBe(200);
    const limited = await request(fresh).get(`/api/v1/map/points?country=JO&bbox=${JORDAN}`);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
    // The 61 points requests did not use the general budget.
    for (let i = 0; i < 100; i++) expect((await request(fresh).get("/api/v1/health")).status).toBe(200);
    expect((await request(fresh).get("/api/v1/health")).status).toBe(429);
  });
});

describe("near me across countries (SPEC §5.6)", () => {
  // Kuwait City (the bug report's location) and Irbid's centre.
  const KUWAIT = { lng: 48.039, lat: 29.34 };
  const nearQ = (p: { lng: number; lat: number }) => `near=${p.lng},${p.lat}&radius=2`;
  const loaderContext = () => ({ services: { db } }) as unknown as Parameters<typeof loadMapPage>[0];
  const load = (country: "jo" | "kw", query: string) => loadMapPage(loaderContext(), new Request(`http://localhost/ar/${country}/map?${query}`), country, "ar");

  it("refuses near outside every active country (API) and names no country", async () => {
    for (const path of ["/api/v1/map/points", "/api/v1/listings"]) {
      const res = await request(app).get(`${path}?country=JO&${nearQ(KUWAIT)}`);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: "near_outside_country", country: null });
    }
    const at = await request(app).get(`/api/v1/countries/at?lng=${KUWAIT.lng}&lat=${KUWAIT.lat}`);
    expect(at.status).toBe(200);
    expect(at.body).toEqual({ country: null });
    expect(at.headers["cache-control"]).toBe("private, no-store");
  });

  it("accepts near inside the country", async () => {
    const irbid = await centroid((await area("governorate", "إربد"))!.id);
    const res = await request(app).get(`/api/v1/listings?country=JO&${nearQ(irbid)}`);
    expect(res.status).toBe(200);
    expect((await request(app).get(`/api/v1/countries/at?lng=${irbid.lng}&lat=${irbid.lat}`)).body).toEqual({ country: "jo" });
  });

  it("a shared link with near outside every active country: no near, and the message with the active countries", async () => {
    const page = await load("jo", `area=14&${nearQ(KUWAIT)}`);
    // Area and near together: the area wins, near was never applied, so there is nothing to refuse.
    expect(page.nearUnavailable).toBe(false);
    const alone = await load("jo", nearQ(KUWAIT));
    expect(alone.nearUnavailable).toBe(true);
    expect(alone.activeCountries.map((c) => c.slug)).toEqual(["jo"]);
    expect(alone.activeCountries[0]).toMatchObject({ nameAr: "الأردن", nameEn: "Jordan" });
  });

  it("an inactive country's map page is a 404", async () => {
    const error = await loadMapPage(loaderContext(), new Request("http://localhost/ar/sa/map"), "sa", "ar").catch((e: unknown) => e);
    expect((error as { init?: { status?: number } }).init?.status).toBe(404);
  });

  it("an inactive country's map is refused by the API", async () => {
    const res = await request(app).get(`/api/v1/listings?country=KW&bbox=47,28,49,30`);
    expect(res.status).toBe(400);
    expect(res.body.fields).toEqual(["country"]);
  });

  describe("with a second active country", () => {
    beforeAll(async () => {
      await db("countries").where({ code: "KW" }).update({ is_active: true });
      await db("admin_areas")
        .insert({
          country_code: "KW",
          level: "governorate",
          name_ar: "العاصمة",
          name_en: "Capital",
          slug: "test-capital",
          source: "manual",
          boundary: db.raw("ST_GeogFromText('MULTIPOLYGON(((47.8 29.2, 48.2 29.2, 48.2 29.5, 47.8 29.5, 47.8 29.2)))')"),
          centroid: db.raw("ST_GeogFromText('POINT(48.0 29.35)')"),
        });
      clearActiveCountriesCache();
    });
    afterAll(async () => {
      await db("admin_areas").where({ country_code: "KW" }).delete();
      await db("countries").where({ code: "KW" }).update({ is_active: false });
      clearActiveCountriesCache();
    });

    it("the API names the active country the location is in, and accepts it on that country's map", async () => {
      const refused = await request(app).get(`/api/v1/map/points?country=JO&${nearQ(KUWAIT)}`);
      expect(refused.status).toBe(400);
      expect(refused.body).toEqual({ error: "near_outside_country", country: "kw" });
      expect((await request(app).get(`/api/v1/countries/at?lng=${KUWAIT.lng}&lat=${KUWAIT.lat}`)).body).toEqual({ country: "kw" });
      const there = await request(app).get(`/api/v1/listings?country=KW&${nearQ(KUWAIT)}`);
      expect(there.status).toBe(200);
      expect(there.body.total).toBe(0);
    });

    it("counts a location within 5 km of an area's centre as inside, like a listing pin", async () => {
      // A small area whose outline the location is outside of (~2.8 km from its centre), and one ~10 km away.
      await db("admin_areas").insert({
        country_code: "KW",
        level: "governorate",
        name_ar: "صغيرة",
        name_en: "Small",
        slug: "test-small",
        source: "manual",
        boundary: db.raw("ST_GeogFromText('MULTIPOLYGON(((47.5 29.0, 47.51 29.0, 47.51 29.01, 47.5 29.01, 47.5 29.0)))')"),
        centroid: db.raw("ST_GeogFromText('POINT(47.505 29.005)')"),
      });
      expect((await request(app).get(`/api/v1/countries/at?lng=47.505&lat=29.03`)).body).toEqual({ country: "kw" });
      expect((await request(app).get(`/api/v1/countries/at?lng=47.505&lat=29.1`)).body).toEqual({ country: null });
    });

    it("a shared link switches to that country's map, keeping the language, near and the listing type", async () => {
      const error = await load("jo", `lat=31.9&lng=35.9&z=12&type=rent&pt=apartment&minPrice=100&${nearQ(KUWAIT)}`).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Response);
      const res = error as Response;
      expect(res.status).toBe(302);
      expect(res.headers.get("Location")).toBe("/ar/kw/map?type=rent&pt=apartment&near=48.039%2C29.34");
      const page = await load("kw", nearQ(KUWAIT));
      expect(page.nearUnavailable).toBe(false);
      expect(page.activeCountries.map((c) => c.slug)).toEqual(["jo", "kw"]);
    });
  });
});
