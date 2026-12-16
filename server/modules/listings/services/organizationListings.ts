import type { Knex } from "knex";
import { recordAudit, type EventHandler } from "../../../kernel";
import { syncListings } from "./listingCopy";

/**
 * The organization's listings when its members change (SPEC §3.1, milestone 7h). Organizations publishes the
 * domain events; listings owns `properties`, so it moves the listings here, in the same transaction. The listing's
 * organization never changes: only its holder (`owner_id`), the member who created or now holds it.
 */

async function moveListings(trx: Knex.Transaction, organizationId: number, from: (q: Knex.QueryBuilder) => void, to: number, actorUserId: number, reason: "member_removed" | "member_added"): Promise<void> {
  const q = trx("properties").where({ organization_id: organizationId });
  from(q);
  const ids = (await q.clone().orderBy("id").pluck("id")) as number[];
  if (!ids.length) return;
  await trx("properties").whereIn("id", ids).update({ owner_id: to, updated_at: trx.fn.now() });
  await syncListings(trx, ids); // the holder belongs to the listing (OR-0a double write, §40.1a)
  await recordAudit(trx, {
    actorUserId,
    action: "org_listings_reassigned",
    entityType: "organization",
    entityId: organizationId,
    after: { to_user_id: to, listing_ids: ids, cause: reason },
  });
}

/** A member was removed: their listings of the organization go to the member the remover chose (if anyone is left). */
export const onOrganizationMemberRemoved: EventHandler<"organization.member_removed"> = async (trx, e) => {
  if (e.reassignTo === null) return;
  await moveListings(trx, e.organizationId, (q) => q.where({ owner_id: e.userId }), e.reassignTo, e.actorUserId, "member_removed");
};

/** A member was added: listings held by someone who is no longer a member (a dormant organization) go to them. */
export const onOrganizationMemberAdded: EventHandler<"organization.member_added"> = async (trx, e) => {
  await moveListings(trx, e.organizationId, (q) => q.whereNotIn("owner_id", e.memberIds), e.userId, e.actorUserId, "member_added");
};
