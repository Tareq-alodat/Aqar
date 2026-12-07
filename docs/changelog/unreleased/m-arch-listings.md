## M-arch move 5a: listings and the deals skeleton (2026-12-07)

No behaviour change (before/after snapshot, see the PR); no table changes. This is the files-only half of the listings move: the `StaffDirectory` port, the `listing.submitted` event and moderation's writes through listings functions are the second PR (5b).

- **Moved** (codemod, `git mv`, 50 files):
  - `server/modules/listings/`: the seven services (`listingService`, `submissionService`, `identifierService`, `dlsService`, `viewService`, `contactService`, `buildingService`), the two routers (`api/listing.ts`, `api/myListings.ts`) and their tests.
  - `app/modules/listings/`: the three listing routes, the wizard (`components/form`) and listing-page parts (`components/listing`), the taxonomy and shared files (`propertyTypes`, `contactDetails`, `listingUrl`, `schemas/listingForm`, `schemas/address`) with their tests, and the loader helpers (`listing.server`, `submission.server`). `app/routes.ts` points at the new route files.
  - The deals skeleton: `server/modules/deals/services/commissionService.ts` and `app/modules/deals/terms.ts`.
- **Entries:** `server/modules/listings/index.ts`, `app/modules/listings/index.ts` (UI), `shared.ts` (isomorphic), `index.server.ts`; `server/modules/deals/index.ts`, `app/modules/deals/shared.ts`. Search, moderation, content, the composition root and the seeds import only these. The module's own server code reaches its isomorphic files through `shared.ts`.
- **Architecture counts** (`docs/architecture/violations.json`): deep-import 61 → 11 (moderation 30 → 2, search 9 → 0, composition 12 → 5, listings 9 → 4, content 1 → 0); server-imports-app 31 → 5 (listings 14 → 0, moderation 8 → 0, search 5 → 2); table-ownership 176 and module-cycle 1 unchanged.

### Known gaps
- The cycle identity ↔ listings ↔ moderation ↔ search stays until the ports and events PR (5b) and the search and identity moves.
- Moderation, search and others still read and write `properties`, `property_images` and `price_history` directly (table-ownership 176): they go through listings functions and read builders in 5b.
- `PinMap` is still imported by path from the moderation review page (a lazy `import()` needs the default export).
