/**
 * Read builder for `price_history` (owned by listings, docs/architecture/modules.md §3.2), for the search module's
 * price-change filter and "Price reduced" tag (SPEC §5.7): the listing's latest asking-price change and the price
 * before it, as a one-row SQL subquery for a FROM clause (`… FROM ${latestPriceChangeSql("l.id")} lc`), with
 * the columns `new_price`, `old_price` (null for the first price) and `changed_at`. It reads only the public price
 * history (§12), never the staff-only indicator snapshots (§28.7).
 *
 * `listingId` is a column reference of the caller's query (e.g. `l.id`, the listing's id, SPEC §40.1a), never user input.
 */
export function latestPriceChangeSql(listingId: string): string {
  if (!/^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/i.test(listingId)) throw new Error("latestPriceChangeSql: a column reference is required");
  return `(
  SELECT h1.price AS new_price, h1.changed_at,
         (SELECT h2.price FROM price_history h2
           WHERE h2.listing_id = h1.listing_id AND (h2.changed_at, h2.id) < (h1.changed_at, h1.id)
           ORDER BY h2.changed_at DESC, h2.id DESC LIMIT 1) AS old_price
    FROM price_history h1
   WHERE h1.listing_id = ${listingId}
   ORDER BY h1.changed_at DESC, h1.id DESC LIMIT 1)`;
}
