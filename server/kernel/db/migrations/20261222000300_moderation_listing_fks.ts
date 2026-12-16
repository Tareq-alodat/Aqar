import type { Knex } from "knex";

/**
 * Milestone OR-0b, moderation (SPEC §40.1a): the foreign key from moderation's listing-level table
 * (`listing_price_proposals`) to `listings`, with the same delete rule as its `property_id` (`CASCADE`). Deferred
 * to the commit like the listings module's (`20261222000100_listings_module_listing_fks`), added `NOT VALID` and
 * then validated.
 */
const TABLE = "listing_price_proposals";
const FK = "listing_price_proposals_listing_id_foreign";

export async function up(knex: Knex): Promise<void> {
  await knex.raw(`ALTER TABLE ?? ADD CONSTRAINT ?? FOREIGN KEY (listing_id) REFERENCES listings (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED NOT VALID`, [TABLE, FK]);
  await knex.raw(`ALTER TABLE ?? VALIDATE CONSTRAINT ??`, [TABLE, FK]);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`ALTER TABLE ?? DROP CONSTRAINT IF EXISTS ??`, [TABLE, FK]);
}
