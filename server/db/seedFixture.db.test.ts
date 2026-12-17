import type { Knex } from "knex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { maskContacts } from "../../app/modules/listings/shared";
import { COMMISSION_TERMS_VERSION } from "../../app/modules/deals/shared";
import { seed } from "./seeds/01_dev_data";
import { distanceMeters } from "../modules/geo";
import { EXTRA_LISTINGS, loadFixture, tierFor, TIERS, TOWN_ANCHORS } from "./seeds/support/fixtureListings";
import { createTestDb } from "./test/testDb";
import { LISTING_ROWS_SQL, listingsTable } from "./test/listingSplit";

/**
 * The dev seed with the fixture listings (real areas + other governorates),
 * offline (placeholder photos). Every fixture listing goes through the
 * normal pipeline: area from the pin, approximate public point, supervisor
 * assignment, commission terms and rate.
 */

let db: Knex;
let started = 0;
let seconds = 0;
// The fixture file, then the listings for the types it has no rows for (SPEC §4.1), in insert order.
const fixture = [...loadFixture(), ...EXTRA_LISTINGS];

beforeAll(async () => {
  db = createTestDb();
  started = performance.now();
  await seed(db, { fixtureListings: true, photos: "placeholder" });
  seconds = (performance.now() - started) / 1000;
});
afterAll(async () => {
  await db.destroy();
});

/** The fixture listings are inserted after the 47 scenario listings (45, plus the returned and rejected examples of milestone 7b). */
const SCENARIO = 47;
const fixtureRows = () => listingsTable(db).where("id", ">", SCENARIO).orderBy("id");

