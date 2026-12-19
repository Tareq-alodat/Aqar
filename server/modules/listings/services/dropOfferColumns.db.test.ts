import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Knex } from "knex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seed, TEST_SEED } from "../../../db/seeds/01_dev_data";
import { listingContractProblems, stepDownAfter, stepUpAfter } from "../../../db/test/listingSplit";
import { createTestDb } from "../../../db/test/testDb";
import { OFFER_COLUMNS } from "./listingColumns";

/**
 * OR-0c PR 5a (SPEC §40.1a, migration `20261227000100_properties_drop_offer_columns`): the frozen offer columns of
 * `properties` are dropped. Up refuses when it would lose an offer that is not on a listing; down gives PR 4's schema
 * back exactly (columns, checks, foreign keys, indexes, triggers, functions, `listing_contract`), empty.
 */
const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../kernel/db/migrations");
const NAME = "20261227000100_properties_drop_offer_columns.ts";
const PR4 = "20261225000100_listings_own_ids.ts";
const load = async (name: string) => (await import(pathToFileURL(path.join(DIR, name)).href)) as { up(k: Knex): Promise<void>; down(k: Knex): Promise<void> };

/** The migrations between PR 4 and this one, in order. */
const between = () => readdirSync(DIR).filter((f) => /^\d+_.*\.ts$/.test(f) && f > PR4 && f < NAME).sort();

const DROPPED = [...OFFER_COLUMNS.filter((c) => c !== "created_at" && c !== "updated_at"), "search_tsv", "search_norm"];

let db: Knex;
const ROLLBACK = new Error("rollback");

/** Runs `fn` in a transaction that is always rolled back (DDL included); rethrows anything but the rollback. */
async function inRollback(fn: (trx: Knex.Transaction) => Promise<void>): Promise<void> {
  await db
    .transaction(async (trx) => {
      await fn(trx);
      throw ROLLBACK;
    })
    .catch((e) => {
      if (e !== ROLLBACK) throw e;
    });
}

/** The schema of `properties` this migration touches, as one sorted list of lines (column order aside). */
async function schemaOf(k: Knex | Knex.Transaction): Promise<string[]> {
  const r = await k.raw<{ rows: Array<{ line: string }> }>(`
    SELECT concat_ws(' | ', 'col', attname, format_type(atttypid, atttypmod), attnotnull, pg_get_expr(d.adbin, d.adrelid)) AS line
      FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
     WHERE a.attrelid = 'properties'::regclass AND a.attnum > 0 AND NOT a.attisdropped
    UNION ALL SELECT concat_ws(' | ', 'con', conname, pg_get_constraintdef(oid)) FROM pg_constraint WHERE conrelid = 'properties'::regclass
    UNION ALL SELECT concat_ws(' | ', 'idx', indexname, indexdef) FROM pg_indexes WHERE schemaname = current_schema() AND tablename = 'properties'
    UNION ALL SELECT concat_ws(' | ', 'trg', tgname, pg_get_triggerdef(oid), tgenabled) FROM pg_trigger WHERE tgrelid = 'properties'::regclass AND NOT tgisinternal
    UNION ALL SELECT concat_ws(' | ', 'fn', proname, md5(prosrc)) FROM pg_proc
     WHERE pronamespace = current_schema()::regnamespace AND proname IN ('properties_offer_frozen', 'properties_search_columns', 'set_property_currency')
    UNION ALL SELECT concat_ws(' | ', 'tbl', relname) FROM pg_class WHERE relname = 'listing_contract' AND relnamespace = current_schema()::regnamespace
    ORDER BY 1`);
  return r.rows.map((x) => x.line);
}

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
});
afterAll(async () => {
  await db.destroy();
});

describe("dropping the offer columns of properties (OR-0c PR 5a)", () => {
  it("leaves no offer column, no freeze trigger and no listing_contract; the contract holds", async () => {
    const lines = await schemaOf(db);
    for (const c of DROPPED) expect(lines.some((l) => l.startsWith(`col | ${c} |`)), c).toBe(false);
    expect(lines.filter((l) => l.startsWith("fn |") || l.startsWith("tbl |"))).toEqual([]);
    expect(lines.some((l) => l.includes("properties_offer_frozen"))).toBe(false);
    expect(await listingContractProblems(db)).toEqual([]);
  });

  it("up refuses, naming counts only, when a property created after the cut holds an offer value", async () => {
    const m = await load(NAME);
    await inRollback(async (trx) => {
      await m.down(trx);
      await trx.raw("ALTER TABLE properties DISABLE TRIGGER properties_offer_frozen");
      await trx("properties").insert({ country_code: "JO", property_type: "apartment", price: 1 });
      await expect(m.up(trx)).rejects.toThrow(/^properties_drop_offer_columns: 1 properties created after the cut hold offer values/);
    });
  });

  it("up refuses when a property with offer values has no listing (and is not merged away)", async () => {
    const m = await load(NAME);
    await inRollback(async (trx) => {
      await m.down(trx);
      await trx.raw("ALTER TABLE properties DISABLE TRIGGER properties_offer_frozen");
      await trx("properties").insert({ country_code: "JO", property_type: "apartment", title_ar: "بلا عرض" });
      // Before the cut: an old row, as PR 4 left them.
      await trx("listing_contract").where({ id: 1 }).update({ first_new_property_id: trx.raw("first_new_property_id + 1000") });
      await expect(m.up(trx)).rejects.toThrow(/^properties_drop_offer_columns: 1 properties hold offer values but have no listing/);
    });
  });

  it("down restores PR 4's frozen columns: empty, refusing writes, every property before the cut", async () => {
    const m = await load(NAME);
    await inRollback(async (trx) => {
      const rows = Number((await trx("properties").count({ n: "*" }).first())!.n);
      await m.down(trx);
      for (const c of DROPPED) expect(Number((await trx("properties").whereNotNull(c).count({ n: "*" }).first())!.n), c).toBe(0);
      expect(Number((await trx("properties").count({ n: "*" }).first())!.n)).toBe(rows);
      const l = await trx("listings").orderBy("id").first("property_id");
      await expect(trx.transaction(async (t) => void (await t("properties").where({ id: l.property_id }).update({ price: 1 })))).rejects.toThrow(/properties\.price is read-only/);
      const cut = (await trx("listing_contract").where({ id: 1 }).first("first_new_property_id")).first_new_property_id as number;
      expect(cut).toBeGreaterThan((await trx("properties").max({ m: "id" }).first())!.m as number);
    });
  });

  it("down gives exactly the schema before it back, and up removes it again", async () => {
    const m = await load(NAME);
    const after = await schemaOf(db);
    // The real schema before this migration: step back below PR 4 and run PR 4 and every migration up to this one.
    await stepDownAfter(db, PR4);
    await (await load(PR4)).down(db);
    for (const f of [PR4, ...between()]) await (await load(f)).up(db);
    const before = await schemaOf(db);
    for (const c of DROPPED) expect(before.some((l) => l.startsWith(`col | ${c} |`)), c).toBe(true);
    await m.up(db);
    expect(await schemaOf(db)).toEqual(after);
    await m.down(db);
    expect(await schemaOf(db)).toEqual(before);
    await stepUpAfter(db, between().at(-1) ?? PR4);
    expect(await schemaOf(db)).toEqual(after);
    expect(await listingContractProblems(db)).toEqual([]);
  });
});
