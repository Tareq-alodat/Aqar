import { randomBytes } from "node:crypto";
import express from "express";
import type { Knex } from "knex";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { seed, TEST_SEED } from "../../../db/seeds/01_dev_data";
import { createTestDb } from "../../../db/test/testDb";
import { createApiRouter } from "../../../app/api";
import { createLimiters } from "../../../kernel/services/rateLimitService";
import { clearActiveCountriesCache } from "../../../kernel/services/countryService";
import { insertTestListing, listingsTable, propertyOfListing, updateTestListing } from "../../../db/test/listingSplit";
import { LOCATION_PRIVACY, syncLocationGroup } from "./buildingService";
import { destination, distanceMeters, type LngLat } from "../../geo";

/**
 * Buildings (SPEC §4.3, §5.4): units in one building share one location group and one public point; the map
 * shows one feature per building with 2+ matching units; /map/groups/:id lists its units; nothing public ever
 * carries the true point or the building's anchor.
 */
let db: Knex;
let app: express.Express;
let owner: number;
// A quiet corner of Amman (Khalda) far from the seed's scenario listings' pins is not guaranteed, so every test
// uses its own base point, a few hundred metres apart, and its own price band to tell its listings apart.
const BASE: LngLat = { lng: 35.8451, lat: 31.9862 };
let slot = 0;
const nextBase = () => destination(BASE, 0, 1000 + 600 * slot++);

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  clearActiveCountriesCache();
  owner = (await db("users").where({ email: "owner1@aqar.test" }).first("id")).id;
  app = express();
  app.use(
    "/api/v1",
    createApiRouter({
      isProduction: true,
      checkDatabase: vi.fn().mockResolvedValue("ok" as const),
      limiters: createLimiters(),
      db,
      views: { secret: randomBytes(32), secure: false },
    }),
  );
});
afterAll(async () => {
  await db.destroy();
});

interface Unit {
  type?: string;
  listing?: "sale" | "rent" | "exchange";
  price?: number | null;
  period?: "monthly" | "yearly" | null;
  floor?: number | null;
  status?: "published" | "draft" | "pending";
  country?: string;
  parcel?: string;
}

const POINT = "ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography";

/** A listing at `point`, then put in its building (as the wizard does). */
async function listing(point: LngLat, u: Unit = {}): Promise<number> {
  const listingType = u.listing ?? "sale";
  // With its listing in one transaction: the snapshot trigger's row references the listing (OR-0b).
  const row = await db.transaction(async (db) =>
    insertTestListing(db, {
      owner_id: owner,
      country_code: u.country ?? "JO",
      title_ar: "وحدة اختبار",
      property_type: u.type ?? "apartment",
      listing_type: listingType,
      rent_period: listingType === "rent" ? (u.period ?? "monthly") : null,
      price: u.price === undefined ? 100_000 : u.price,
      floor_number: u.floor ?? null,
      area_sqm: 100,
      bedrooms: 2,
      point: db.raw(POINT, [point.lng, point.lat]),
      display_point: db.raw(POINT, [point.lng, point.lat]),
      location_precision: "approximate",
      address: JSON.stringify({}),
      owner_phone_encrypted: "x",
      owner_phone_hash: `h-${Math.random()}`,
      status: u.status ?? "published",
      published_at: (u.status ?? "published") === "published" ? db.fn.now() : null,
    }),
  );
  if (u.parcel) {
    await db("property_identifiers").insert({
      property_id: row.property_id,
      country_code: u.country ?? "JO",
      scheme: "jo_land_parcel",
      value: u.parcel,
      value_normalized: u.parcel,
    });
  }
  await syncLocationGroup(db, row.property_id);
  return row.id;
}

const groupOf = async (id: number): Promise<string | null> => (await listingsTable(db).where({ id }).first("location_group_id")).location_group_id;
const publicPoint = async (id: number): Promise<LngLat> =>
  (await db.raw("SELECT ST_X(display_point::geometry) AS lng, ST_Y(display_point::geometry) AS lat FROM properties WHERE id = (SELECT property_id FROM listings WHERE id = ?)", [id])).rows[0];
