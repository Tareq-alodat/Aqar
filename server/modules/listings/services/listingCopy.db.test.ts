import type { Knex } from "knex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seed, TEST_SEED } from "../../../db/seeds/01_dev_data";
import { LISTING_LEVEL_TABLES, listingCopyDisagreements, listingIdDisagreements, stepDownListingSplit, stepUpListingSplit } from "../../../db/test/listingCopy";
import { createTestDb } from "../../../db/test/testDb";
import { syncLocationGroup } from "./buildingService";
import { LISTING_COPY_COLUMNS, syncListing } from "./listingCopy";
import {
  applyAcceptedPrice,
  applyReviewDecision,
  markOverdueReassigned,
  markReviewReminded,
  recordPriceChange,
  setListingAssignee,
  setListingType,
  touchListing,
} from "./listingWriteService";

/** OR-0a, the expand step of the property/listing split (SPEC §40.1a). */
let db: Knex;
let sup: number;
let admin: number;
const ROLLBACK = new Error("rollback");

/** Runs `fn` in a transaction, checks the copies inside it, and rolls it back. */
async function inRollback(fn: (trx: Knex.Transaction) => Promise<void>): Promise<string[]> {
  let problems: string[] = [];
  await db
    .transaction(async (trx) => {
      await fn(trx);
      problems = [...(await listingCopyDisagreements(trx)), ...(await listingIdDisagreements(trx))];
      throw ROLLBACK;
    })
    .catch((e) => {
      if (e !== ROLLBACK) throw e;
    });
  return problems;
}
const pick = async (status: string) => (await db("properties").where({ status }).orderBy("id").first("id", "property_type", "currency", "price")) as { id: number; property_type: "apartment"; currency: string; price: string };

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  sup = (await db("users").where({ role: "supervisor" }).first("id")).id;
  admin = (await db("users").where({ role: "super_admin" }).first("id")).id;
});
afterAll(async () => {
  await db.destroy();
});

describe("the listings table (OR-0a)", () => {
  it("holds one listing per property with the same id, and the copies agree after the seed", async () => {
    const [p, l] = await Promise.all([db("properties").orderBy("id").pluck("id"), db("listings").orderBy("id").pluck("id")]);
    expect(p.length).toBeGreaterThan(30);
    expect(l).toEqual(p);
    expect(await db("listings").whereRaw("property_id <> id").count({ n: "*" }).first()).toEqual({ n: "0" });
    expect(await listingCopyDisagreements(db)).toEqual([]);
    expect(await listingIdDisagreements(db)).toEqual([]);
  });

  it("copies every offer column of §40.1a that exists today, and no asset column", async () => {
    const columns = (await db("information_schema.columns").where({ table_schema: db.raw("current_schema()"), table_name: "listings" }).pluck("column_name")) as string[];
    // search_tsv / search_norm: the listing's own text index (OR-0c PR 2), derived by a trigger, not copied;
    // lister_key: generated from organization_id / owner_id for the one-lister constraint (OR-0c PR 3).
    expect(columns.sort()).toEqual(["id", "property_id", "listing_purpose", "transaction_kind", "lister_key", "search_tsv", "search_norm", ...LISTING_COPY_COLUMNS].sort());
    for (const asset of ["point", "display_point", "admin_area_id", "property_type", "area_sqm", "location_group_id", "address", "country_code"]) expect(columns).not.toContain(asset);
  });

  it("backfills the purpose from the listing type and rent period, and generates the transaction kind", async () => {
    // Re-run the migration over one listing of each kind (the seed has sale, rent by period, and exchange).
    const ids = (await db("properties").orderBy("id").limit(6).pluck("id")) as number[];
    const kinds = [
      { listing_type: "sale", rent_period: null, purpose: "sale", kind: "sale" },
      { listing_type: "rent", rent_period: "daily", purpose: "short_term_rent", kind: "short_term_rent" },
      { listing_type: "rent", rent_period: "weekly", purpose: "short_term_rent", kind: "short_term_rent" },
      { listing_type: "rent", rent_period: "monthly", purpose: "annual_lease", kind: "annual_rent" },
      { listing_type: "rent", rent_period: "yearly", purpose: "annual_lease", kind: "annual_rent" },
      { listing_type: "exchange", rent_period: null, purpose: "exchange", kind: "exchange" },
    ];
    const before = (await db("properties").whereIn("id", ids).orderBy("id").select("id", "listing_type", "rent_period", "price")) as Array<{ id: number; listing_type: string; rent_period: string | null; price: string | null }>;
    await stepDownListingSplit(db);
    try {
      expect(await db.schema.hasTable("listings")).toBe(false);
      for (const [i, k] of kinds.entries()) {
        await db("properties").where({ id: ids[i] }).update({ listing_type: k.listing_type, rent_period: k.rent_period, price: before[i]!.price ?? 1000 });
      }
    } finally {
      await stepUpListingSplit(db);
    }
    const rows = await db("listings").whereIn("id", ids).orderBy("id").select("listing_type", "rent_period", "listing_purpose", "transaction_kind");
    expect(rows).toEqual(kinds.map((k) => ({ listing_type: k.listing_type, rent_period: k.rent_period, listing_purpose: k.purpose, transaction_kind: k.kind })));
    expect(await listingIdDisagreements(db)).toEqual([]);
    // Put the seed's values back, through the double write.
    for (const b of before) {
      await db("properties").where({ id: b.id }).update({ listing_type: b.listing_type, rent_period: b.rent_period, price: b.price });
      await syncListing(db, b.id);
    }
    expect(await listingCopyDisagreements(db)).toEqual([]);
  });

  it("refuses a purpose that does not match the listing type, and an unknown purpose", async () => {
    const l = await pick("published");
    const type = (await db("listings").where({ id: l.id }).first("listing_type")).listing_type as string;
    const wrong = type === "sale" ? "annual_lease" : "sale";
    await expect(db("listings").where({ id: l.id }).update({ listing_purpose: wrong })).rejects.toThrow(/listings_purpose_matches_type/);
    await expect(db("listings").where({ id: l.id }).update({ listing_purpose: "featured" })).rejects.toThrow(/listings_listing_purpose_check/);
    await expect(db("listings").where({ id: l.id }).update({ status: "approved" })).rejects.toThrow(/listings_status_check/);
  });
});

