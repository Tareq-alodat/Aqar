import type { Knex } from "knex";

/**
 * The OR-0a parity check (SPEC §40.1a): until OR-0c the offer's columns live on `properties` and on `listings`,
 * and every listing-level table carries `listing_id` next to `property_id`. This compares them and lists every
 * disagreement. Read-only (SELECT only), so it runs with the app's runtime role: from the DB tests after every
 * file, from `npm run listings:parity`, and on staging from `aqar-parity.timer` (docs/deploy/staging.md).
 *
 * What it checks:
 * - every property has its listing (same id) and every listing its property, with `listings.property_id` = the id;
 * - every column the two tables share (read from the catalog, so a column added to one table and not copied is
 *   caught too; this includes `organization_id` and `owner_id`) has the same value;
 * - `listing_purpose` is the one derived from the listing type and rent period;
 * - on every table that has both `listing_id` and `property_id` (read from the catalog), they are equal.
 */

type Db = Knex | Knex.Transaction;

export interface ListingParityRow {
  /** A row of `properties` / `listings` (the same id in OR-0a). */
  id: number;
  problem: "missing_listing" | "orphan_listing" | "columns";
  /** For `columns`: the columns that differ. */
  columns: string[];
}

export interface ListingIdParity {
  table: string;
  /** Rows whose `listing_id` is not their `property_id`. */
  rows: number;
}

export interface ListingParityReport {
  properties: number;
  listings: number;
  /** The tables checked for `listing_id` = `property_id`. */
  tables: string[];
  /** Listing rows that disagree, ordered by id; at most `limit` of them (the count is in `listingMismatches`). */
  rows: ListingParityRow[];
  listingMismatches: number;
  listingIds: ListingIdParity[];
  ok: boolean;
}

/** `listing_purpose` from the listing type and rent period (§40.1a); the same rule as `syncListings`. */
const PURPOSE_OF_P = `CASE p.listing_type
    WHEN 'sale' THEN 'sale' WHEN 'exchange' THEN 'exchange'
    WHEN 'rent' THEN CASE WHEN p.rent_period IN ('daily', 'weekly') THEN 'short_term_rent' ELSE 'annual_lease' END
  END`;

const IDENT = /^[a-z_][a-z0-9_]*$/;

async function columnsOf(db: Db, table: string): Promise<string[]> {
  const r = await db.raw<{ rows: Array<{ column_name: string }> }>(
    "SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ? ORDER BY column_name",
    [table],
  );
  return r.rows.map((c) => c.column_name);
}

/** Compares `properties` with `listings` and `listing_id` with `property_id`; returns at most `limit` rows. */
export async function checkListingParity(db: Db, opts: { limit?: number } = {}): Promise<ListingParityReport> {
  const limit = opts.limit ?? 100;
  const listingColumns = new Set(await columnsOf(db, "listings"));
  const shared = (await columnsOf(db, "properties")).filter((c) => c !== "id" && listingColumns.has(c) && IDENT.test(c));
  const differs = shared.map((c) => `CASE WHEN l.${c} IS DISTINCT FROM p.${c} THEN '${c}' END`).join(",\n");

  const mismatches = (
    await db.raw<{ rows: Array<{ pid: number | null; lid: number | null; columns: string[] }> }>(
      `WITH cmp AS (
         SELECT p.id AS pid, l.id AS lid,
                array_remove(ARRAY[
                  ${differs ? `${differs},` : ""}
                  CASE WHEN l.property_id IS DISTINCT FROM p.id THEN 'property_id' END,
                  CASE WHEN l.listing_purpose IS DISTINCT FROM (${PURPOSE_OF_P}) THEN 'listing_purpose' END
                ]::text[], NULL) AS columns
           FROM properties p
           FULL JOIN listings l ON l.id = p.id)
       SELECT pid, lid, columns FROM cmp
        WHERE pid IS NULL OR lid IS NULL OR cardinality(columns) > 0
        ORDER BY COALESCE(pid, lid)`,
    )
  ).rows;
  const rows: ListingParityRow[] = mismatches.map((r) =>
    r.lid === null
      ? { id: r.pid!, problem: "missing_listing", columns: [] }
      : r.pid === null
        ? { id: r.lid, problem: "orphan_listing", columns: [] }
        : { id: r.lid, problem: "columns", columns: r.columns },
  );

  // Every table with both columns: the listing-level tables of §40.1a, and any later one that has them too.
  const tables = (
    await db.raw<{ rows: Array<{ table_name: string }> }>(
      `SELECT c.table_name FROM information_schema.columns c
         JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
        WHERE c.table_schema = current_schema() AND c.column_name IN ('listing_id', 'property_id') AND c.table_name <> 'listings'
        GROUP BY c.table_name HAVING count(*) = 2
        ORDER BY c.table_name`,
    )
  ).rows
    .map((r) => r.table_name)
    .filter((t) => IDENT.test(t));
  const listingIds: ListingIdParity[] = [];
  for (const table of tables) {
    const r = await db.raw<{ rows: Array<{ n: string }> }>("SELECT count(*) AS n FROM ?? WHERE listing_id IS DISTINCT FROM property_id", [table]);
    const n = Number(r.rows[0]?.n ?? 0);
    if (n) listingIds.push({ table, rows: n });
  }

  const counts = (await db.raw<{ rows: Array<{ p: string; l: string }> }>("SELECT (SELECT count(*) FROM properties) AS p, (SELECT count(*) FROM listings) AS l")).rows[0]!;
  return {
    properties: Number(counts.p),
    listings: Number(counts.l),
    tables,
    rows: rows.slice(0, limit),
    listingMismatches: rows.length,
    listingIds,
    ok: rows.length === 0 && listingIds.length === 0,
  };
}

/** One line per problem, for logs and the test failure message. */
export function parityProblems(report: ListingParityReport): string[] {
  const out = report.rows.map((r) =>
    r.problem === "missing_listing" ? `property ${r.id} has no listing` : r.problem === "orphan_listing" ? `listing ${r.id} has no property` : `listing ${r.id} differs in ${r.columns.join(", ")}`,
  );
  if (report.listingMismatches > report.rows.length) out.push(`… and ${report.listingMismatches - report.rows.length} more listings`);
  for (const t of report.listingIds) out.push(`${t.table}: ${t.rows} rows with listing_id ≠ property_id`);
  return out;
}
