import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Knex } from "knex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seed, TEST_SEED } from "../../../db/seeds/01_dev_data";
import { LISTING_LEVEL_TABLES, listingContractProblems, stepDownAfter, stepUpAfter } from "../../../db/test/listingSplit";
import { createTestDb } from "../../../db/test/testDb";
import { syncLocationGroup } from "./buildingService";
import { insertListing, OFFER_COLUMNS, PROPERTY_ID_GAP, updateListing } from "./listingColumns";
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

/**
 * The listing/property split after the double write stopped (SPEC §40.1a, OR-0c PR 4, migration
 * `20261225000100_listings_own_ids`): listings have their own ids, the offer lives only on `listings`, the offer
 * columns of `properties` are frozen, each module writes `listing_id`, and the migration's rollback test (up →
 * down → up with the data and the sequences checked).
 */
const MIGRATION = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../kernel/db/migrations/20261225000100_listings_own_ids.ts");
const migration = async () => (await import(pathToFileURL(MIGRATION).href)) as { up(k: Knex): Promise<void>; down(k: Knex): Promise<void> };

let db: Knex;
let sup: number;
let admin: number;
let owner: number;
const ROLLBACK = new Error("rollback");

/** Runs `fn` in a transaction, runs the contract check inside it (deferred constraints included), and rolls it back. */
async function inRollback(fn: (trx: Knex.Transaction) => Promise<void>): Promise<string[]> {
  let problems: string[] = [];
  await db
    .transaction(async (trx) => {
      await fn(trx);
      await trx.raw("SET CONSTRAINTS ALL IMMEDIATE");
      problems = await listingContractProblems(trx);
      throw ROLLBACK;
    })
    .catch((e) => {
      if (e !== ROLLBACK) throw e;
    });
  return problems;
}
interface Picked {
  id: number;
  property_id: number;
  property_type: "apartment";
  currency: string;
  price: string;
}
const pick = async (status: string): Promise<Picked> =>
  (await db("listings as l").join("properties as p", "p.id", "l.property_id").where("l.status", status).orderBy("l.id").first("l.id", "l.property_id", "p.property_type", "l.currency", "l.price")) as Picked;
const errorOf = async (work: () => Promise<unknown>) => {
  try {
    await work();
    return null;
  } catch (e) {
    return e as Error;
  }
};

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  sup = (await db("users").where({ role: "supervisor" }).first("id")).id;
  admin = (await db("users").where({ role: "super_admin" }).first("id")).id;
  owner = (await db("users").where({ role: "owner" }).first("id")).id;
});
afterAll(async () => {
  await db.destroy();
});

describe("own ids (OR-0c PR 4)", () => {
  it("no listing has its property's id after the seed, and the contract holds", async () => {
    const rows = (await db("listings").select("id", "property_id")) as Array<{ id: number; property_id: number }>;
    expect(rows.length).toBeGreaterThan(30);
    for (const r of rows) expect(r.property_id - r.id).toBe(PROPERTY_ID_GAP);
    expect(await listingContractProblems(db)).toEqual([]);
  });

  it("a new listing takes the next listing id, its property the next property id, far apart", async () => {
    const problems = await inRollback(async (trx) => {
      const maxL = (await trx("listings").max({ m: "id" }).first())!.m as number;
      const maxP = (await trx("properties").max({ m: "id" }).first())!.m as number;
      const ref = await insertListing(trx, { owner_id: owner, country_code: "JO", property_type: "apartment", listing_type: "rent", rent_period: "monthly", status: "draft" });
      expect(ref.id).toBe(maxL + 1);
      expect(ref.property_id).toBe(maxP + 1);
      expect(await trx("listings").where({ id: ref.id }).first("property_id", "listing_purpose", "transaction_kind", "currency")).toEqual({
        property_id: ref.property_id,
        listing_purpose: "annual_lease",
        transaction_kind: "annual_rent",
        currency: "JOD",
      });
      // The offer went to the listing only.
      expect(await trx("properties").where({ id: ref.property_id }).first("owner_id", "listing_type", "status")).toEqual({ owner_id: null, listing_type: null, status: null });
    });
    expect(problems).toEqual([]);
  });
});

