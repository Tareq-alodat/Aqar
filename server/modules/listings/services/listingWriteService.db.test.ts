import type { Knex } from "knex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PropertyType } from "../../../../app/modules/listings/shared";
import { seed, TEST_SEED } from "../../../db/seeds/01_dev_data";
import { createTestDb } from "../../../db/test/testDb";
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

/** The listing write functions (modules.md §3.2): each runs in the caller's transaction, which these tests roll back. */
let db: Knex;
let admin: number;
let sup: number;
const ROLLBACK = new Error("rollback");

/** Runs `fn` in a transaction and rolls it back, returning what `fn` returned. */
async function inRollback<T>(fn: (trx: Knex.Transaction) => Promise<T>): Promise<T> {
  let out!: T;
  await db.transaction(async (trx) => {
    out = await fn(trx);
    throw ROLLBACK;
  }).catch((e) => {
    if (e !== ROLLBACK) throw e;
  });
  return out;
}

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  admin = (await db("users").where({ role: "super_admin" }).first("id")).id;
  sup = (await db("users").where({ role: "supervisor" }).first("id")).id;
});
afterAll(async () => {
  await db.destroy();
});

interface Picked {
  id: number;
  status: string;
  property_type: PropertyType;
  currency: string;
  price: string;
}
const pick = async (status: string) => (await db("properties").where({ status }).first("id", "status", "property_type", "currency", "price")) as Picked;
const historyCount = async (id: number) => Number((await db("status_history").where({ entity_type: "listing", entity_id: id }).count({ n: "id" }).first())?.n);

