import type { Knex } from "knex";

/**
 * Milestone OR-0b, risk and intelligence (SPEC §40.1a): the last foreign keys from listing-level tables to
 * `listings`, each with the same delete rule as the table's `property_id`. They are deferred to the commit like
 * the others (`20261222000100_listings_module_listing_fks`), added `NOT VALID` and then validated.
 *
 * - `listing_risk_flags` (risk): `CASCADE`.
 * - `listing_indicator_snapshots` (intelligence; append-only, written only by the `properties_indicator_snapshot`
 *   trigger): `RESTRICT`, so a listing with snapshots cannot be deleted, like its property.
 *
 * With these, every listing-level table of §40.1a references `listings`. The `listing_id_from_property` trigger
 * stays until OR-0c, for the writers that set only `property_id` (the snapshot trigger among them).
 */
const TABLES: Array<[table: string, onDelete: "CASCADE" | "RESTRICT"]> = [
  ["listing_risk_flags", "CASCADE"],
  ["listing_indicator_snapshots", "RESTRICT"],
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