describe("the offer columns of properties are frozen", () => {
  it("listings has every offer column; properties keeps them nullable until PR 5a", async () => {
    const cols = async (table: string) =>
      (await db("information_schema.columns").where({ table_schema: db.raw("current_schema()"), table_name: table }).select("column_name", "is_nullable", "column_default")) as Array<{
        column_name: string;
        is_nullable: string;
        column_default: string | null;
      }>;
    const listings = (await cols("listings")).map((c) => c.column_name);
    expect(listings.sort()).toEqual(["id", "property_id", "listing_purpose", "transaction_kind", "lister_key", "search_tsv", "search_norm", "property_detached_at", ...OFFER_COLUMNS].sort());
    for (const asset of ["point", "display_point", "admin_area_id", "property_type", "area_sqm", "location_group_id", "address", "country_code"]) expect(listings).not.toContain(asset);
    const properties = await cols("properties");
    for (const c of [...OFFER_COLUMNS.filter((x) => x !== "created_at" && x !== "updated_at"), "search_tsv", "search_norm"]) {
      const col = properties.find((p) => p.column_name === c);
      expect(col, c).toMatchObject({ is_nullable: "YES", column_default: null });
    }
  });

  it("refuses a value in an offer column of properties, on insert and update; clearing one is allowed", async () => {
    const l = await pick("published");
    expect(String(await errorOf(() => db("properties").where({ id: l.property_id }).update({ price: 1 })))).toMatch(/properties\.price is read-only/);
    expect(String(await errorOf(() => db("properties").where({ id: l.property_id }).update({ owner_id: owner })))).toMatch(/properties\.owner_id is read-only/);
    expect(String(await errorOf(() => db("properties").insert({ country_code: "JO", property_type: "apartment", status: "draft" })))).toMatch(/properties\.status is read-only/);
    expect(await inRollback(async (trx) => void (await trx("properties").where({ id: l.property_id }).update({ price: null, owner_id: null })))).toEqual([]);
  });

  it("the old write paths are gone: no copy trigger on properties, the area refresh touches listings only", async () => {
    const triggers = (await db.raw("SELECT tgname FROM pg_trigger WHERE tgrelid = 'properties'::regclass AND NOT tgisinternal")).rows.map((r: { tgname: string }) => r.tgname);
    expect(triggers).not.toContain("properties_currency");
    expect(triggers).not.toContain("properties_search");
    expect(triggers).toContain("properties_offer_frozen");
    const l = (await db("listings as l").join("properties as p", "p.id", "l.property_id").whereNotNull("p.admin_area_id").orderBy("l.id").first("l.id", "l.property_id", "p.admin_area_id", "l.updated_at")) as {
      id: number;
      property_id: number;
      admin_area_id: number;
      updated_at: Date;
    };
    const problems = await inRollback(async (trx) => {
      const before = await trx("properties").where({ id: l.property_id }).first("updated_at");
      await trx("admin_areas").where({ id: l.admin_area_id }).update({ name_en: trx.raw("name_en || ' (renamed)'") });
      const after = await trx("listings").where({ id: l.id }).first("updated_at", "search_norm");
      expect(after.updated_at).not.toEqual(l.updated_at);
      expect(after.search_norm).toContain("renamed");
      expect(await trx("properties").where({ id: l.property_id }).first("updated_at")).toEqual(before);
    });
    expect(problems).toEqual([]);
  });
});

describe("listings carries its own rules", () => {
  it("derives the purpose, checks the value lists, title and price, and needs a location once submitted", async () => {
    const l = await pick("published");
    await expect(db("listings").where({ id: l.id }).update({ status: "approved" })).rejects.toThrow(/listings_status_check/);
    await expect(db("listings").where({ id: l.id }).update({ title_ar: null, title_en: null })).rejects.toThrow(/listings_title_required/);
    await expect(db("listings").where({ id: l.id }).update({ price: null })).rejects.toThrow(/listings_price_required/);
    await expect(db("listings").where({ id: l.id }).update({ price_state: "bogus" })).rejects.toThrow(/check/);
    expect(
      await inRollback(async (trx) => {
        await trx("listings").where({ id: l.id }).update({ listing_type: "rent", rent_period: "daily" });
        expect(await trx("listings").where({ id: l.id }).first("listing_purpose", "transaction_kind")).toEqual({ listing_purpose: "short_term_rent", transaction_kind: "short_term_rent" });
      }),
    ).toEqual([]);
    // A submitted listing whose property has no location: refused at the commit (deferred constraint trigger).
    await expect(
      db.transaction(async (trx) => {
        const ref = await insertListing(trx, { owner_id: owner, country_code: "JO", property_type: "apartment", listing_type: "sale", status: "draft" });
        await trx("listings").where({ id: ref.id }).update({ status: "pending", title_ar: "شقة", price: 1000, owner_phone_encrypted: "x", owner_phone_hash: `h-${ref.id}` });
      }),
    ).rejects.toThrow(/without a location/);
    // …and a property that loses its location while a listing of it is published.
    await expect(db.transaction(async (trx) => void (await trx("properties").where({ id: l.property_id }).update({ point: null, display_point: null })))).rejects.toThrow(/location/);
  });
});

