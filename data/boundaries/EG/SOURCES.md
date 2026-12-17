# Egypt boundary data — sources

Imported by `npm run db:import-boundaries -- EG` using `manifest.json` (SPEC §2.2). Built on **2026-12-15** with
`npx tsx scripts/build-market-boundaries.ts <dir> EG` (the script header lists the two downloads).

**These are placeholders for development and test data.** Every row is imported as `source = generated`, so the
boundary screen flags it. Before Egypt is activated, replace them with OpenStreetMap boundaries fetched like
Jordan's (`data/boundaries/JO/SOURCES.md`): the readiness checklist (SPEC §2.1 item 1) only checks that areas exist.

## Licence

[Natural Earth](https://www.naturalearthdata.com) is **public domain** (no attribution required; we credit it here).
The curated points were written for this repo (approximate town centres).

## Files

| File | Level | Count | Contents |
|---|---|---|---|
| `ne-admin1.geojson` | `governorate` | 27 | Governorates (محافظات): Natural Earth 10m admin-1 (`ne_10m_admin_1_states_provinces`, iso_a2 = EG), simplified; Arabic and English names from Natural Earth ("محافظة" prefix dropped), ref = ISO 3166-2 |
| `generated-towns.geojson` | `city` | 44 | Cities: a circle around each town (2 km + 12 m per √inhabitant, 3–20 km; curated radius for curated points), split between neighbouring towns (Voronoi) and clipped to its governorate |
| `towns.json` | — | 44 | Town centres and radii, used by the dev seed (`SEED_MARKETS`) to place listings |
| `manual-city-points.geojson` | — | — | Curated points: Natural Earth populated places of 25,000+ inhabitants (plus El Alamein) and the curated points in `manual-city-points.geojson` (new cities and resorts) |

Town sources: Natural Earth populated places of 25,000+ inhabitants (plus El Alamein) and the curated points in `manual-city-points.geojson` (new cities and resorts).

Places outside every town (deserts, countryside) resolve to the governorate, like a pin outside Amman's neighbourhoods.
