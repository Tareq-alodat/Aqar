import type { Knex } from "knex";
import { recordAudit } from "../../../kernel";
import { OFFER_COLUMNS } from "./listingColumns";
import { withOfferRules } from "./offerRules";
import { syncLocationGroup } from "./buildingService";
import { findPropertyMatches, linkTargetFor, matchCheckEnabled } from "./matchService";

/**
 * Moving a listing to another property (SPEC §40.1a, OR-0c PR 6): the exact-match link when a new listing's location
 * step finds its property ("Creating"), and the same-lister link of the duplicate-match screen. Only ever between
 * properties of the **same** lister, or onto a property whose earlier lister's listings are all closed; never onto a
 * property another lister holds (the one-lister constraints refuse it anyway).
 *
 * The listing keeps its id, text, photos, price and history; it and its listing-level rows (every table with both
 * `listing_id` and `property_id`, read from the catalog, until PR 5b drops `property_id`) point at the new property.
 * An emptied property keeps its row with `merged_into_id` (never deleted, so its audit trail stays readable).
 */

type Db = Knex | Knex.Transaction;

export class PropertyLinkError extends Error {
  constructor(readonly code: "has_history" | "same_property" | "not_same_lister") {
    super(code);
  }
}

const IDENT = /^[a-z_][a-z0-9_]*$/;

/** Append-only: a snapshot keeps the property it was taken on (§28.7), so a listing that has any cannot move. */
const KEEPS_PROPERTY = "listing_indicator_snapshots";

async function listingLevelTables(db: Db): Promise<string[]> {
  const rows = (
    await db.raw<{ rows: Array<{ table_name: string }> }>(
      `SELECT c.table_name FROM information_schema.columns c
         JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
        WHERE c.table_schema = current_schema() AND c.column_name IN ('listing_id', 'property_id') AND c.table_name <> 'listings'
        GROUP BY c.table_name HAVING count(*) = 2 ORDER BY c.table_name`,
    )
  ).rows;
  return rows.map((r) => r.table_name).filter((t) => IDENT.test(t));
}

/**
 * Points the listing and its listing-level rows at `toPropertyId`, in the caller's transaction. When `fromPropertyId`
 * has no listing left, it is marked `merged_into_id = toPropertyId` and leaves its building. A one-lister violation
 * becomes `DuplicateOfferError` (e.g. the same lister's second active sale of one property).
 */
export async function moveListingToProperty(trx: Knex.Transaction, listingId: number, fromPropertyId: number, toPropertyId: number): Promise<void> {
  if (fromPropertyId === toPropertyId) throw new PropertyLinkError("same_property");
  if (await trx(KEEPS_PROPERTY).where({ listing_id: listingId }).first("id")) throw new PropertyLinkError("has_history");
  await withOfferRules(async () => await trx("listings").where({ id: listingId }).update({ property_id: toPropertyId }));
  for (const table of await listingLevelTables(trx)) {
    if (table === KEEPS_PROPERTY) continue;
    await trx(table).where({ listing_id: listingId }).update({ property_id: toPropertyId });
  }
  if (!(await trx("listings").where({ property_id: fromPropertyId }).first("id"))) {
    await trx("properties").where({ id: fromPropertyId }).update({ merged_into_id: toPropertyId, location_group_id: null });
  }
}

