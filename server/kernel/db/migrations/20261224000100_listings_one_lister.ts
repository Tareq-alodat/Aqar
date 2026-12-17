import type { Knex } from "knex";

/**
 * OR-0c PR 3 (SPEC §40.1a, owner decisions 2026-12-16 / 2026-12-17): a property has at most ONE active lister.
 * "Active" is `pending`, `returned`, `published` or `reserved`.
 *
 * - **Same transaction kind:** the partial unique index `listings_one_active_per_kind` on
 *   `(property_id, transaction_kind)`: at most one active listing per kind, whoever the lister.
 * - **Different kinds, different listers** (one lister sells, another rents), which the index cannot see: the
 *   exclusion constraint `listings_one_active_lister` `EXCLUDE USING gist (property_id WITH =, lister_key WITH <>)`
 *   over the active listings, `DEFERRABLE INITIALLY IMMEDIATE` so a listing transfer (PR 7) can move all of a
 *   property's active listings in one transaction (`SET CONSTRAINTS … DEFERRED`), checked at commit.
 * - `lister_key` is a stored generated column: `'o' || organization_id` when the organization is set, else
 *   `'u' || owner_id` (the prefixes keep organization and user ids apart). A 7h membership move inside the same
 *   organization keeps it.
 * - `btree_gist` (PostgreSQL contrib, trusted: the database owner may create it) gives gist the `=` on integers and
 *   `<>` on text.
 *
 * Declarative, so it holds for every writer (services, seeds, staff tools, a hand-written query) and is race-free
 * under concurrent inserts. The listings module checks first and maps a violation of either to
 * `409 listing_duplicate_offer` (services/offerRules.ts); the constraint is the last line.
 *
 * Today every property has exactly one listing (the OR-0a double write), so nothing existing can break either rule;
 * the migration still refuses to run, naming only counts, if some data would.
 */

const ACTIVE = "status IN ('pending', 'returned', 'published', 'reserved')";

export async function up(knex: Knex): Promise<void> {
  await knex.raw("CREATE EXTENSION IF NOT EXISTS btree_gist");
  await knex.raw(`
    ALTER TABLE listings ADD COLUMN lister_key text GENERATED ALWAYS AS (
      CASE WHEN organization_id IS NOT NULL THEN 'o' || organization_id::text ELSE 'u' || owner_id::text END
    ) STORED NOT NULL
  `);

  // Refuse clearly (counts only, no ids or listers) rather than fail on an index error.
  const sameKind = await knex.raw<{ rows: { n: number }[] }>(`
    SELECT count(*)::int AS n FROM (
      SELECT property_id, transaction_kind FROM listings WHERE ${ACTIVE} GROUP BY 1, 2 HAVING count(*) > 1
    ) d`);
  const listers = await knex.raw<{ rows: { n: number }[] }>(`
    SELECT count(*)::int AS n FROM (
      SELECT property_id FROM listings WHERE ${ACTIVE} GROUP BY 1 HAVING count(DISTINCT lister_key) > 1
    ) d`);
  const [kinds, keys] = [sameKind.rows[0]?.n ?? 0, listers.rows[0]?.n ?? 0];
  if (kinds || keys) {
    throw new Error(
      `listings_one_lister: ${kinds} properties have two active listings of one kind and ${keys} have active listings of two listers; resolve them before this migration (SPEC §40.1a).`,
    );
  }

  await knex.raw(`CREATE UNIQUE INDEX listings_one_active_per_kind ON listings (property_id, transaction_kind) WHERE ${ACTIVE}`);
  await knex.raw(`
    ALTER TABLE listings ADD CONSTRAINT listings_one_active_lister
      EXCLUDE USING gist (property_id WITH =, lister_key WITH <>) WHERE (${ACTIVE})
      DEFERRABLE INITIALLY IMMEDIATE
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw("ALTER TABLE listings DROP CONSTRAINT IF EXISTS listings_one_active_lister");
  await knex.raw("DROP INDEX IF EXISTS listings_one_active_per_kind");
  await knex.raw("ALTER TABLE listings DROP COLUMN IF EXISTS lister_key");
  await knex.raw("DROP EXTENSION IF EXISTS btree_gist");
}
