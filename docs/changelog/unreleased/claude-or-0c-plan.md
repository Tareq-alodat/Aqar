## OR-0c PR 1: last readers of `properties` move to `listings` (2026-12-17)

- The kernel's supervisor workload counts (`scopeService`: the assignment order, the workload cap and the availability figure) read the open listings through a new port, `ListingCounts`, which the listings module implements on `listings`; the kernel still names no module table for listings.
- The dev quick-login panel's listing counts use the same port, and the back-office home's listing figures come from the listings module (`listingQueueCounts`). Nothing outside listings reads an offer column of `properties` any more.
- SPEC §40.1a: the lister's way out when a match is found (request a listing transfer, edit, withdraw the request, cancel the listing request), the `listing_transfer_requests` record under `duplicate_match_check`, and the staff transfer action alone under `listing_transfer` (owner decision 2026-12-17).
- `docs/architecture/modules.md`: the 7h line no longer lists invitations or an ownership transfer (SPEC §3.1).
