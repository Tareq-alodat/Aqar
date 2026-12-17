import type { Knex } from "knex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seed, TEST_SEED } from "../../db/seeds/01_dev_data";
import { createTestDb } from "../../db/test/testDb";
import { approveListing } from "../moderation/services/moderationService";
import { decideProposal, proposePrice } from "../moderation/services/staffEditService";
import { listingsTable, stepDownListingSplit, stepUpListingSplit, updateTestListing } from "../../db/test/listingSplit";

/**
 * Asking-price snapshots (SPEC §28.7, migration …_listing_indicator_snapshots): one row on publish,
 * on every asking-price change of a listing that has been on the market (an accepted price proposal
 * included) and on archive / sold / rented; append-only; the backfill gives one `published` row per
 * published listing.
 */

let db: Knex;
const MIGRATION = "20261207000100_listing_indicator_snapshots.ts";

interface Snapshot {
  property_id: number;
  event: string;
  asking_price: string | null;
  currency: string;
  status: string;
  admin_area_id: number | null;
  property_type: string;
  event_at: Date;
}

const snapshots = (listingId: number) =>
  db("listing_indicator_snapshots").where({ listing_id: listingId }).orderBy("id").select<Snapshot[]>("property_id", "event", "asking_price", "currency", "status", "admin_area_id", "property_type", "event_at");
const userId = async (email: string) => (await db("users").where({ email }).first("id")).id as number;

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
});
afterAll(async () => {
  await db?.destroy();
});