describe("the double write (OR-0a)", () => {
  it("every listings write function leaves the copies agreeing", async () => {
    const pending = await pick("pending");
    const published = await pick("published");
    expect(await inRollback((trx) => setListingAssignee(trx, pending.id, sup, { changedByLister: true }))).toEqual([]);
    expect(await inRollback((trx) => setListingAssignee(trx, pending.id, null))).toEqual([]);
    expect(await inRollback(async (trx) => void (await markReviewReminded(trx, [pending.id])))).toEqual([]);
    expect(await inRollback((trx) => markOverdueReassigned(trx, pending.id))).toEqual([]);
    expect(await inRollback((trx) => applyReviewDecision(trx, pending.id, { kind: "publish" }, admin))).toEqual([]);
    expect(await inRollback((trx) => applyReviewDecision(trx, pending.id, { kind: "reject", reason: "duplicate" }, admin))).toEqual([]);
    expect(await inRollback((trx) => applyReviewDecision(trx, pending.id, { kind: "return", reason: "fix", fields: ["price"], snapshot: { price: "1" } }, admin))).toEqual([]);
    expect(await inRollback((trx) => setListingType(trx, pending.id, pending.property_type, { propertyType: "villa", landZoning: null }))).toEqual([]);
    expect(await inRollback((trx) => recordPriceChange(trx, published.id, published.price, admin))).toEqual([]);
    expect(await inRollback((trx) => applyAcceptedPrice(trx, published.id, "12345", published.currency, admin))).toEqual([]);
    expect(await inRollback((trx) => touchListing(trx, published.id))).toEqual([]);
    expect(await inRollback((trx) => syncLocationGroup(trx, published.id))).toEqual([]);
  });

  it("a write without the copy is caught by the agreement check", async () => {
    const l = await pick("published");
    const problems = await inRollback(async (trx) => {
      await trx("properties").where({ id: l.id }).update({ price: trx.raw("price + 1") });
    });
    expect(problems).toEqual([`listing ${l.id} differs in price, updated_at`]);
  });

  it("renaming an area copies its listings' refreshed updated_at (the area trigger's write to properties)", async () => {
    const l = (await db("properties").whereNotNull("admin_area_id").orderBy("id").first("id", "admin_area_id")) as { id: number; admin_area_id: number };
    const problems = await inRollback(async (trx) => {
      const before = (await trx("properties").where({ id: l.id }).first("updated_at")).updated_at as Date;
      await trx("admin_areas").where({ id: l.admin_area_id }).update({ name_en: trx.raw("name_en || ' (renamed)'") });
      // The refresh moved the property's updated_at (to the transaction's time); the check below sees the listing follow.
      expect((await trx("properties").where({ id: l.id }).first("updated_at")).updated_at).not.toEqual(before);
    });
    expect(problems).toEqual([]);
  });

  it("a deleted property takes its listing with it", async () => {
    const owner = (await db("users").where({ role: "owner" }).first("id")).id as number;
    const problems = await inRollback(async (trx) => {
      const [row] = await trx("properties").insert({ owner_id: owner, country_code: "JO", property_type: "apartment", listing_type: "rent", rent_period: "monthly", status: "draft" }).returning("id");
      await syncListing(trx, row.id);
      expect(await trx("listings").where({ id: row.id }).first("property_id", "listing_purpose", "transaction_kind", "currency")).toEqual({
        property_id: row.id,
        listing_purpose: "annual_lease",
        transaction_kind: "annual_rent",
        currency: "JOD",
      });
      await trx("properties").where({ id: row.id }).delete();
      expect(await trx("listings").where({ id: row.id }).first()).toBeUndefined();
    });
    expect(problems).toEqual([]);
  });
});