describe("listing write functions", () => {
  it("setListingAssignee sets the supervisor and the time, clears both for null, and records the lister's change", async () => {
    const l = await pick("pending");
    const r = await inRollback(async (trx) => {
      await setListingAssignee(trx, l.id, sup, { changedByLister: true });
      const a = await trx("properties").where({ id: l.id }).first("assigned_supervisor_id", "assigned_at", "supervisor_changed_by_lister");
      await setListingAssignee(trx, l.id, null);
      const b = await trx("properties").where({ id: l.id }).first("assigned_supervisor_id", "assigned_at", "supervisor_changed_by_lister");
      return { a, b };
    });
    expect(r.a.assigned_supervisor_id).toBe(sup);
    expect(r.a.assigned_at).not.toBeNull();
    expect(r.a.supervisor_changed_by_lister).toBe(true);
    expect(r.b.assigned_supervisor_id).toBeNull();
    expect(r.b.assigned_at).toBeNull();
    expect(r.b.supervisor_changed_by_lister).toBe(true);
  });

  it("markReviewReminded marks only the given pending listings that were not reminded, once", async () => {
    const l = await pick("pending");
    const pub = await pick("published");
    const r = await inRollback(async (trx) => {
      const none = await markReviewReminded(trx, []);
      const first = await markReviewReminded(trx, [l.id, pub.id]);
      const again = await markReviewReminded(trx, [l.id]);
      const row = await trx("properties").where({ id: l.id }).first("review_reminded_at");
      return { none, first, again, row };
    });
    expect(r.none).toEqual([]);
    expect(r.first.map((x) => x.id)).toEqual([l.id]);
    expect(r.again).toEqual([]);
    expect(r.row.review_reminded_at).not.toBeNull();
  });

  it("markOverdueReassigned sets the marker", async () => {
    const l = await pick("pending");
    const row = await inRollback(async (trx) => {
      await markOverdueReassigned(trx, l.id);
      return trx("properties").where({ id: l.id }).first("overdue_reassigned_at");
    });
    expect(row.overdue_reassigned_at).not.toBeNull();
  });

  it("applyReviewDecision publishes, rejects and returns, writing the status_history row from the locked status", async () => {
    const l = await pick("pending");
    const r = await inRollback(async (trx) => {
      await applyReviewDecision(trx, l.id, { kind: "reject", reason: "no good" }, admin);
      const rejected = await trx("properties").where({ id: l.id }).first("status", "status_reason", "returned_fields");
      await applyReviewDecision(trx, l.id, { kind: "return", reason: "fix price", fields: ["price"], snapshot: { price: 1 } }, admin);
      const returned = await trx("properties").where({ id: l.id }).first("status", "status_reason", "returned_fields", "returned_snapshot");
      await applyReviewDecision(trx, l.id, { kind: "publish" }, admin);
      const published = await trx("properties").where({ id: l.id }).first("status", "status_reason", "returned_fields", "published_at");
      const history = await trx("status_history").where({ entity_type: "listing", entity_id: l.id }).orderBy("id").select("from_status", "to_status", "reason", "actor_user_id");
      return { rejected, returned, published, history };
    });
    expect(r.rejected).toMatchObject({ status: "rejected", status_reason: "no good", returned_fields: null });
    expect(r.returned).toMatchObject({ status: "returned", status_reason: "fix price", returned_fields: ["price"] });
    expect(r.published).toMatchObject({ status: "published", status_reason: null, returned_fields: null });
    expect(r.published.published_at).not.toBeNull();
    const tail = r.history.slice(-3);
    expect(tail).toHaveLength(3);
    expect(tail).toEqual([
      { from_status: "pending", to_status: "rejected", reason: "no good", actor_user_id: admin },
      { from_status: "rejected", to_status: "returned", reason: "fix price", actor_user_id: admin },
      { from_status: "returned", to_status: "published", reason: null, actor_user_id: admin },
    ]);
  });

  it("applyReviewDecision rolls back with the caller's transaction (no status change, no history row)", async () => {
    const l = await pick("pending");
    const before = await historyCount(l.id);
    await inRollback((trx) => applyReviewDecision(trx, l.id, { kind: "publish" }, admin));
    expect(await historyCount(l.id)).toBe(before);
    expect((await db("properties").where({ id: l.id }).first("status")).status).toBe("pending");
  });

  it("applyReviewDecision fails for an unknown listing", async () => {
    await expect(inRollback((trx) => applyReviewDecision(trx, 2147483000, { kind: "publish" }, admin))).rejects.toThrow(/not found/);
  });

  it("setListingType corrects the type, clears the review flag and keeps the other fields when the type is unchanged", async () => {
    const l = await pick("published");
    const r = await inRollback(async (trx) => {
      await trx("properties").where({ id: l.id }).update({ needs_type_review: true });
      await setListingType(trx, l.id, l.property_type, { propertyType: l.property_type, landZoning: null });
      return trx("properties").where({ id: l.id }).first("property_type", "needs_type_review", "land_zoning");
    });
    expect(r).toMatchObject({ property_type: l.property_type, needs_type_review: false, land_zoning: null });
  });

  it("recordPriceChange adds a price_history row in the listing's currency", async () => {
    const l = await pick("published");
    const row = await inRollback(async (trx) => {
      await recordPriceChange(trx, l.id, 12345, admin);
      return trx("price_history").where({ property_id: l.id }).orderBy("id", "desc").first("price", "currency", "changed_by");
    });
    expect(Number(row.price)).toBe(12345);
    expect(row.currency).toBe(String(l.currency).trim());
    expect(row.changed_by).toBe(admin);
  });

  it("applyAcceptedPrice updates the price and adds the price_history row with the proposal's currency", async () => {
    const l = await pick("published");
    const r = await inRollback(async (trx) => {
      await applyAcceptedPrice(trx, l.id, 777, l.currency, admin);
      const p = await trx("properties").where({ id: l.id }).first("price");
      const h = await trx("price_history").where({ property_id: l.id }).orderBy("id", "desc").first("price", "currency", "changed_by");
      return { p, h };
    });
    expect(Number(r.p.price)).toBe(777);
    expect(Number(r.h.price)).toBe(777);
    expect(r.h.currency).toBe(String(l.currency).trim());
    expect(r.h.changed_by).toBe(admin);
  });

  it("touchListing moves updated_at forward", async () => {
    const l = await pick("published");
    const r = await inRollback(async (trx) => {
      await trx("properties").where({ id: l.id }).update({ updated_at: new Date("2020-01-01") });
      await touchListing(trx, l.id);
      return trx("properties").where({ id: l.id }).first("updated_at");
    });
    expect(new Date(r.updated_at).getFullYear()).toBeGreaterThan(2020);
  });
});
