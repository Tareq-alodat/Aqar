## Neutrality: featured listings removed (2026-12-07)

- `is_featured` ordered the map points (featured first under the 3,000 cap), drew those pins on top and showed a "مميّز / Featured" badge. All of it is gone (SPEC §14.4, §38.5): points are ordered by `published_at` desc, then `id` desc; one pin variant per type plus the hovered/selected one; no badge; no field in the points GeoJSON, the card or the detail DTO.
- Migration `20261209000100_drop_featured` drops `properties.is_featured` and `featured_requested_at` (no index used them); down restores them.
- `server/services/neutrality.test.ts` fails if a featured/promoted/boosted/sponsored field appears in the search or listing DTOs or is used to order results.
- Staging: reseed (the seeds no longer set the flag; the dev fixture's random sequence is kept, so its data is the same).
