import type { Knex } from "knex";

/**
 * Read builder for a listing with its property (owned by listings, docs/architecture/modules.md §3.2; SPEC §40.1a,
 * OR-0b): the offer's columns (price, type, status, dates, texts, lister) come from `listings as l`, the asset's
 * (country, location, area, physical details, the text index) from `properties as p`. Used by the search module's
 * map and list queries and by the listings module itself. The text index (`search_tsv` / `search_norm`) stays on
 * `properties` until OR-0c moves the texts.
 */
export const listingsWithProperty = (db: Knex | Knex.Transaction) => db("listings as l").join("properties as p", "p.id", "l.property_id");
