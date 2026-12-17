import type { Knex } from "knex";
import type { ListingCounts } from "../../../kernel";
import { OPEN_LISTING_STATUSES } from "../../../../app/kernel/shared";

type Db = Knex | Knex.Transaction;

/** The kernel's `ListingCounts` port (OR-0c PR 1): counts read from `listings`, the offer table (SPEC §40.1a). */
export const listingsListingCounts: ListingCounts = {
  openForSupervisorSql: (supervisorSql) =>
    `(SELECT count(*)::int FROM listings wl
       WHERE wl.assigned_supervisor_id = ${supervisorSql} AND wl.status = ANY(?::text[]) AND wl.id <> ?)`,
  async byStatusForOwner(db, ownerId) {
    const rows = (await db("listings").where({ owner_id: ownerId }).groupBy("status").select("status", db.raw("count(*)::int AS n"))) as Array<{
      status: string;
      n: number;
    }>;
    return Object.fromEntries(rows.map((r) => [r.status, r.n]));
  },
};

/** The back-office home's listing figures (SPEC §9): the staff member's assigned work, and for the super_admin the totals. */
export async function listingQueueCounts(db: Db, staff: { id: number; role: string }) {
  const count = async (q: Knex.QueryBuilder) => Number((await q.count({ n: "*" }).first())?.n ?? 0);
  const mine = {
    assignedPending: await count(db("listings").where({ assigned_supervisor_id: staff.id, status: "pending" })),
    assignedOpen: await count(db("listings").where({ assigned_supervisor_id: staff.id }).whereIn("status", [...OPEN_LISTING_STATUSES])),
  };
  const totals =
    staff.role === "super_admin"
      ? {
          allPending: await count(db("listings").where({ status: "pending" })),
          queuePending: await count(db("listings").where({ status: "pending" }).whereNull("assigned_supervisor_id")),
        }
      : null;
  return { mine, totals };
}
