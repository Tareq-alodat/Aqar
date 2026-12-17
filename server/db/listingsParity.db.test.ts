import type { Knex } from "knex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runParity } from "../../scripts/listings/parityCli";
import { seed, TEST_SEED } from "./seeds/01_dev_data";
import { createTestDb } from "./test/testDb";

/** `npm run listings:parity` against a seeded database (OR-0a, SPEC §40.1a). */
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

describe("npm run listings:parity", () => {
  it("exits 0 on the seed", async () => {
    const r = await run([]);
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/^listings parity OK: (\d+) properties, \1 listings, 0 listing rows differ; listing_id checked on 11 tables$/);
  });

  it("exits 1 and names the listing, the columns (organization and holder too) and the table on a mismatch", async () => {
    const id = (await db("listings").where({ status: "published" }).orderBy("id").first("id")).id as number;
    const before = await db("listings").where({ id }).first("owner_id", "listing_purpose");
    const other = (await db("users").whereNot({ id: before.owner_id }).orderBy("id").first("id")).id as number;
    const image = await db("property_images").orderBy("id").first("id", "listing_id");
    try {
      await db("listings").where({ id }).update({ owner_id: other });
      await db.raw("ALTER TABLE property_images DISABLE TRIGGER property_images_listing_id");
      await db("property_images").where({ id: image.id }).update({ listing_id: null });
      const r = await run(["--json"]);
      expect(r.code).toBe(1);
      const json = JSON.parse(r.text);
      expect(json.ok).toBe(false);
      expect(json.rows).toEqual([{ id, problem: "columns", columns: ["owner_id"] }]);
      expect(json.listingIds).toEqual([{ table: "property_images", rows: 1 }]);
      expect((await run([])).text).toContain(`listing ${id} differs in owner_id`);
    } finally {
      await db("property_images").where({ id: image.id }).update({ listing_id: image.listing_id });
      await db.raw("ALTER TABLE property_images ENABLE TRIGGER property_images_listing_id");
      await db("listings").where({ id }).update({ owner_id: before.owner_id });
    }
    expect((await run([])).code).toBe(0);
  });

  it("finds a property without a listing and a wrong purpose", async () => {
    const row = await db("listings").where({ listing_type: "sale" }).orderBy("id").first("id");
    const owner = (await db("users").where({ role: "owner" }).first("id")).id as number;
    const [p] = await db("properties").insert({ owner_id: owner, country_code: "JO", property_type: "apartment", listing_type: "sale", status: "draft" }).returning("id");
    try {
      await db.raw("ALTER TABLE listings DROP CONSTRAINT listings_purpose_matches_type");
      await db("listings").where({ id: row.id }).update({ listing_purpose: "exchange" });
      const r = await run(["--limit", "10"]);
      expect(r.code).toBe(1);
      expect(r.text).toContain(`listing ${row.id} differs in listing_purpose`);
      expect(r.text).toContain(`property ${p.id} has no listing`);
    } finally {
      await db("listings").where({ id: row.id }).update({ listing_purpose: "sale" });
      await db.raw(`ALTER TABLE listings ADD CONSTRAINT listings_purpose_matches_type CHECK (CASE listing_type
         WHEN 'sale' THEN listing_purpose = 'sale' WHEN 'exchange' THEN listing_purpose = 'exchange'
         ELSE listing_purpose IN ('annual_lease', 'investment_lease', 'short_term_rent') END)`);
      await db("properties").where({ id: p.id }).delete();
    }
  });
});
