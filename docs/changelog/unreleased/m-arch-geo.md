## M-arch move 3: geo (2026-12-07)

No behaviour change (before/after snapshot identical); no table changes.

- **Moved** (codemod, `git mv`): `areaService`, `locationService` (+ test) into `server/modules/geo/services/`, and the boundary importer with its transliteration (+ tests) from `server/db/boundaries/` into `server/modules/geo/boundaries/`.
- **Entry:** `server/modules/geo/index.ts`; other modules, the composition root and the app loaders import geo only from it. The boundary importer is tooling (`npm run db:import-boundaries`, the seeds) and imports it by path.
- **Address-field reader:** `getCountryAddressFields` and its row type move from the kernel's `countryService` to `server/modules/geo/services/addressFieldService.ts` (geo owns `address_fields` and `country_address_fields`); listings, moderation and the submit loaders call it through the geo entry.
- **Module map, tests and docs:** geo's paths, entry and tests in `scripts/architecture/moduleMap.ts`; `docs/architecture/modules.md` and `CLAUDE.md` updated.
- **Architecture counts** (`docs/architecture/violations.json`): deep-import 74 → 70 (listings 14 → 12, search 11 → 9), table-ownership 178 → 176 (kernel 35 → 33); server-imports-app 32, module-cycle 1 and kernel-imports-module 0 unchanged.

### Known gaps
- Other modules still read `admin_areas` directly (about 30 places in moderation, listings, search, organizations and the kernel's scope service): they wait for geo's read builders, added where each module moves.
