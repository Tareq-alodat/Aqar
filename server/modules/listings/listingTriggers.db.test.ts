import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Knex } from "knex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seed, TEST_SEED } from "../../db/seeds/01_dev_data";
import { createTestDb } from "../../db/test/testDb";
import { listingsTable, updateTestListing } from "../../db/test/listingSplit";

/**
 * OR-0c PR 2 (SPEC §40.1a): the asking-price snapshot, currency and text-search triggers on `listings`, and the
 * rollback test of their migration (up → down → up, data checked).
 */

const MIGRATION = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../kernel/db/migrations/20261223000100_listings_triggers.ts");
const OWN_IDS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../kernel/db/migrations/20261225000100_listings_own_ids.ts");
type Migration = { up(k: Knex): Promise<void>; down(k: Knex): Promise<void> };
const migration = async () => (await import(pathToFileURL(MIGRATION).href)) as Migration;
const ownIds = async () => (await import(pathToFileURL(OWN_IDS).href)) as Migration;

let db: Knex;

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
});
afterAll(async () => {
  await db.destroy();
});

/** A published listing with an area that has a parent. */
async function publishedListing() {
  return (await db("listings as l")
    .join("properties as p", "p.id", "l.property_id")
    .join("admin_areas as a", "a.id", "p.admin_area_id")
    .where("l.status", "published")
    .whereNotNull("a.parent_id")
    .orderBy("l.id")
    .first("l.id", "l.property_id", "l.price", "p.admin_area_id", "p.property_type", "a.parent_id")) as {
    id: number;
    property_id: number;
    price: string;
    admin_area_id: number;
    property_type: string;
    parent_id: number;
  };
}

/** A price change as the listings module makes it (on the listing, OR-0c PR 4). */
async function changePrice(listingId: number, price: number) {
  await db.transaction(async (trx) => {
    await updateTestListing(trx, listingId, { price });
  });
}

/** A price change as the double write made it before PR 4 (the property, then its listing with the same id). */
async function changePriceDoubleWrite(id: number, price: number) {
  await db.transaction(async (trx) => {
    await trx("properties").where({ id }).update({ price });
    await trx("listings").where({ id }).update({ price });
  });
}

const snapshotCount = async () => Number((await db("listing_indicator_snapshots").count({ n: "*" }).first())?.n ?? 0);

/** Search columns and currency of every listing, by id. */
async function listingState() {
  const rows = (await db("listings").orderBy("id").select("id", "currency", "search_norm", db.raw("search_tsv::text AS tsv"))) as Array<{
    id: number;
    currency: string;
    search_norm: string;
    tsv: string;
  }>;
  return rows;
}

/** Listing ids in relevance order for a word, as the search module ranks them (on the listing's index). */
async function rankedIds(word: string): Promise<number[]> {
  const r = await db.raw<{ rows: Array<{ id: number }> }>(
    `SELECT l.id FROM listings l, (SELECT aqar_normalize_ar(?) AS nq) sq
      WHERE l.search_tsv @@ plainto_tsquery('simple', sq.nq) OR sq.nq <% l.search_norm
      ORDER BY ts_rank(l.search_tsv, plainto_tsquery('simple', sq.nq)) + word_similarity(sq.nq, l.search_norm) DESC, l.id DESC`,
    [word],
  );
  return r.rows.map((x) => x.id);
}

describe("listing triggers (OR-0c PR 2)", () => {
  it("give every listing its own search columns (the properties copy is frozen since PR 4)", async () => {
    const r = await db.raw<{ rows: Array<{ n: number }> }>("SELECT count(*)::int AS n FROM listings WHERE search_tsv IS NULL OR search_norm IS NULL");
    expect(r.rows[0]?.n).toBe(0);
  });

  it("write one asking-price snapshot from the listing on a price change, with listing_id and the property's area", async () => {
    const l = await publishedListing();
    const before = await snapshotCount();
    await changePrice(l.id, Number(l.price) + 1000);
    expect(await snapshotCount()).toBe(before + 1);
    const snap = await db("listing_indicator_snapshots").orderBy("id", "desc").first();
    expect(snap).toMatchObject({ listing_id: l.id, property_id: l.property_id, event: "price_changed", admin_area_id: l.admin_area_id, property_type: l.property_type });
  });

  it("keep the listing's currency the property country's", async () => {
    const l = await publishedListing();
    const expected = (await listingsTable(db, "p").join("countries as c", "c.code", "p.country_code").where("p.id", l.id).first("c.currency")).currency;
    await db("listings").where({ id: l.id }).update({ currency: "USD" });
    expect((await db("listings").where({ id: l.id }).first("currency")).currency).toBe(expected);
  });

  it("re-index a listing when an area on its path is renamed, and when its property's area changes", async () => {
    const l = await publishedListing();
    const norm = async () => (await db("listings").where({ id: l.id }).first("search_norm")).search_norm as string;
    const before = await db("admin_areas").where({ id: l.parent_id }).first("name_en");
    try {
      await db("admin_areas").where({ id: l.parent_id }).update({ name_en: "Renamedcity" });
      expect(await norm()).toContain("renamedcity");
    } finally {
      await db("admin_areas").where({ id: l.parent_id }).update({ name_en: before.name_en });
    }
    expect(await norm()).not.toContain("renamedcity");
    const original = await norm();

    const other = (await db("admin_areas").whereNot({ id: l.admin_area_id }).whereNotNull("parent_id").whereNotNull("name_en").orderBy("id").first("id", "name_en")) as { id: number; name_en: string };
    const moveTo = async (areaId: number) =>
      db.transaction(async (trx) => {
        await updateTestListing(trx, l.id, { admin_area_id: areaId });
      });
    try {
      await moveTo(other.id);
      expect(await norm()).toContain(other.name_en.toLowerCase());
    } finally {
      await moveTo(l.admin_area_id);
    }
    expect(await norm()).toBe(original);
  });

  it("roll back and forward with the data and the behaviour kept (up → down → up)", async () => {
    const m = await migration();
    const later = await ownIds();
    const l = await publishedListing();
    const state = await listingState();
    const order = await rankedIds("عمان");
    expect(order.length).toBeGreaterThan(1);

    // PR 4's migration sits on top (it froze what this one's down puts back): step it down first, up last.
    await later.down(db);
    await m.down(db);
    // Down: the snapshot trigger is back on properties (exactly one snapshot per change), the listing index is gone.
    const cols = await db("information_schema.columns").where({ table_name: "listings" }).whereIn("column_name", ["search_tsv", "search_norm"]).pluck("column_name");
    expect(cols).toEqual([]);
    let before = await snapshotCount();
    await changePriceDoubleWrite(l.id, Number(l.price) + 2000);
    expect(await snapshotCount()).toBe(before + 1);

    await m.up(db);
    await later.up(db);
    // Up again: same search columns and currencies as before (the price change did not touch them), same order.
    expect(await listingState()).toEqual(state);
    expect(await rankedIds("عمان")).toEqual(order);
    before = await snapshotCount();
    await changePrice(l.id, Number(l.price) + 3000);
    expect(await snapshotCount()).toBe(before + 1);
    const snap = await db("listing_indicator_snapshots").orderBy("id", "desc").first("listing_id", "event");
    expect(snap).toEqual({ listing_id: l.id, event: "price_changed" });
  });
});
