## OR-0b — search & map read the listing (2026-12-16)

- Map pins, the result list, building cards, text search bounds, similar listings, a building's units and the building endpoint read the offer (price, type, rent period, status, dates, titles, views) from `listings` and the asset (country, location, area, physical details) from `properties`, through the listings module's read builder `listingsWithProperty` (SPEC §40.1a).
- The "Price reduced" tag and the price-change filter read `price_history` by `listing_id` (`latestPriceChangeSql`), and the card photo reads `property_images` by `listing_id`.
- Indexes for the new reads: `listings (status, published_at)`, `price_history (listing_id, changed_at)`, `property_images (listing_id, kind, order_index)` (migration `20261222000200_listings_search_indexes`).
- The text index (`search_tsv` / `search_norm`) stays on `properties` until OR-0c moves the texts.
- The architecture check's search count goes down by 3 (the search module no longer names `properties` for these reads).
- No response changed: snapshot compare 18/18 identical.
