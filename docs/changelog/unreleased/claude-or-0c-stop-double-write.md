## Property/listing split: the double write stops (OR-0c PR 4) (2026-12-17)

- Listings have their own ids (`listings_id_seq`); new property ids start 1,000,000 above, so a listing id is never also a property id. URLs and APIs keep using listing ids.
- The listings module writes the offer to `listings` and the asset to `properties` (`insertListing` / `updateListing`); every module writes `listing_id` itself. The copying trigger `listing_id_from_property` is gone and `listing_id` is NOT NULL on the listing-level tables (except the assistant runs).
- The offer columns of `properties` are nullable and frozen (`properties_offer_frozen` refuses any value); they are dropped in PR 5a. `listings` carries its own checks, purpose trigger and "submitted needs a location" rule.
- The parity check became the **listings contract check** (`npm run listings:parity`, alias `listings:contract`); the staging timer, status file and System status card keep working ("Last listings contract check").
- The architecture category is now `properties-offer-column` and covers writes too.
- Fixed id mix-ups found by the audit: 7h member moves, identifiers and DLS matches, risk flag audits, staff price proposals, contact numbers, similar listings, saved listings and the seeds.
- New DB tests: listing id ≠ property id over the main flows, the split and the migration's rollback (up → down → up).
