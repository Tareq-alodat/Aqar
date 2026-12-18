import type { Knex } from "knex";
import { OFFER_COLUMNS } from "./listingColumns";

/**
 * The listings contract check (SPEC §40.1a, OR-0c PR 4; it replaced the OR-0a parity check). Since PR 4 a listing
 * and its property are two rows with their own ids, and nothing copies one into the other. This checks that the
 * split holds and lists every problem. Read-only (SELECT only), so it runs with the app's runtime role: from the DB
 * tests after every file, from `npm run listings:parity` (alias `listings:contract`), and on staging from
 * `aqar-parity.timer` (docs/deploy/staging.md), whose status file the super_admin's "System status" card reads.
 *
 * What it checks:
 * - every listing has its property and every property at least one listing (except a property emptied by a
 *   same-lister link, which keeps its row with `merged_into_id`, OR-0c PR 6);
 * - on every table with both `listing_id` and `property_id` (read from the catalog), `listing_id` is set wherever
 *   `property_id` is, and the listing's property is that `property_id` (until PR 5b drops the column);
 * - nothing wrote the frozen offer columns of `properties`: every property created after the cut
 *   (`listing_contract.first_new_property_id`) has none of them set, and the trigger that refuses such writes,
 *   `properties_offer_frozen`, is in place and enabled;
 * - the split's schema: `listings.id` comes from its own sequence, which is ahead of every listing id, and the old
 *   copying trigger `listing_id_from_property` is gone.
 */

type Db = Knex | Knex.Transaction;

export interface ListingContractRow {
  /** A listing id (`orphan_listing`) or a property id (`missing_listing`, `offer_written`). */
  id: number;
  problem: "missing_listing" | "orphan_listing" | "offer_written";
  /** For `offer_written`: the frozen columns that hold a value. */
  columns: string[];
}

export interface ListingIdProblem {
  table: string;
  /** Rows whose `listing_id` is missing or names a listing of another property. */
  rows: number;
}

export interface ListingContractReport {
  check: "listings_contract";
  properties: number;
  listings: number;
  /** The tables checked for `listing_id`. */
  tables: string[];
  /** Listings and properties with a problem, ordered by id; at most `limit` of them (all are counted in `listingMismatches`). */
  rows: ListingContractRow[];
  /** Listing and property problems plus schema problems (the status card's first count). */
  listingMismatches: number;
  listingIds: ListingIdProblem[];
  /** The split's schema: one line per problem. */
  schema: string[];
  ok: boolean;
}

/** The offer columns of `properties`, frozen since PR 4 (scripts/architecture/offerColumns.ts has the same list). */
const FROZEN = [...OFFER_COLUMNS.filter((c) => c !== "created_at" && c !== "updated_at"), "search_tsv", "search_norm"];

const IDENT = /^[a-z_][a-z0-9_]*$/;

const n = (v: string | number | null | undefined) => Number(v ?? 0);

async function schemaProblems(db: Db): Promise<string[]> {
  const out: string[] = [];
  const r = (
    await db.raw<{ rows: Array<{ frozen: string | null; old_fn: string | null; seq_default: string | null; next: string | null; max_id: string | null; cut: string | null }> }>(`
      SELECT (SELECT tgenabled FROM pg_trigger WHERE tgrelid = 'properties'::regclass AND tgname = 'properties_offer_frozen') AS frozen,
             to_regproc('listing_id_from_property')::text AS old_fn,
             (SELECT column_default FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'listings' AND column_name = 'id') AS seq_default,
             (SELECT CASE WHEN is_called THEN last_value + 1 ELSE last_value END FROM listings_id_seq) AS next,
             (SELECT max(id) FROM listings) AS max_id,
             (SELECT first_new_property_id FROM listing_contract WHERE id = 1) AS cut`)
  ).rows[0]!;
  if (r.frozen === null) out.push("properties_offer_frozen trigger is missing");
  else if (r.frozen === "D") out.push("properties_offer_frozen trigger is disabled");
  if (r.old_fn !== null) out.push("listing_id_from_property still exists");
  if (!r.seq_default?.includes("listings_id_seq")) out.push("listings.id does not default to listings_id_seq");
  if (r.max_id !== null && n(r.next) <= n(r.max_id)) out.push("listings_id_seq is behind the highest listing id");
  if (r.cut === null) out.push("listing_contract has no cut");
  return out;
}

