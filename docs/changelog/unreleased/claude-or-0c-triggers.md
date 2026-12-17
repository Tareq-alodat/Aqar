## OR-0c PR 2: offer triggers move to `listings` (2026-12-17)

- Migration `20261223000100_listings_triggers` (SPEC §40.1a): the asking-price snapshot trigger fires on `listings` (`listings_indicator_snapshot`, writes `listing_id` and the property's area and type) instead of `properties`; `listings.currency` is set from the property's country by its own trigger (and re-derived if a property's country changes); `listings.search_tsv` / `search_norm` with GIN indexes, kept from the listing's texts and its property's area path, re-indexed on an area rename or move and on a change of the property's area.
- The search module reads the listing's index. The columns were backfilled from `properties` (same inputs and function), so results and their order are unchanged.
- Nothing is dropped from `properties` (its search columns, their trigger and `properties_currency` stay, unread, until PR 5a).
- Rollback test `server/modules/listings/listingTriggers.db.test.ts`: up → down → up with the search columns, currencies, search order and snapshot behaviour checked.
