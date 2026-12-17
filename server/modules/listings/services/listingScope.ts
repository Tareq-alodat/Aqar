import type { Knex } from "knex";
import { whereAreaInScope, type Actor } from "../../../kernel";

/**
 * Who may see or act on a listing in the back office (SPEC §9; CLAUDE.md rule 10). The area scope itself
 * (`whereAreaInScope`, `isAreaInScope`) stays in the kernel; these two are about listings.
 */

/**
 * Limits a listings query (`listingsWithProperty`, the property aliased as `alias`) to what `actor` may see in the back office:
 * everything for the super_admin, the scope for a supervisor (listings without an area are the super_admin's
 * only), nothing for anyone else.
 */
export function whereListingInScope<T extends Knex.QueryBuilder>(qb: T, actor: Actor, alias = "p"): T {
  return whereAreaInScope(qb, actor, `${alias}.admin_area_id`);
}

/**
 * Self-review guard (milestone 7a): staff never act on a listing they own. Assignment skips the owner, and
 * every back-office listing action checks this before doing anything.
 */
export function isOwnListing(actor: Pick<Actor, "id">, listing: { ownerId: number }): boolean {
  return actor.id === listing.ownerId;
}
