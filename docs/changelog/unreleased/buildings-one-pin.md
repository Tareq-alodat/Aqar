## Apartments in one building: one building pin; smaller location offset (2026-12-07)

- **Public offset 50–100 m** (was 150–300 m), computed once; the listing page circle is 150 m.
- **Buildings** (`location_groups`, listings module): units (`PROPERTY_TYPE_CONFIG[type].unit`) with the same parcel key (ignoring the unit number) or within 15 m of a building's first unit in the same country share one building and one public point — which also removes the leak of averaging per-unit offsets. Groups are never deleted; a building's public point is never recomputed. One constant `LOCATION_PRIVACY` (offset, 15 m, parcel scheme). Migration `20261210000100_location_groups` built the buildings and recomputed every public point once (no production data); down restores per-listing 150–300 m points.
- **Map:** one building pin per building with 2+ matching units ("3 شقق · من 85K"), clusters sum units, a building preview with one row per unit; the results list shows one expandable building card placed by its best unit (the header still counts units). `GET /api/v1/map/points` returns building features; new `GET /api/v1/map/groups/:groupId`.
- **Listing page:** "other apartments listed in this building" (at most 6) with "show all on the map".
- **Seeds:** every unit grouped; three demo buildings in Abdoun (dev seed and the e2e journeys). **Staging: reseed.**
