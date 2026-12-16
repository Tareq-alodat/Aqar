## OR-0b — risk and intelligence reference the listing (2026-12-16)

- Risk flags are read, matched and written by `listing_id` (`riskFlagService`: auto flags, staff flags, decisions, open flags per listing and per list, the review's flag list) (SPEC §40.1a).
- Foreign keys `listing_risk_flags.listing_id` → `listings` (cascade) and `listing_indicator_snapshots.listing_id` → `listings` (restrict, like its `property_id`), deferred to the commit (migration `20261222000400_risk_intelligence_listing_fks`). Every listing-level table of §40.1a now references `listings`.
- Organizations and the deals skeleton needed no change: their listing reads go through the listings module (the organization's listings and drafts, switched in its PR), and the deals skeleton reads no listing table.
- Seeds and the buildings test insert a published property and its listing in one transaction (the snapshot trigger's row references the listing at once).
- Repo search: the only insert into `properties` outside the seeds is `createDraft` (one transaction with `syncListings`); seeds and the buildings test now do the same. New test `server/modules/moderation/listingWritePaths.db.test.ts` creates, submits, approves, bulk-approves, flags and re-prices listings through the HTTP API (each request committed) and checks the listing, snapshot, flag and price-history rows; it fails if `createDraft` skips the listing copy.
- No response changed: snapshot compare 18/18 identical.

### Known gaps (for OR-0c)
- The asking-price snapshot trigger (`properties_indicator_snapshot`) still fires on `properties` and sets only `property_id` (`listing_id` comes from the copy trigger); it moves to `listings` with the contract step.
- Three kernel queries in `scopeService` (supervisor workload) and the dev quick-login counts still read the offer's columns from `properties`, correct through the double write. The kernel imports no module, so they move behind a port in OR-0c.