describe("the listings write functions keep the contract", () => {
  it("every one of them leaves it clean", async () => {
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
    expect(await inRollback((trx) => syncLocationGroup(trx, published.property_id))).toEqual([]);
    expect(await inRollback((trx) => updateListing(trx, published, { price: 999, area_sqm: 120 }))).toEqual([]);
  });

  it("writes each column where it lives", async () => {
    const l = await pick("published");
    const problems = await inRollback(async (trx) => {
      await updateListing(trx, l, { price: 4321, area_sqm: 140 });
      expect(Number((await trx("listings").where({ id: l.id }).first("price")).price)).toBe(4321);
      expect(Number((await trx("properties").where({ id: l.property_id }).first("area_sqm")).area_sqm)).toBe(140);
      expect((await trx("properties").where({ id: l.property_id }).first("price")).price).toBeNull();
    });
    expect(problems).toEqual([]);
  });

  it("a deleted property takes its listing with it", async () => {
    const problems = await inRollback(async (trx) => {
      const ref = await insertListing(trx, { owner_id: owner, country_code: "JO", property_type: "apartment", listing_type: "sale", status: "draft" });
      await trx("properties").where({ id: ref.property_id }).delete();
      expect(await trx("listings").where({ id: ref.id }).first()).toBeUndefined();
    });
    expect(problems).toEqual([]);
  });
});

describe("listing_id, written by each module (OR-0c PR 4)", () => {
  it("is NOT NULL on the listing-level tables except the assistant runs, with no copying trigger", async () => {
    const r = await db("information_schema.columns").where({ table_schema: db.raw("current_schema()"), column_name: "listing_id" }).whereIn("table_name", [...LISTING_LEVEL_TABLES]).select("table_name", "is_nullable");
    const nullable = Object.fromEntries((r as Array<{ table_name: string; is_nullable: string }>).map((x) => [x.table_name, x.is_nullable]));
    for (const t of LISTING_LEVEL_TABLES) expect(nullable[t], t).toBe(t === "listing_assistant_runs" ? "YES" : "NO");
    expect((await db.raw("SELECT to_regproc('listing_id_from_property') AS f")).rows[0].f).toBeNull();
  });

  it("a writer that leaves listing_id out is refused; one that passes it is kept as given", async () => {
    const l = await pick("published");
    await expect(db("price_history").insert({ property_id: l.property_id, price: 1, currency: l.currency, changed_by: admin })).rejects.toThrow(/listing_id/);
    const problems = await inRollback(async (trx) => {
      const [a] = await trx("price_history").insert({ listing_id: l.id, property_id: l.property_id, price: 1, currency: l.currency, changed_by: admin }).returning("listing_id");
      expect(a.listing_id).toBe(l.id);
    });
    expect(problems).toEqual([]);
  });

  it("a row naming a listing of another property is caught by the contract check", async () => {
    const [a, b] = (await db("listings").orderBy("id").limit(2).select("id", "property_id")) as Array<{ id: number; property_id: number }>;
    const problems = await inRollback(async (trx) => {
      await trx("price_history").insert({ listing_id: b!.id, property_id: a!.property_id, price: 1, currency: "JOD", changed_by: admin });
    });
    expect(problems).toEqual(["price_history: 1 rows with a missing listing_id or one of another property"]);
  });

  it("the assistant runs outlive a deleted listing (SET NULL)", async () => {
    const problems = await inRollback(async (trx) => {
      const ref = await insertListing(trx, { owner_id: owner, country_code: "JO", property_type: "apartment", listing_type: "sale", status: "draft" });
      const [run] = await trx("listing_assistant_runs")
        .insert({ listing_id: ref.id, property_id: ref.property_id, user_id: owner, provider: "mock", model: "test", outcome: "ok" })
        .returning(["id", "listing_id"]);
      expect(run.listing_id).toBe(ref.id);
      await trx("properties").where({ id: ref.property_id }).delete();
      expect(await trx("listing_assistant_runs").where({ id: run.id }).first("property_id", "listing_id")).toEqual({ property_id: null, listing_id: null });
    });
    expect(problems).toEqual([]);
  });

  it("every listing-level table references listings, checked at the commit", async () => {
    const r = await db.raw(
      `SELECT conrelid::regclass::text AS t, confdeltype AS del FROM pg_constraint
        WHERE contype = 'f' AND confrelid = 'listings'::regclass AND condeferred AND conname LIKE '%listing_id_foreign'`,
    );
    const byTable = Object.fromEntries((r.rows as Array<{ t: string; del: string }>).map((x) => [x.t, x.del]));
    expect(Object.keys(byTable).sort()).toEqual([...LISTING_LEVEL_TABLES].sort());
    expect(byTable).toMatchObject({ listing_risk_flags: "c", listing_indicator_snapshots: "r", listing_assistant_runs: "n", property_images: "c" });
    await expect(db("price_history").insert({ listing_id: 2_147_000_000, property_id: (await pick("published")).property_id, price: 1, currency: "JOD", changed_by: admin })).rejects.toThrow(
      /price_history_listing_id_foreign/,
    );
  });
});

