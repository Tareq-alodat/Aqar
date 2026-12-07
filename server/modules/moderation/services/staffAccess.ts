import type { ListingStatus } from "../../../../app/kernel/shared";
import type { Actor } from "../../../kernel";
import { isOwnListing } from "../../listings";

/**
 * Who may change a listing in the back office (SPEC §9, milestone 7d): correct its type, verify its
 * identifiers, edit its fields. The listing is with AQAR (not the lister's draft, not closed), the
 * actor is its assigned supervisor or the super_admin, and never on their own listing. Scope is
 * checked by the caller (an out-of-scope listing is not found).
 */
export const STAFF_ACTION_STATUSES: readonly ListingStatus[] = ["pending", "returned", "published", "reserved"];

/** Staff edits of a listing's fields: under review or published (SPEC §9, milestone 7d). */
export const STAFF_EDIT_STATUSES: readonly ListingStatus[] = ["pending", "published"];

export type StaffBlock = "own_listing" | "not_assignee" | "not_editable" | null;

export function staffBlock(
  actor: Actor,
  row: { owner_id: number; status: ListingStatus; assigned_supervisor_id: number | null },
  statuses: readonly ListingStatus[] = STAFF_ACTION_STATUSES,
): StaffBlock {
  if (isOwnListing(actor, { ownerId: row.owner_id })) return "own_listing";
  if (!statuses.includes(row.status)) return "not_editable";
  if (actor.role !== "super_admin" && row.assigned_supervisor_id !== actor.id) return "not_assignee";
  return null;
}