const truePoint = async (id: number): Promise<LngLat> => (await db.raw("SELECT ST_X(point::geometry) AS lng, ST_Y(point::geometry) AS lat FROM properties WHERE id = (SELECT property_id FROM listings WHERE id = ?)", [id])).rows[0];
const groupPoints = async (gid: string) =>
  (
    await db.raw(
      "SELECT ST_X(anchor_point::geometry) AS ax, ST_Y(anchor_point::geometry) AS ay, ST_X(display_point::geometry) AS dx, ST_Y(display_point::geometry) AS dy FROM location_groups WHERE id = ?",
      [gid],
    )
  ).rows[0] as { ax: number; ay: number; dx: number; dy: number };

/** A bbox of ±400 m around a point, for /map/points. */
const bboxAround = (p: LngLat) => {
  const sw = destination(destination(p, Math.PI, 400), (3 * Math.PI) / 2, 400);
  const ne = destination(destination(p, 0, 400), Math.PI / 2, 400);
  return `${sw.lng},${sw.lat},${ne.lng},${ne.lat}`;
};

describe("which units form a building", () => {
  it("the same parcel with different unit numbers → the same building, even far apart", async () => {
    const p = nextBase();
    const a = await listing(p, { parcel: "017900900000042/3" });
    const b = await listing(destination(p, 1, 80), { parcel: "017900900000042/7" });
    expect(await groupOf(a)).not.toBeNull();
    expect(await groupOf(b)).toBe(await groupOf(a));
  });

  it("within 15 m → the same building; 16 m apart → different", async () => {
    const p = nextBase();
    const a = await listing(p);
    const near = await listing(destination(p, 0.5, LOCATION_PRIVACY.sameBuildingMaxM - 1));
    const far = await listing(destination(p, 0.5, LOCATION_PRIVACY.sameBuildingMaxM + 1));
    expect(await groupOf(near)).toBe(await groupOf(a));
    expect(await groupOf(far)).not.toBe(await groupOf(a));
  });

  it("different countries never merge", async () => {
    const p = nextBase();
    const jo = await listing(p, { status: "draft" });
    const sa = await listing(destination(p, 0, 2), { status: "draft", country: "SA" });
    expect(await groupOf(sa)).not.toBeNull();
    expect(await groupOf(sa)).not.toBe(await groupOf(jo));
  });

  it("non-unit types are never grouped", async () => {
    const p = nextBase();
    await listing(p);
    const villa = await listing(destination(p, 0, 3), { type: "villa" });
    const land = await listing(destination(p, 0, 3), { type: "land", listing: "sale" });
    expect(await groupOf(villa)).toBeNull();
    expect(await groupOf(land)).toBeNull();
  });
});