/** The asset columns a relink copies: every own column of `properties` except keys, bookkeeping and the frozen offer. */
async function assetColumns(db: Db): Promise<string[]> {
  const skip = new Set<string>(["id", "created_at", "updated_at", "merged_into_id", "location_group_id", "search_tsv", "search_norm", ...OFFER_COLUMNS]);
  const rows = (
    await db.raw<{ rows: Array<{ column_name: string }> }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'properties' AND is_generated = 'NEVER' ORDER BY ordinal_position`,
    )
  ).rows;
  return rows.map((r) => r.column_name).filter((c) => IDENT.test(c) && !skip.has(c));
}

/**
 * Makes `toPropertyId` hold exactly what the new lister entered on `fromPropertyId` (§40.1a: "nothing of the earlier
 * lister's is shown or prefilled"): every asset column, and the identifiers (a value both have keeps its row and its
 * DLS checks, which belong to the value checked, §2.4; the earlier lister's other identifiers go).
 */
async function replaceAsset(trx: Knex.Transaction, fromPropertyId: number, toPropertyId: number): Promise<void> {
  const columns = await assetColumns(trx);
  await trx.raw(`UPDATE properties t SET ${columns.map((c) => `${c} = s.${c}`).join(", ")} FROM properties s WHERE s.id = ? AND t.id = ?`, [fromPropertyId, toPropertyId]);
  const mine = (await trx("property_identifiers").where({ property_id: fromPropertyId }).select("id", "scheme", "value_normalized", "needs_dls_numbers")) as Array<{
    id: number;
    scheme: string;
    value_normalized: string;
    needs_dls_numbers: boolean;
  }>;
  const theirs = (await trx("property_identifiers").where({ property_id: toPropertyId }).select("id", "scheme", "value_normalized", "needs_dls_numbers")) as typeof mine;
  for (const old of theirs) {
    const same = mine.find((m) => m.scheme === old.scheme && m.value_normalized === old.value_normalized && !m.needs_dls_numbers && !old.needs_dls_numbers);
    if (same) await trx("property_identifiers").where({ id: same.id }).delete();
    else await trx("property_identifiers").where({ id: old.id }).delete();
  }
  await trx("property_identifiers").where({ property_id: fromPropertyId }).update({ property_id: toPropertyId });
}

/**
 * The exact-match link at creation (§40.1a "Creating"), after a draft's location step saved, in the caller's
 * transaction. Only a draft that is still alone on its own new property is linked. Returns the reason it was linked,
 * or null. Nothing here is told to the lister: the wizard simply shows the property it is now on.
 */
export async function linkDraftAtCreate(trx: Knex.Transaction, row: { id: number; property_id: number; status: string; country_code: string }, actorId: number): Promise<"same_lister" | "closed_other" | null> {
  if (row.status !== "draft" || !matchCheckEnabled(row.country_code)) return null;
  const alone = !(await trx("listings").where({ property_id: row.property_id }).whereNot({ id: row.id }).first("id"));
  if (!alone) return null;
  const { matches } = await findPropertyMatches(trx, row.id);
  const target = linkTargetFor(matches);
  if (!target) return null;
  if (target.reason === "closed_other") {
    // The earlier lister's closed listings stop showing the property's pin, identifiers and details (§40.1a).
    const listerKey = ((await trx("listings").where({ id: row.id }).first("lister_key")) as { lister_key: string }).lister_key;
    await trx("listings").where({ property_id: target.propertyId }).whereNot({ lister_key: listerKey }).whereNull("property_detached_at").update({ property_detached_at: trx.fn.now() });
    await replaceAsset(trx, row.property_id, target.propertyId);
  }
  await moveListingToProperty(trx, row.id, row.property_id, target.propertyId);
  await syncLocationGroup(trx, target.propertyId);
  await recordAudit(trx, {
    actorUserId: actorId,
    action: "listing_linked_to_property",
    entityType: "listing",
    entityId: row.id,
    before: { property_id: row.property_id },
    after: { property_id: target.propertyId, reason: target.reason },
  });
  return target.reason;
}

/**
 * The duplicate-match screen's same-lister link (§40.1a): staff move `listingId` onto the property of `targetListingId`
 * when both have the same lister. The caller checked the actor's scope and rights on both. Audited `property_merged`.
 */
export async function linkSameListerListing(trx: Knex.Transaction, listingId: number, targetListingId: number, actorId: number, reason: string, ctx: { ipHash?: string | null } = {}): Promise<number> {
  const rows = (await trx("listings").whereIn("id", [listingId, targetListingId]).forUpdate().select("id", "property_id", "lister_key")) as Array<{ id: number; property_id: number; lister_key: string }>;
  const from = rows.find((r) => r.id === listingId);
  const to = rows.find((r) => r.id === targetListingId);
  if (!from || !to) throw new PropertyLinkError("not_same_lister");
  if (from.lister_key !== to.lister_key) throw new PropertyLinkError("not_same_lister");
  if (from.property_id === to.property_id) throw new PropertyLinkError("same_property");
  await moveListingToProperty(trx, listingId, from.property_id, to.property_id);
  await syncLocationGroup(trx, to.property_id);
  await recordAudit(trx, {
    actorUserId: actorId,
    action: "property_merged",
    entityType: "listing",
    entityId: listingId,
    before: { property_id: from.property_id },
    after: { property_id: to.property_id, with_listing_id: targetListingId },
    reason,
    ipHash: ctx.ipHash ?? null,
  });
  return to.property_id;
}
