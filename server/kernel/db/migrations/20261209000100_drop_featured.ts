import type { Knex } from "knex";

/**
 * Neutrality (SPEC §14.4, §38.5): there is no featured, promoted, boosted or sponsored listing state. `is_featured`
 * ordered the map points (featured first under the 3,000 cap), drew those pins on top and showed a badge, so the
 * columns go completely. No index used them. Down restores the columns (all listings not featured).
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable("properties", (t) => {
    t.dropColumn("is_featured");
    t.dropColumn("featured_requested_at");
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable("properties", (t) => {
    t.boolean("is_featured").notNullable().defaultTo(false);
    t.timestamp("featured_requested_at", { useTz: true });
  });
}
