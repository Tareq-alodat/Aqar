import type { Knex } from "knex";
import { syncListings } from "../../db/test/listingCopy";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seed, TEST_SEED } from "../../db/seeds/01_dev_data";
import { createTestDb } from "../../db/test/testDb";
import { DomainEventRejected, emit } from "../../kernel";
import { onListingSubmitted } from "./services/assignmentService";

/**
 * The `listing.submitted` event with moderation's handler (server/kernel/events.ts), registered by the DB setup file:
 * assignment as `assignOnSubmit` did, a refused choice reported as `DomainEventRejected` and rolled back with the
 * caller's transaction. The submit endpoint itself is covered by moderation.db.test.ts (same error codes, the
 * listing stays a draft).
 */
let db: Knex;
let pending: { id: number; owner_id: number; admin_area_id: number | null };
let sup: number;
let supOther: number;
const ROLLBACK = new Error("rollback");

async function inRollback<T>(fn: (trx: Knex.Transaction) => Promise<T>): Promise<T> {
  let out!: T;
  await db
    .transaction(async (trx) => {
      out = await fn(trx);
      throw ROLLBACK;
    })
    .catch((e) => {
      if (e !== ROLLBACK) throw e;
    });
  return out;
}

beforeAll(async () => {
  db = createTestDb();
  await seed(db, TEST_SEED);
  sup = (await db("users").where({ email: "sup.amman@aqar.test" }).first("id")).id;
  supOther = (await db("users").where({ email: "sup.regions@aqar.test" }).first("id")).id;
  pending = await db("properties").where({ status: "pending" }).whereNotNull("admin_area_id").first("id", "owner_id", "admin_area_id");
});
afterAll(async () => {
  await db.destroy();
});

describe("listing.submitted", () => {
  it("assigns the listing automatically and audits it, as assignOnSubmit does", async () => {
    const r = await inRollback(async (trx) => {
      await trx("properties").where({ id: pending.id }).update({ assigned_supervisor_id: null, assigned_at: null });
      await syncListings(trx); // OR-0b: the services read the listing
      await emit(trx, "listing.submitted", { listingId: pending.id, listerId: pending.owner_id, resubmit: false, chosenSupervisorId: null });
      return {
        row: await trx("properties").where({ id: pending.id }).first("assigned_supervisor_id"),
        audit: await trx("audit_log").where({ entity_type: "listing", entity_id: pending.id, action: "listing_assigned" }).orderBy("id", "desc").first("reason", "actor_user_id"),
      };
    });
    expect(r.row.assigned_supervisor_id).not.toBeNull();
    expect(r.audit).toMatchObject({ reason: "submitted", actor_user_id: null });
  });

  it("a chosen available supervisor is assigned and audited with the lister as actor", async () => {
    const r = await inRollback(async (trx) => {
      await trx("properties").where({ id: pending.id }).update({ assigned_supervisor_id: null, assigned_at: null });
      await syncListings(trx); // OR-0b: the services read the listing
      await emit(trx, "listing.submitted", { listingId: pending.id, listerId: pending.owner_id, resubmit: false, chosenSupervisorId: sup });
      return {
        row: await trx("properties").where({ id: pending.id }).first("assigned_supervisor_id"),
        audit: await trx("audit_log").where({ entity_type: "listing", entity_id: pending.id, action: "listing_supervisor_chosen" }).orderBy("id", "desc").first("actor_user_id"),
      };
    });
    expect(r.row.assigned_supervisor_id).toBe(sup);
    expect(r.audit.actor_user_id).toBe(pending.owner_id);
  });

  it("a refused choice throws DomainEventRejected(supervisor_unavailable) and the caller's whole transaction rolls back", async () => {
    const before = await db("properties").where({ id: pending.id }).first("assigned_supervisor_id", "status");
    const auditBefore = Number((await db("audit_log").where({ entity_id: pending.id }).count({ n: "id" }).first())?.n);
    const error = await db
      .transaction(async (trx) => {
        await trx("properties").where({ id: pending.id }).update({ status: "draft" }); // the publisher's own earlier write
        await emit(trx, "listing.submitted", { listingId: pending.id, listerId: pending.owner_id, resubmit: false, chosenSupervisorId: supOther });
        await syncListings(trx); // OR-0b: the services read the listing
      })
      .catch((e) => e);
    expect(error).toBeInstanceOf(DomainEventRejected);
    expect(error.code).toBe("supervisor_unavailable");
    expect(await db("properties").where({ id: pending.id }).first("assigned_supervisor_id", "status")).toEqual(before);
    expect(Number((await db("audit_log").where({ entity_id: pending.id }).count({ n: "id" }).first())?.n)).toBe(auditBefore);
  });

  it("the handler fails loudly when it was never registered", async () => {
    const key = Symbol.for("aqar.events.handlers");
    const store = globalThis as Record<symbol, unknown>;
    const saved = store[key];
    delete store[key];
    try {
      await expect(inRollback((trx) => emit(trx, "listing.submitted", { listingId: pending.id, listerId: pending.owner_id, resubmit: false, chosenSupervisorId: null }))).rejects.toThrow(/No handler is registered/);
    } finally {
      store[key] = saved;
    }
  });

  it("onListingSubmitted is the registered handler", async () => {
    const handlers = (globalThis as Record<symbol, Record<string, unknown[]> | undefined>)[Symbol.for("aqar.events.handlers")];
    expect(handlers?.["listing.submitted"]).toEqual([onListingSubmitted]);
  });
});