/** Checks the listing/property split; returns at most `limit` problem rows (all are counted). */
export async function checkListingContract(db: Db, opts: { limit?: number } = {}): Promise<ListingContractReport> {
  const limit = opts.limit ?? 100;
  const schema = await schemaProblems(db);

  const setColumns = FROZEN.map((c) => `CASE WHEN p.${c} IS NOT NULL THEN '${c}' END`).join(", ");
  const problems = (
    await db.raw<{ rows: Array<{ id: number; problem: ListingContractRow["problem"]; columns: string[] | null }> }>(
      `SELECT l.id, 'orphan_listing' AS problem, NULL::text[] AS columns
         FROM listings l WHERE NOT EXISTS (SELECT 1 FROM properties p WHERE p.id = l.property_id)
       UNION ALL
       SELECT p.id, 'missing_listing', NULL
         FROM properties p WHERE p.merged_into_id IS NULL AND NOT EXISTS (SELECT 1 FROM listings l WHERE l.property_id = p.id)
       UNION ALL
       SELECT id, 'offer_written', columns FROM (
         SELECT p.id, array_remove(ARRAY[${setColumns}]::text[], NULL) AS columns
           FROM properties p
          WHERE p.id >= coalesce((SELECT first_new_property_id FROM listing_contract WHERE id = 1), 0)
       ) w WHERE cardinality(columns) > 0
       ORDER BY 1, 2`,
    )
  ).rows;
  const rows: ListingContractRow[] = problems.map((r) => ({ id: r.id, problem: r.problem, columns: r.columns ?? [] }));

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
  const listingIds: ListingIdProblem[] = [];
  for (const table of tables) {
    const r = await db.raw<{ rows: Array<{ n: string }> }>(
      `SELECT count(*) AS n FROM ?? t
         LEFT JOIN listings l ON l.id = t.listing_id
        WHERE t.property_id IS NOT NULL AND (t.listing_id IS NULL OR l.property_id IS DISTINCT FROM t.property_id)`,
      [table],
    );
    if (n(r.rows[0]?.n)) listingIds.push({ table, rows: n(r.rows[0]?.n) });
  }

  const counts = (await db.raw<{ rows: Array<{ p: string; l: string }> }>("SELECT (SELECT count(*) FROM properties) AS p, (SELECT count(*) FROM listings) AS l")).rows[0]!;
  return {
    check: "listings_contract",
    properties: n(counts.p),
    listings: n(counts.l),
    tables,
    rows: rows.slice(0, limit),
    listingMismatches: rows.length + schema.length,
    listingIds,
    schema,
    ok: rows.length === 0 && listingIds.length === 0 && schema.length === 0,
  };
}

/** One line per problem, for logs and the test failure message. */
export function contractProblems(report: ListingContractReport): string[] {
  const out = [...report.schema];
  for (const r of report.rows) {
    if (r.problem === "orphan_listing") out.push(`listing ${r.id} has no property`);
    else if (r.problem === "missing_listing") out.push(`property ${r.id} has no listing`);
    else out.push(`property ${r.id} has offer values in ${r.columns.join(", ")}`);
  }
  const listed = report.rows.length + report.schema.length;
  if (report.listingMismatches > listed) out.push(`… and ${report.listingMismatches - listed} more`);
  for (const t of report.listingIds) out.push(`${t.table}: ${t.rows} rows with a missing listing_id or one of another property`);
  return out;
}