describe("listing_id on the listing-level tables (OR-0a)", () => {
  it("every listing-level table has listing_id, equal to property_id after the backfill", async () => {
    for (const table of LISTING_LEVEL_TABLES) expect(await db.schema.hasColumn(table, "listing_id"), table).toBe(true);
    expect(await listingIdDisagreements(db)).toEqual([]);
  });

  it("is copied from property_id on insert, whatever the writer passes, until OR-0b", async () => {
    const l = await pick("published");
    const problems = await inRollback(async (trx) => {
      const [a] = await trx("price_history").insert({ property_id: l.id, price: 1, currency: l.currency, changed_by: admin }).returning("listing_id");
      expect(a.listing_id).toBe(l.id);
      const [b] = await trx("listing_reports").insert({ property_id: l.id, reason: "wrong_price", reporter_ip_hash: "x" }).returning("listing_id");
      expect(b.listing_id).toBe(l.id);
    });
    expect(problems).toEqual([]);
  });

  it("follows property_id when a cascade clears it", async () => {
    const owner = (await db("users").where({ role: "owner" }).first("id")).id as number;
    const problems = await inRollback(async (trx) => {
      const [row] = await trx("properties").insert({ owner_id: owner, country_code: "JO", property_type: "apartment", listing_type: "sale", status: "draft" }).returning("id");
      await syncListing(trx, row.id);
      const [run] = await trx("listing_assistant_runs").insert({ property_id: row.id, user_id: owner, provider: "mock", model: "test", outcome: "ok" }).returning(["id", "listing_id"]);
      expect(run.listing_id).toBe(row.id);
      await trx("properties").where({ id: row.id }).delete();
      expect(await trx("listing_assistant_runs").where({ id: run.id }).first("property_id", "listing_id")).toEqual({ property_id: null, listing_id: null });
    });
    expect(problems).toEqual([]);
  });
});

describe("foreign keys to listings (OR-0b, listings module)", () => {
  const TABLES = ["property_images", "price_history", "property_views", "saved_properties", "listing_reports", "listing_payment_plans", "listing_finishes", "listing_assistant_runs"];

  it("the listings module's tables reference listings, checked at the commit", async () => {
    const rows = (await db.raw(
      `SELECT conrelid::regclass::text AS t, condeferred AS deferred, confdeltype AS del FROM pg_constraint
        WHERE contype = 'f' AND confrelid = 'listings'::regclass AND conkey = ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid = conrelid AND attname = 'listing_id')]::smallint[]`,
    )).rows as Array<{ t: string; deferred: boolean; del: string }>;
    for (const t of TABLES) expect(rows.find((r) => r.t === t), t).toMatchObject({ deferred: true, del: t === "listing_assistant_runs" ? "n" : "c" });
  });

  it("moderation's price proposals reference listings too (OR-0b, moderation)", async () => {
    const r = await db.raw(`SELECT condeferred AS deferred, confdeltype AS del FROM pg_constraint WHERE conname = 'listing_price_proposals_listing_id_foreign'`);
    expect(r.rows[0]).toEqual({ deferred: true, del: "c" });
  });

  it("every listing-level table references listings once risk and intelligence have theirs (OR-0b)", async () => {
    const r = await db.raw(
      `SELECT conrelid::regclass::text AS t, confdeltype AS del FROM pg_constraint
        WHERE contype = 'f' AND confrelid = 'listings'::regclass AND condeferred AND conname LIKE '%listing_id_foreign'`,
    );
    const byTable = Object.fromEntries((r.rows as Array<{ t: string; del: string }>).map((x) => [x.t, x.del]));
    expect(Object.keys(byTable).sort()).toEqual([...LISTING_LEVEL_TABLES].sort());
    expect(byTable).toMatchObject({ listing_risk_flags: "c", listing_indicator_snapshots: "r" });
  });

  it("refuses a row whose listing never gets written", async () => {
    const owner = (await db("users").where({ role: "owner" }).first("id")).id as number;
    await expect(
      db.transaction(async (trx) => {
        const [row] = await trx("properties").insert({ owner_id: owner, country_code: "JO", property_type: "apartment", listing_type: "sale", status: "draft" }).returning("id");
        await trx("price_history").insert({ property_id: row.id, price: 1, currency: "JOD", changed_by: owner });
      }),
    ).rejects.toThrow(/price_history_listing_id_foreign/);
  });

  it("accepts the listing written later in the same transaction (the double write's order)", async () => {
    const owner = (await db("users").where({ role: "owner" }).first("id")).id as number;
    const problems = await inRollback(async (trx) => {
      const [row] = await trx("properties").insert({ owner_id: owner, country_code: "JO", property_type: "apartment", listing_type: "sale", status: "draft" }).returning("id");
      await trx("price_history").insert({ property_id: row.id, price: 1, currency: "JOD", changed_by: owner });
      await syncListing(trx, row.id);
      await trx.raw("SET CONSTRAINTS ALL IMMEDIATE");
    });
    expect(problems).toEqual([]);
  });
});
