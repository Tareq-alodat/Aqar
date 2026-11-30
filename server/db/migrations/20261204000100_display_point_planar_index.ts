import type { Knex } from "knex";

/**
 * Map-view searches filter by a flat lng/lat rectangle (`display_point::geometry && envelope`),
 * the same rectangle the map shows and the client counts pins in. A geography envelope has
 * great-circle edges that bow towards the pole on wide views, so the list and the pins
 * disagreed near the edges (dev hydration fix, 2026-11-30). This index serves that filter.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw("CREATE INDEX properties_display_point_geom_gist ON properties USING gist ((display_point::geometry))");
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw("DROP INDEX IF EXISTS properties_display_point_geom_gist");
}
