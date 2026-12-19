## OR-0c PR 5a — the frozen offer columns of `properties` are dropped (2026-12-19)

- New migration `20261227000100_properties_drop_offer_columns` (SPEC §40.1a): drops the 38 offer columns of `properties` that PR 4 froze (owner, organization, type of offer, price, status, texts, assignment, commission terms and the rest of the offer) and its old search index `search_tsv` / `search_norm`, with their checks, foreign keys and indexes; the freeze trigger `properties_offer_frozen` and its function; the trigger functions `properties_search_columns` and `set_property_currency`, which PR 4 left without a trigger; and `listing_contract`, whose cut served only the frozen-column check. A property is now only the physical asset.
- Up refuses with counts only, and changes nothing, if a property created after PR 4's cut holds an offer value, or a property with offer values has no listing and is not merged away. Down gives PR 4's schema back exactly, with the columns empty, and never refuses. Down can't restore the old values, but they were a stale copy that nothing read, and PR 4's own down copies every offer back from the listings.
- The listings contract check (`npm run listings:parity`) no longer looks for writes to the frozen columns. It now reports `properties has offer columns again: …` if one comes back, and the problem kind `offer_written` is gone.
- The architecture check's `properties-offer-column` category stays, with no exempt file left (`OFFER_READ_EXEMPT` removed).
- Removed the runtime "poison" DB test (`server/app/propertiesPoison.db.test.ts`): the columns it filled with junk no longer exist.
- New DB test `dropOfferColumns.db.test.ts`: both refusals, down restoring PR 4's frozen columns (empty, refusing writes, every property before the cut), and a round trip proving down rebuilds exactly the catalog that existed before the migration (columns, checks, foreign keys, indexes, triggers, functions, `listing_contract`).
- Tests that read the frozen columns were updated: the listing split, the contract check and its CLI, and organization member moves.
- Docs: SPEC §40.1a (what PR 4 and 5a did, PR 5b next), CLAUDE.md, `docs/architecture/modules.md`, and `docs/deploy/staging.md`, which gains a new backup and rollback note for PR 5a.

### Known gaps
- `property_id` on the listing-level tables stays until PR 5b, as planned.
