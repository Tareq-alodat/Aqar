import type { Knex } from "knex";

/**
 * Milestone OR-0b, listings module (SPEC §40.1a): the foreign keys from the listings module's own listing-level
 * tables to `listings` ("its foreign keys for new rows").
 *
 * - `listing_id` → `listings.id` with the same delete rule as the table's `property_id`: `CASCADE` (deleting a
 *   draft deletes its listing, and the rows go with it, as they already do through `property_id`), `SET NULL` for
 *   `listing_assistant_runs` (the runs stay for the monthly cost cap).
 * - **Deferrable, initially deferred:** the listings module writes `properties` first and copies it into
 *   `listings` (`syncListings`) later in the same transaction, so the check waits for the commit.
 * - Added `NOT VALID` and then validated, so existing rows are checked without a long lock on the table.
 * - The other modules' tables (`listing_price_proposals` moderation, `listing_risk_flags` risk,
 *   `listing_indicator_snapshots` intelligence) get theirs in their own OR-0b PRs.
 *
 * The `listing_id_from_property` trigger stays until OR-0c: it keeps `listing_id` equal to `property_id` for the
 * writers that do not set it yet.
 */

const TABLES: Array<[table: string, onDelete: "CASCADE" | "SET NULL"]> = [
  ["property_images", "CASCADE"],
  ["price_history", "CASCADE"],
  ["property_views", "CASCADE"],
  ["saved_properties", "CASCADE"],
  ["listing_reports", "CASCADE"],
  ["listing_payment_plans", "CASCADE"],
  ["listing_finishes", "CASCADE"],
  ["listing_assistant_runs", "SET NULL"],
];

const fk = (table: string) => `${table}_listing_id_foreign`;

export async function up(knex: Knex): Promise<void> {
  for (const [table, onDelete] of TABLES) {
    await knex.raw(
      `ALTER TABLE ?? ADD CONSTRAINT ?? FOREIGN KEY (listing_id) REFERENCES listings (id) ON DELETE ${onDelete} DEFERRABLE INITIALLY DEFERRED NOT VALID`,
      [table, fk(table)],
    );
    await knex.raw(`ALTER TABLE ?? VALIDATE CONSTRAINT ??`, [table, fk(table)]);
  }
}

export async function down(knex: Knex): Promise<void> {
  for (const [table] of TABLES) await knex.raw(`ALTER TABLE ?? DROP CONSTRAINT IF EXISTS ??`, [table, fk(table)]);
}