describe("migration rollback (up → down → up, data and sequences checked)", () => {
  it("down refuses while a property has two listings, naming counts only", async () => {
    const m = await migration();
    const l = await pick("published");
    await expect(
      db.transaction(async (trx) => {
        await trx.raw(
          `INSERT INTO listings (property_id, ${OFFER_COLUMNS.join(", ")}) SELECT property_id, ${OFFER_COLUMNS.map((c) => (c === "status" ? "'draft'" : c)).join(", ")} FROM listings WHERE id = ?`,
          [l.id],
        );
        await m.down(trx);
      }),
    ).rejects.toThrow(/^listings_own_ids down: 1 properties have no listing or more than one/);
  });

  it("down gives each property its listing's id and copies the offer back; up separates the ids again", async () => {
    const m = await migration();
    const offer = ["id", "price", "owner_id", "organization_id", "status", "title_ar", "currency", "assigned_supervisor_id", "created_at", "updated_at"];
    const listingsBefore = await db("listings").orderBy("id").select([...offer, "property_id"]);
    const imagesBefore = await db("property_images").orderBy("id").select("id", "listing_id", "property_id");
    const areaOf = Object.fromEntries((await db("properties").select("id", "admin_area_id")).map((p: { id: number; admin_area_id: number | null }) => [p.id, p.admin_area_id]));

    await stepDownAfter(db, path.basename(MIGRATION));
    await m.down(db);
    // Each property now has its listing's id, with the offer copied back, and every child row followed.
    const after = await db("properties").orderBy("id").select(offer);
    expect(after).toEqual(listingsBefore.map(({ property_id: _p, ...rest }) => rest));
    for (const l of listingsBefore) expect((await db("properties").where({ id: l.id }).first("admin_area_id")).admin_area_id).toBe(areaOf[l.property_id]);
    expect(await db("property_images").orderBy("id").select("id", "listing_id", "property_id")).toEqual(imagesBefore.map((i) => ({ ...i, property_id: i.listing_id })));
    expect(await db("listings").whereRaw("id <> property_id").count({ n: "*" }).first()).toEqual({ n: "0" });
    expect(await db.schema.hasTable("listing_contract")).toBe(false);
    expect((await db.raw("SELECT to_regclass('listings_id_seq') AS s")).rows[0].s).toBeNull();
    expect((await db.raw("SELECT to_regproc('listing_id_from_property') AS f")).rows[0].f).not.toBeNull();
    // The double write's copy trigger is back: a child row without listing_id gets it from property_id.
    await db.transaction(async (trx) => {
      const [h] = await trx("price_history").insert({ property_id: listingsBefore[0]!.id, price: 1, currency: "JOD", changed_by: admin }).returning("listing_id");
      expect(h.listing_id).toBe(listingsBefore[0]!.id);
      await trx.raw("SET CONSTRAINTS ALL IMMEDIATE");
      await trx("price_history").where({ listing_id: listingsBefore[0]!.id, price: 1 }).delete();
    });

    await m.up(db);
    await stepUpAfter(db, path.basename(MIGRATION));
    // The listings are untouched by the round trip (their property ids now equal their ids, from the down).
    expect(await db("listings").orderBy("id").select(offer)).toEqual(listingsBefore.map(({ property_id: _p, ...rest }) => rest));
    expect(await listingContractProblems(db)).toEqual([]);
    // The sequences: listings continue above every id in use, properties a further gap above; the cut follows.
    const top = (await db("listings").max({ m: "id" }).first())!.m as number;
    const cut = (await db("listing_contract").where({ id: 1 }).first("first_new_property_id")).first_new_property_id as number;
    expect(cut).toBe(top + 1 + PROPERTY_ID_GAP);
    const problems = await inRollback(async (trx) => {
      const ref = await insertListing(trx, { owner_id: owner, country_code: "JO", property_type: "apartment", listing_type: "sale", status: "draft" });
      expect(ref).toEqual({ id: top + 1, property_id: cut });
    });
    expect(problems).toEqual([]);
  });
});