describe("public points", () => {
  it("a building's public point is 50–100 m from its first unit, shared by every unit, and never changes", async () => {
    const p = nextBase();
    const a = await listing(p);
    const gid = (await groupOf(a))!;
    const before = await groupPoints(gid);
    const d = distanceMeters({ lng: before.ax, lat: before.ay }, { lng: before.dx, lat: before.dy });
    expect(d).toBeGreaterThanOrEqual(LOCATION_PRIVACY.offset.minM - 0.5);
    expect(d).toBeLessThanOrEqual(LOCATION_PRIVACY.offset.maxM + 0.5);
    const b = await listing(destination(p, 2, 5));
    await syncLocationGroup(db, await propertyOfListing(db, a));
    await syncLocationGroup(db, await propertyOfListing(db, b));
    expect(await groupPoints(gid)).toEqual(before);
    for (const id of [a, b]) expect(await publicPoint(id)).toEqual({ lng: before.dx, lat: before.dy });
  });

  it("every new building's public point is 50–100 m from its anchor (20 buildings)", async () => {
    // Saved through the wizard step below; here the building offset is checked for 20 fresh buildings.
    for (let i = 0; i < 20; i++) {
      const id = await listing(destination(nextBase(), 0, 0));
      const g = await groupPoints((await groupOf(id))!);
      const d = distanceMeters({ lng: g.ax, lat: g.ay }, { lng: g.dx, lat: g.dy });
      expect(d).toBeGreaterThanOrEqual(49.5);
      expect(d).toBeLessThanOrEqual(100.5);
    }
  });

  it("a unit that moves to another building leaves its group; a unit retyped to a villa leaves with its own point", async () => {
    const p = nextBase();
    const a = await listing(p);
    const b = await listing(destination(p, 0, 4));
    const gid = (await groupOf(a))!;
    expect(await groupOf(b)).toBe(gid);
    // b moves 300 m away: a new building.
    const moved = destination(p, 0, 300);
    await updateTestListing(db, b, { point: db.raw(POINT, [moved.lng, moved.lat]) });
    await syncLocationGroup(db, await propertyOfListing(db, b));
    expect(await groupOf(b)).not.toBe(gid);
    // a is retyped to a villa: no building, a public point of its own 50–100 m from its true point.
    await updateTestListing(db, a, { property_type: "villa", floor_number: null });
    await syncLocationGroup(db, await propertyOfListing(db, a));
    expect(await groupOf(a)).toBeNull();
    const d = distanceMeters(await truePoint(a), await publicPoint(a));
    expect(d).toBeGreaterThanOrEqual(49.5);
    expect(d).toBeLessThanOrEqual(100.5);
    // The group stays (never deleted).
    expect(await db("location_groups").where({ id: gid }).first("id")).toBeTruthy();
  });
});

describe("GET /api/v1/map/points with buildings", () => {
  it("one feature per building: matching count and min price under the filters; a single match is a normal feature", async () => {
    const p = nextBase();
    const ids = [
      await listing(p, { listing: "sale", price: 85_000, floor: 1 }),
      await listing(destination(p, 1, 3), { listing: "rent", price: 450, floor: 2 }),
      await listing(destination(p, 2, 3), { listing: "rent", price: 520, floor: 4, period: "monthly" }),
    ];
    const gid = (await groupOf(ids[0]!))!;
    const bbox = bboxAround(p);

    const all = await request(app).get(`/api/v1/map/points?country=JO&bbox=${bbox}`);
    expect(all.status).toBe(200);
    const building = all.body.features.find((f: { properties: { group_id?: string; count?: number } }) => f.properties.group_id === gid && f.properties.count);
    expect(building.properties).toEqual({
      group_id: gid,
      count: 3,
      unit_types: ["apartment"],
      listing_types: ["rent", "sale"],
      // Mixed sale and rent: "from" is the lowest sale price, never a monthly rent.
      min_price: 85_000,
      currency: "JOD",
      rent_period: null,
    });
    expect(building.id).toBeUndefined();
    // The units themselves are not separate features.
    for (const id of ids) expect(all.body.features.some((f: { id?: number }) => f.id === id)).toBe(false);

    const rent = await request(app).get(`/api/v1/map/points?country=JO&bbox=${bbox}&type=rent`);
    const rentBuilding = rent.body.features.find((f: { properties: { group_id?: string } }) => f.properties.group_id === gid);
    expect(rentBuilding.properties).toMatchObject({ count: 2, min_price: 450, listing_types: ["rent"], rent_period: "monthly" });

    const sale = await request(app).get(`/api/v1/map/points?country=JO&bbox=${bbox}&type=sale`);
    const single = sale.body.features.find((f: { properties: { group_id?: string } }) => f.properties.group_id === gid);
    expect(single.id).toBe(ids[0]);
    expect(single.properties).toEqual({ id: ids[0], price: 85_000, currency: "JOD", listing_type: "sale", rent_period: null, property_type: "apartment", group_id: gid });
  });

  it("the list shows one card for the building, counted as its units", async () => {
    const p = nextBase();
    await listing(p, { price: 61_000 });
    await listing(destination(p, 1, 3), { price: 60_000 });
    const bbox = bboxAround(p);
    const res = await request(app).get(`/api/v1/listings?country=JO&bbox=${bbox}&minPrice=59000&maxPrice=62000&sort=price_asc`);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(res.body.cards).toBe(1);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0].price).toBe(60_000);
    expect(res.body.items[0].building).toMatchObject({ count: 2, minPrice: 60_000, unitTypes: ["apartment"] });
  });
});