describe("dev seed with the fixture listings", () => {
  it("keeps the 47 scenario listings and adds every fixture listing, published", async () => {
    expect(await listingsTable(db).where("id", "<=", SCENARIO).count({ n: "*" }).first()).toEqual({ n: String(SCENARIO) });
    const rows = await fixtureRows().select("status");
    expect(rows).toHaveLength(fixture.length);
    expect(rows.every((r) => r.status === "published")).toBe(true);
    // Offline seed: well under the time a download run takes.
    expect(seconds).toBeLessThan(120);
  });

  it("places every listing in its fixture area (pin → deepest area) with a public point 50–100 m away (its building's, for units)", async () => {
    const r = await db.raw<{ rows: Array<{ id: number; path: string; d: number; review: boolean }> }>(
      `WITH RECURSIVE up AS (
         SELECT p.id AS pid, a.id, a.parent_id, a.name_ar, 0 AS depth FROM (${LISTING_ROWS_SQL}) p JOIN admin_areas a ON a.id = p.admin_area_id WHERE p.id > ${SCENARIO}
         UNION ALL
         SELECT up.pid, a.id, a.parent_id, a.name_ar, up.depth + 1 FROM up JOIN admin_areas a ON a.id = up.parent_id)
       SELECT p.id, (SELECT string_agg(name_ar, ' / ' ORDER BY depth DESC) FROM up WHERE up.pid = p.id) AS path,
              coalesce(ST_Distance(g.anchor_point, g.display_point), ST_Distance(p.point, p.display_point)) AS d,
              EXISTS (SELECT 1 FROM listing_risk_flags f WHERE f.listing_id = p.id AND f.type = 'location_review') AS review
         FROM (${LISTING_ROWS_SQL}) p LEFT JOIN location_groups g ON g.id = p.location_group_id WHERE p.id > ${SCENARIO} ORDER BY p.id`,
    );
    expect(r.rows).toHaveLength(fixture.length);
    r.rows.forEach((row, i) => {
      // The pin's deepest area is the fixture area or below it.
      expect(`${row.path} /`.startsWith(`${fixture[i]!.area} /`), `${fixture[i]!.id}: ${row.path} vs ${fixture[i]!.area}`).toBe(true);
      expect(row.d).toBeGreaterThanOrEqual(49);
      expect(row.d).toBeLessThanOrEqual(101);
      expect(row.review).toBe(false);
    });
  });

  it("puts built-up listings near a town (land, farms and chalets within ~5 km), never across a whole district", async () => {
    const towns = [...Object.values(TOWN_ANCHORS).map(([lng, lat]) => ({ lng, lat })), ...fixture.filter((f) => f.place).map((f) => f.place!)];
    const rows = await db.raw<{ rows: Array<{ id: number; property_type: string; lng: number; lat: number; cell: boolean }> }>(
      `SELECT p.id, p.property_type, ST_X(p.point::geometry) AS lng, ST_Y(p.point::geometry) AS lat, (a.level = 'area') AS cell
         FROM (${LISTING_ROWS_SQL}) p JOIN admin_areas a ON a.id = p.admin_area_id`,
    );
    let checked = 0;
    for (const r of rows.rows.filter((x) => !x.cell)) {
      const nearest = Math.min(...towns.map((t) => distanceMeters(t, r)));
      const fixtureEntry = r.id > SCENARIO ? fixture[r.id - SCENARIO - 1] : undefined;
      const spread = r.property_type === "land" || ["farm", "chalet", "factory", "warehouse"].includes(fixtureEntry?.kind ?? "");
      expect(nearest, `listing ${r.id} (${r.property_type})`).toBeLessThanOrEqual(spread ? 5100 : 2600);
      checked++;
    }
    expect(checked).toBeGreaterThan(80);
  });

  it("gives every listing (scenario and fixture) 3–6 photos", async () => {
    const r = await db.raw<{ rows: Array<{ n: number }> }>(
      `SELECT (SELECT count(*)::int FROM property_images i WHERE i.listing_id = p.id) AS n FROM (${LISTING_ROWS_SQL}) p`,
    );
    expect(r.rows.every((x) => x.n >= 3 && x.n <= 6)).toBe(true);
  });

  it("assigns Amman listings to the Amman supervisor and the other 11 governorates to the regions supervisor", async () => {
    const sup = async (email: string) => (await db("users").where({ email }).first("id")).id as number;
    const [amman, regions] = [await sup("sup.amman@aqar.test"), await sup("sup.regions@aqar.test")];
    const rows = await fixtureRows().select("assigned_supervisor_id", "assigned_at");
    rows.forEach((row, i) => {
      expect(row.assigned_supervisor_id, fixture[i]!.id).toBe(fixture[i]!.area.startsWith("عمان / عمان") ? amman : regions);
      expect(row.assigned_at).not.toBeNull();
    });
  });

  it("goes through the submission pipeline: terms, rate, encrypted phone, prices, photos, clean text", async () => {
    const rows = await fixtureRows().select("*");
    for (const r of rows) {
      expect(r.commission_terms_version).toBe(COMMISSION_TERMS_VERSION);
      expect(Number(r.commission_rate)).toBe(0.01);
      expect(r.owner_phone_encrypted).not.toMatch(/\+962/);
      expect(r.location_precision).toBe("approximate");
      expect(r.price === null).toBe(r.listing_type === "exchange");
      expect(r.title_ar && r.title_en && r.description_ar && r.description_en).toBeTruthy();
      for (const t of [r.title_ar, r.title_en, r.description_ar, r.description_en]) expect(maskContacts(t)).toBe(t);
    }
    const photos = await db("property_images").where("listing_id", ">", SCENARIO).groupBy("listing_id").select("listing_id", db.raw("count(*)::int AS n"));
    expect(photos).toHaveLength(fixture.length);
    expect(photos.every((p: { n: number }) => p.n >= 3 && p.n <= 6)).toBe(true);
    expect(await db("price_history").where("listing_id", ">", SCENARIO).count({ n: "*" }).first()).toEqual({ n: String(fixture.length) });
  });

  it("prices sale listings by area tier: west Amman > middle > east Amman > other cities > rural (per m²)", async () => {
    const rows = await fixtureRows().select("listing_type", "property_type", "price", "area_sqm");
    const byTier = new Map<string, number[]>();
    rows.forEach((r, i) => {
      const f = fixture[i]!;
      if (r.listing_type !== "sale" || !["apartment", "house", "villa", "land"].includes(r.property_type)) return;
      // Normalise per kind, so the mix of kinds per tier does not decide the order.
      const base = { apartment: 1, house: 1, villa: 1.3, land: 0.35 }[r.property_type as "apartment"]!;
      const key = tierFor(f.area, f.place);
      byTier.set(key, [...(byTier.get(key) ?? []), Number(r.price) / Number(r.area_sqm) / base]);
    });
    const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
    const present = TIERS.filter((t) => (byTier.get(t)?.length ?? 0) >= 3);
    expect(present).toEqual(expect.arrayContaining(["amman_west", "city", "rural"]));
    const medians = present.map((t) => median(byTier.get(t)!));
    for (let i = 1; i < medians.length; i++) expect(medians[i]!, `${present[i]} < ${present[i - 1]}`).toBeLessThan(medians[i - 1]!);
  });
});
