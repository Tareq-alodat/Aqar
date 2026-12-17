## OR-0b — moderation reads the listing (2026-12-16)

- The back office reads the offer (status, lister, assignee, review times, texts, price, the lister's phone) from `listings` and the area and asset from `properties`, through the listings module's `listingsWithProperty`: the queues and their counts, the review view, decisions and type corrections, "show phone", assignment on submit and reassignment, leave hand-over, the overdue job and counts, staff edits and price proposals (SPEC §40.1a). `whereListingInScope` keeps the property's area; `isOwnListing` gets the lister from the listing.
- Price proposals are read and superseded by `listing_id` and written with it; foreign key `listing_price_proposals.listing_id` → `listings` (cascade, deferred to the commit; migration `20261222000300_moderation_listing_fks`).
- Tests: one helper steps OR-0a and every later migration back and forward (`stepDownListingSplit` / `stepUpListingSplit` in `server/db/test/listingCopy.ts`), for tests that re-run an older migration; tests that write `properties` directly sync the listing before calling a service.
- The architecture check's moderation count goes down (moderation no longer names `properties` for these reads; `violations.json` updated).
- No response changed: snapshot compare 18/18 identical.