describe("GET /api/v1/map/groups/:groupId", () => {
  it("matching published units only, by floor (unknown last) then price, paged above 20", async () => {
    const p = nextBase();
    const floors = [3, 0, null, 1];
    const ids: number[] = [];
    for (const [i, floor] of floors.entries()) ids.push(await listing(destination(p, i, 2), { floor, price: 70_000 + i }));
    await listing(destination(p, 0, 1), { floor: 2, status: "pending" });
    const gid = (await groupOf(ids[0]!))!;

    const res = await request(app).get(`/api/v1/map/groups/${gid}?lang=en`);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(4);
    expect(res.body.units.map((u: { floorNumber: number | null }) => u.floorNumber)).toEqual([0, 1, 3, null]);
    expect(Object.keys(res.body.units[0]).sort()).toEqual(
      ["areaSqm", "bathrooms", "bedrooms", "currency", "floorNumber", "id", "listingType", "price", "propertyType", "rentPeriod", "slug", "thumbnailUrl"].sort(),
    );
    const filtered = await request(app).get(`/api/v1/map/groups/${gid}?lang=en&maxPrice=70001`);
    expect(filtered.body.total).toBe(2);

    for (let i = 0; i < 20; i++) await listing(destination(p, i, 3), { floor: 10 + i, price: 75_000 });
    const page2 = await request(app).get(`/api/v1/map/groups/${gid}?lang=en&page=2`);
    expect(page2.body.total).toBe(24);
    expect(page2.body.units).toHaveLength(4);
  });

  it("404 for a building without a published unit, an unknown id, or not a uuid", async () => {
    const draft = await listing(nextBase(), { status: "draft" });
    expect((await request(app).get(`/api/v1/map/groups/${(await groupOf(draft))!}`)).status).toBe(404);
    expect((await request(app).get("/api/v1/map/groups/00000000-0000-4000-8000-000000000000")).status).toBe(404);
    expect((await request(app).get("/api/v1/map/groups/abc")).status).toBe(404);
  });
});

describe("the listing page: other units in this building", () => {
  it("at most 6 other units, this one excluded, with the total", async () => {
    const p = nextBase();
    const ids: number[] = [];
    for (let i = 0; i < 8; i++) ids.push(await listing(destination(p, i, 2), { floor: i }));
    const res = await request(app).get(`/api/v1/listings/${ids[0]}?lang=ar`);
    expect(res.status).toBe(200);
    expect(res.body.listing.building.total).toBe(7);
    expect(res.body.listing.building.units).toHaveLength(6);
    expect(res.body.listing.building.units.some((u: { id: number }) => u.id === ids[0])).toBe(false);
  });
});

describe("privacy", () => {
  it("no public endpoint returns the anchor or the true point", async () => {
    const p = nextBase();
    const a = await listing(p);
    await listing(destination(p, 1, 3));
    const gid = (await groupOf(a))!;
    const g = await groupPoints(gid);
    const t = await truePoint(a);
    const bodies = [
      (await request(app).get(`/api/v1/map/points?country=JO&bbox=${bboxAround(p)}`)).text,
      (await request(app).get(`/api/v1/map/groups/${gid}`)).text,
      (await request(app).get(`/api/v1/listings/${a}`)).text,
      (await request(app).get(`/api/v1/listings?country=JO&bbox=${bboxAround(p)}`)).text,
    ];
    for (const body of bodies) {
      expect(body).not.toMatch(/anchor/i);
      for (const v of [g.ax, g.ay, t.lng, t.lat]) expect(body).not.toContain(Number(v).toFixed(5));
    }
  });
});
