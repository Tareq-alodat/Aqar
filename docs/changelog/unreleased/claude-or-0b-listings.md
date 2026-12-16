## OR-0b — listings module reads the listing (2026-12-16)

- The listings module reads the offer's columns (lister, status, price, texts, assignment, commission terms…) from `listings` and the asset's from `properties`, joined on `listings.property_id` (SPEC §40.1a): listing page, saved listings, reports, views, risk facts, DLS checks and matches, identifier matches, the submission wizard (editing row, drafts list, limits, resubmit), price history, the back-office counts and audit scopes, the organization handover.
- Its child tables are read by `listing_id`, and its inserts write `listing_id` (photos, price history, views, saved listings, reports, payment plans, finishes, assistant runs).
- Foreign keys `listing_id` → `listings` (cascade, deferred to the commit) on those eight tables (migration `20261222000100_listings_module_listing_fks`). The other modules' tables get theirs in their own OR-0b PRs.
- Seeds write each listing row right after its property, before photos and price history.
- `docs/deploy/staging.md`: corrected when the parity timer is installed on a server set up before it.
- No response changed: snapshot compare 18/18 identical.
- Tests: the foreign keys exist, are deferred, follow the `property_id` delete rule (`SET NULL` for assistant runs, which stay for the cost cap), refuse a row whose listing is never written and accept the double write's order.

### Known gaps
- The search-coupled reads (cards, filters, similar listings, building units) move with the search & map PR.
