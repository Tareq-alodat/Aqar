import type { Knex } from "knex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runParity } from "../../scripts/listings/parityCli";
import { seed, TEST_SEED } from "./seeds/01_dev_data";
import { createTestDb } from "./test/testDb";

/** `npm run listings:parity` (alias `listings:contract`) against a seeded database: the contract check (SPEC §40.1a, OR-0c PR 4). */
let db: Knex;
beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
});
afterAll(async () => {
  await db.destroy();
});

const run = async (argv: string[]) => {
  const lines: string[] = [];
  const code = await runParity(db, argv, (l) => lines.push(l));
  return { code, text: lines.join("\n") };
};

describe("npm run listings:parity (the listings contract check)", () => {
  it("exits 0 on the seed, where no listing id is also its property's id", async () => {
    const r = await run([]);
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/^listings contract OK: (\d+) properties, \1 listings, 0 listing\/property problems; listing_id checked on 11 tables$/);
    expect(await db("listings").whereRaw("id = property_id").count({ n: "*" }).first()).toEqual({ n: "0" });
    const json = JSON.parse((await run(["--json"])).text);
    // The fields the staging timer's status file and the "System status" card read.
    expect(json).toMatchObject({ check: "listings_contract", ok: true, listingMismatches: 0, listingIds: [] });
    expect(typeof json.properties).toBe("number");
    expect(typeof json.listings).toBe("number");
    expect(typeof json.checkedAt).toBe("string");
  });

  it("exits 1 on a row whose listing_id names a listing of another property", async () => {
    const image = await db("price_history").orderBy("id").first("id", "listing_id");
    const other = (await db("listings").whereNot({ id: image.listing_id }).orderBy("id").first("id")).id as number;
    try {
      await db("price_history").where({ id: image.id }).update({ listing_id: other });
      const r = await run(["--json"]);
      expect(r.code).toBe(1);
      const json = JSON.parse(r.text);
      expect(json.ok).toBe(false);
      expect(json.listingIds).toEqual([{ table: "price_history", rows: 1 }]);
      expect((await run([])).text).toContain("price_history: 1 rows with a missing listing_id or one of another property");
    } finally {
      await db("price_history").where({ id: image.id }).update({ listing_id: image.listing_id });
    }
    expect((await run([])).code).toBe(0);
  });

  it("finds a property without a listing", async () => {
    const [p] = await db("properties").insert({ country_code: "JO", property_type: "apartment" }).returning("id");
    try {
      const r = await run(["--limit", "10"]);
      expect(r.code).toBe(1);
      expect(r.text).toContain(`property ${p.id} has no listing`);
    } finally {
      await db("properties").where({ id: p.id }).delete();
    }
  });

  it("finds an offer value written to a new property (with the freeze trigger off) and a disabled freeze trigger", async () => {
    const l = await db("listings").orderBy("id").first("id", "property_id", "price");
    try {
      await db.raw("ALTER TABLE properties DISABLE TRIGGER properties_offer_frozen");
      await db("properties").where({ id: l.property_id }).update({ price: 1 });
      const r = await run([]);
      expect(r.code).toBe(1);
      expect(r.text).toContain("properties_offer_frozen trigger is disabled");
      expect(r.text).toContain(`property ${l.property_id} has offer values in price`);
    } finally {
      await db("properties").where({ id: l.property_id }).update({ price: null });
      await db.raw("ALTER TABLE properties ENABLE TRIGGER properties_offer_frozen");
    }
    expect((await run([])).code).toBe(0);
  });

  it("names a listings sequence that fell behind", async () => {
    const max = (await db("listings").max({ m: "id" }).first())!.m as number;
    const next = (await db.raw("SELECT CASE WHEN is_called THEN last_value + 1 ELSE last_value END AS n FROM listings_id_seq")).rows[0].n as string;
    try {
      await db.raw("SELECT setval('listings_id_seq', ?, false)", [max]);
      expect((await run([])).text).toContain("listings_id_seq is behind the highest listing id");
    } finally {
      await db.raw("SELECT setval('listings_id_seq', ?, false)", [Number(next)]);
    }
    expect((await run([])).code).toBe(0);
  });
});
