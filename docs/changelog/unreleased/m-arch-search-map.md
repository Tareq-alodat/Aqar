## M-arch 6: search & map module (2026-12-07)

Internal; files move only, no behaviour change.

- **Moved** the map search into `server/modules/search/` (`api/search.ts`, `services/searchService.ts`, its tests) and `app/modules/search/` (the map route, `components/`, `useMapUrlState`, `mapUiStore`, `schemas/mapSearch`, `mapSearch.server`, their tests). The map UI kit (`mapStyle`, `pins`, `mapSetup`) stays in the kernel.
- **Entries:** `server/modules/search/index.ts` (`searchRouter`, the card helpers listings uses) and `app/modules/search/shared.ts` (the search schema and the map payload types). Other modules and the composition root import search only from them; the server reaches the schema through `shared.ts`.
- `app/routes.ts` points `:country/map` at `modules/search/routes/map.tsx`.
- `check:architecture`: deep-import 11 → 6, server-imports-app 5 → 3; table-ownership (160), module-cycle (1) and kernel-imports-module (0) unchanged. `violations.json` lowered.