describe("listing_indicator_snapshots", () => {
  it("backfills one 'published' row per published listing, at its published_at", async () => {
    // Re-run the migration on the seeded data: down drops the table, up backfills it.
    // OR-0a's listing_id sits on the table: step that migration back first and forward last.
    await stepDownListingSplit(db);
    await db.migrate.down({ name: MIGRATION });
    await db.migrate.up({ name: MIGRATION });
    await stepUpListingSplit(db);
    const published = (await listingsTable(db).where({ status: "published" }).select("id", "price", "currency", "admin_area_id", "property_type", "published_at")) as Array<{
      id: number;
      price: string | null;
      currency: string;
      admin_area_id: number | null;
      property_type: string;
      published_at: Date;
    }>;
    expect(published.length).toBeGreaterThan(30);
    const rows = (await db("listing_indicator_snapshots").select("property_id", "event", "asking_price", "currency", "status", "admin_area_id", "property_type", "event_at")) as Snapshot[];
    expect(rows).toHaveLength(published.length);
    for (const p of published) {
      const r = rows.find((x) => x.property_id === p.id)!;
      expect(r).toEqual({
        property_id: p.id,
        event: "published",
        asking_price: p.price,
        currency: p.currency,
        status: "published",
        admin_area_id: p.admin_area_id,
        property_type: p.property_type,
        event_at: p.published_at,
      });
    }
    // Pending, returned, rejected and sold listings are not backfilled.
    const others = await listingsTable(db).whereNot({ status: "published" }).pluck("id");
    expect(rows.some((r) => others.includes(r.property_id))).toBe(false);
  });

  it("writes 'published' when a listing is approved (the real moderation path)", async () => {
    const pending = await listingsTable(db, "p")
      .where({ "p.status": "pending" })
      .whereNotNull("p.assigned_supervisor_id")
      .whereNotExists(db("listing_risk_flags as f").whereRaw("f.listing_id = p.id").where({ "f.type": "location_review", "f.status": "open" }))
      .first("p.id", "p.property_id", "p.assigned_supervisor_id", "p.price", "p.property_type", "p.admin_area_id");
    await db("property_identifiers").where({ property_id: pending.property_id }).delete(); // no duplicate-identifier confirmation needed
    await approveListing(db, { id: pending.assigned_supervisor_id, role: "supervisor" }, pending.id, { confirmContactDetails: true });
    expect(await snapshots(pending.id)).toEqual([
      expect.objectContaining({ event: "published", asking_price: pending.price, status: "published", property_type: pending.property_type, admin_area_id: pending.admin_area_id, currency: "JOD" }),
    ]);
  });

  it("writes 'price_changed' for an accepted price proposal, and nothing for a declined one", async () => {
    const listing = await listingsTable(db).where({ status: "published" }).whereNotNull("price").whereNotNull("assigned_supervisor_id").first("id", "owner_id", "assigned_supervisor_id", "price");
    const before = (await snapshots(listing.id)).length;
    const actor = { id: listing.assigned_supervisor_id, role: "supervisor" as const };
    const declined = await proposePrice(db, actor, listing.id, { price: Number(listing.price) + 1000, reason: "مراجعة السعر" });
    await decideProposal(db, listing.owner_id, declined.id, false);
    expect(await snapshots(listing.id)).toHaveLength(before);
    const newPrice = Number(listing.price) - 1000;
    const accepted = await proposePrice(db, actor, listing.id, { price: newPrice, reason: "مراجعة السعر" });
    await decideProposal(db, listing.owner_id, accepted.id, true);
    const rows = await snapshots(listing.id);
    expect(rows).toHaveLength(before + 1);
    expect(rows.at(-1)).toMatchObject({ event: "price_changed", asking_price: newPrice.toFixed(3), status: "published" });
  });

  it("writes 'closed' on archive, sold and rented; a re-publish (cancelled reservation) is 'published' again", async () => {
    const [a, b, c, d] = (await listingsTable(db).where({ status: "published" }).orderBy("id", "desc").limit(4).pluck("id")) as [number, number, number, number];
    // (The archive reason and date come with milestone 8; the status is what the snapshot follows.)
    await updateTestListing(db, a, { status: "archived" });
    await updateTestListing(db, b, { status: "reserved" });
    await updateTestListing(db, b, { status: "sold" });
    await updateTestListing(db, c, { status: "reserved" });
    await updateTestListing(db, c, { status: "published" });
    await updateTestListing(db, d, { status: "reserved" });
    await updateTestListing(db, d, { status: "rented" });
    expect((await snapshots(a!)).map((r) => [r.event, r.status]).slice(-1)).toEqual([["closed", "archived"]]);
    expect((await snapshots(b!)).map((r) => [r.event, r.status]).slice(-1)).toEqual([["closed", "sold"]]);
    expect((await snapshots(c!)).map((r) => [r.event, r.status]).slice(-1)).toEqual([["published", "published"]]);
    expect((await snapshots(d!)).map((r) => [r.event, r.status]).slice(-1)).toEqual([["closed", "rented"]]);
    // Reserving adds nothing: the backfilled publish, then the close.
    expect((await snapshots(b!)).map((r) => r.event)).toEqual(["published", "closed"]);
  });

  it("ignores listings that were never on the market and changes that are not price or status", async () => {
    const owner = await userId("owner1@aqar.test");
    const draft = await listingsTable(db).where({ owner_id: owner, status: "returned" }).first("id", "price");
    await updateTestListing(db, draft.id, { price: Number(draft.price ?? 100) + 10 });
    await updateTestListing(db, draft.id, { status: "archived" });
    expect(await snapshots(draft.id)).toEqual([]);
    const published = await listingsTable(db).where({ status: "published" }).first("id");
    const before = (await snapshots(published.id)).length;
    await updateTestListing(db, published.id, { title_en: "Renamed", view_count: 1 });
    expect(await snapshots(published.id)).toHaveLength(before);
  });

  it("publishing with a new price in one statement writes one 'published' row, not two", async () => {
    const pending = await listingsTable(db).where({ status: "pending" }).first("id");
    await updateTestListing(db, pending.id, { status: "published", published_at: db.fn.now(), price: 123456 });
    expect((await snapshots(pending.id)).map((r) => [r.event, r.asking_price])).toEqual([["published", "123456.000"]]);
  });

  it("is append-only: updates, deletes and truncation are refused", async () => {
    const row = await db("listing_indicator_snapshots").first("id");
    await expect(db("listing_indicator_snapshots").where({ id: row.id }).update({ asking_price: 1 })).rejects.toThrow(/append-only/);
    await expect(db("listing_indicator_snapshots").where({ id: row.id }).delete()).rejects.toThrow(/append-only/);
    await expect(db.raw("TRUNCATE listing_indicator_snapshots")).rejects.toThrow(/append-only/);
  });
});
