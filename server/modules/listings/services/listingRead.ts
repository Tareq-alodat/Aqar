import type { Knex } from "knex";

/**
 * Read builder for a listing with its property (owned by listings, docs/architecture/modules.md §3.2; SPEC §40.1a,
 * OR-0b): the offer's columns (price, type, status, dates, texts, lister) come from `listings as l`, the asset's
 * (country, location, area, physical details) from `properties as p`. Used by the search module's map and list
 * queries and by the listings module itself. The text index (`search_tsv` / `search_norm`) is the listing's
 * (`l`, OR-0c PR 2): it is built from the listing's texts and its property's area path.
 */
export const listingsWithProperty = (db: Knex | Knex.Transaction) => db("listings as l").join("properties as p", "p.id", "l.property_id");
