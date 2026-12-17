import type { Knex } from "knex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { truncateForDev } from "../kernel";
import { createTestDb } from "./test/testDb";
import { seed, TEST_SEED } from "./seeds/01_dev_data";
import { MARKET_CODES, seedMarketListings } from "./seeds/support/marketListings";
import { listingsTable } from "./test/listingSplit";

/** The test markets of the dev seed (SEED_MARKETS, SPEC §17): boundaries, listings, local currency. A few listings each. */

let db: Knex;
const PER_MARKET = 40;
const ids: Record<string, number[]> = {};

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  const owners = (await db("users").where({ role: "owner" }).orderBy("id").pluck("id")) as number[];
  const agents = (await db("users").where({ role: "agent" }).orderBy("id").pluck("id")) as number[];
  const { requireSecrets } = await import("../kernel/env");
  let n = 0;
  for (const code of MARKET_CODES) {
    ids[code] = await seedMarketListings(db, code, { owners, agents, secrets: requireSecrets(), phone: () => `079000${5000 + ++n}` }, PER_MARKET);
  }
});
afterAll(async () => {
  // The cascade empties the listings too; later files seed their own data.
  await truncateForDev(db, ["admin_areas"]);
  await db.destroy();
});

describe("test markets (SEED_MARKETS)", () => {
  it("are supported, inactive countries with their currencies (the seed itself does not activate them)", async () => {
    const rows = await db("countries").whereIn("code", ["KW", "EG", "DE"]).orderBy("code").select("code", "currency", "currency_decimals", "phone_prefix", "is_active");
    expect(rows.map((r) => [r.code, r.currency, r.currency_decimals, r.phone_prefix, r.is_active])).toEqual([
      ["DE", "EUR", 2, "+49", false],
      ["EG", "EGP", 2, "+20", false],
      ["KW", "KWD", 3, "+965", false],
    ]);
  });

  it("imports two levels of generated boundaries, every town under its governorate or state", async () => {
    const levels = await db("admin_areas")
      .whereIn("country_code", ["KW", "EG", "DE"])
      .where({ is_active: true })
      .groupBy("country_code", "level")
      .select("country_code", "level", db.raw("count(*)::int AS n"), db.raw("count(parent_id)::int AS with_parent"), db.raw("bool_and(source = 'generated') AS generated"));
    const by = Object.fromEntries(levels.map((l) => [`${l.country_code}.${l.level}`, l]));
    expect(by["KW.governorate"]).toMatchObject({ n: 6, with_parent: 0, generated: true });
    expect(by["KW.area"]).toMatchObject({ n: 47, with_parent: 47, generated: true });
    expect(by["EG.governorate"]).toMatchObject({ n: 27, with_parent: 0 });
    expect(by["EG.city"].n).toBe(by["EG.city"].with_parent);
    expect(by["DE.state"]).toMatchObject({ n: 16, with_parent: 0 });
    expect(by["DE.city"]).toMatchObject({ n: 58, with_parent: 58 });
    const berlin = await db("admin_areas as c").join("admin_areas as p", "p.id", "c.parent_id").where({ "c.country_code": "DE", "c.name_en": "Berlin", "c.level": "city" }).first("p.name_en");
    expect(berlin?.name_en).toBe("Berlin");
  });

  it("adds published listings in the country's currency, placed in its areas, approximate", async () => {
    for (const code of MARKET_CODES) {
      const rows = await listingsTable(db, "p")
        .leftJoin("admin_areas as a", "a.id", "p.admin_area_id")
        .whereIn("p.id", ids[code]!)
        .select("p.currency", "p.status", "p.location_precision", "a.country_code as area_country", "p.listing_type", "p.price", "p.rent_period");
      expect(rows).toHaveLength(PER_MARKET);
      const currency = { KW: "KWD", EG: "EGP", DE: "EUR" }[code];
      for (const r of rows) {
        expect(r).toMatchObject({ currency, status: "published", location_precision: "approximate", area_country: code });
        if (r.listing_type === "exchange") expect(r.price).toBeNull();
        else expect(Number(r.price)).toBeGreaterThan(0);
        if (r.listing_type === "rent") expect(r.rent_period).not.toBe("yearly");
      }
    }
  });

  it("has no exchange listings in Germany", async () => {
    expect(await listingsTable(db).whereIn("id", ids.DE!).where({ listing_type: "exchange" }).count({ n: "*" }).first()).toMatchObject({ n: "0" });
  });

  it("is deterministic", async () => {
    const first = await listingsTable(db).whereIn("id", ids.KW!).orderBy("id").select("title_en", "price");
    await db("property_images").whereIn("listing_id", ids.KW!).del();
    await db("price_history").whereIn("listing_id", ids.KW!).del();
    const owners = (await db("users").where({ role: "owner" }).orderBy("id").pluck("id")) as number[];
    const agents = (await db("users").where({ role: "agent" }).orderBy("id").pluck("id")) as number[];
    const { requireSecrets } = await import("../kernel/env");
    let n = 0;
    const again = await seedMarketListings(db, "KW", { owners, agents, secrets: requireSecrets(), phone: () => `079000${6000 + ++n}` }, PER_MARKET);
    const second = await listingsTable(db).whereIn("id", again).orderBy("id").select("title_en", "price");
    expect(second).toEqual(first);
  });
});
