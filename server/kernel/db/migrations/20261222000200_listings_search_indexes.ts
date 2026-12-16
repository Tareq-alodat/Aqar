import type { Knex } from "knex";

/**
 * Milestone OR-0b, search & map (SPEC §40.1a): indexes for the map and list queries now that they read the offer
 * from `listings` and its child tables by `listing_id`.
 *
 * - `listings (status, published_at)`: published listings, newest first.
 * - `price_history (listing_id, changed_at)`: the latest asking-price change ("Price reduced", §5.7).
 * - `property_images (listing_id, kind, order_index)`: the card's first photo.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable("listings", (t) => t.index(["status", "published_at"], "listings_status_published_at_index"));
  await knex.schema.alterTable("price_history", (t) => t.index(["listing_id", "changed_at"], "price_history_listing_id_changed_at_index"));
  await knex.schema.alterTable("property_images", (t) => t.index(["listing_id", "kind", "order_index"], "property_images_listing_id_kind_order_index"));
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable("property_images", (t) => t.dropIndex([], "property_images_listing_id_kind_order_index"));
  await knex.schema.alterTable("price_history", (t) => t.dropIndex([], "price_history_listing_id_changed_at_index"));
  await knex.schema.alterTable("listings", (t) => t.dropIndex([], "listings_status_published_at_index"));
}
