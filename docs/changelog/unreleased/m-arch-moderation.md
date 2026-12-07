## M-arch move 4: moderation & supervisors (2026-12-07)

No behaviour change (before/after snapshot identical, all 18 responses); no table changes.

- **Moved** (codemod, `git mv`, 31 files): the six services (`moderationService`, `assignmentService`, `availabilityService`, `supervisorService`, `staffAccess`, `staffEditService`), the back-office router (`server/api/backoffice.ts` → `api.ts`) and the module's tests into `server/modules/moderation/`; the back-office pages, the lister's price-proposal page, the review / availability / listing-tool components, the notification kinds, the back-office schemas and the loader helpers into `app/modules/moderation/`. `app/routes.ts` points at the new route files.
- **Entries:** `server/modules/moderation/index.ts` (the router, `assignOnSubmit`, `staffBlock`, the price-proposal functions, the availability scheduler), `app/modules/moderation/index.ts` (notification kinds), `shared.ts` (schemas and error codes) and `index.server.ts` (loader helpers). Listings' submit and DLS code, the lister's price-proposal routes, `server/index.ts`, auth and the composition root import only these.
- **Snapshot tool:** the random building-group ids (`group_id`, `groupId`) are masked (separate commit), so two runs of the same code now agree.
- **Architecture counts** (`docs/architecture/violations.json`): deep-import 70 → 61 (composition 16 → 12, listings 12 → 9, identity 2 → 0), server-imports-app 32 → 31 (identity 4 → 3); table-ownership 176 and module-cycle 1 unchanged.

### Known gaps
- Moderation still reads and writes `properties`, `users` and `admin_areas` directly, and the kernel's scope service reads the supervisor tables: both wait for the listings and identity moves (the owners' functions and read builders).
- The moderation ↔ listings cycle and the password schema (`changePasswordSchema`, identity's) stay until those moves.
