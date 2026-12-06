## UI-0: approved redesign — tokens, Aqarest logo and platform name (2026-12-06)

- **Design package** `docs/design/2026-12-redesign/` committed unchanged (Direction B "Petrol & Mist", the Aqarest logo, the screens): the source of truth for the UI.
- **Tokens** (`app/app.css`): Direction B values in both themes, the new tokens (on-*, success, warning, input-border, ring, tints, ink, cluster, map-*, shadows, skeleton stops) and type-sale/rent/exchange as aliases of primary/secondary/accent; the contrast test covers every pair (text 4.5:1, input borders and rings 3:1).
- **Token swaps** (no layout change): prices in foreground, neutral clusters, ink outline on amber pins, rent labels on-secondary, focus rings and focus borders in `ring`, form-control borders in `input-border`.
- **Name "Aqarest"** everywhere users see it (both locales, titles, manifest, terms name-only edit, notifications), in Latin letters, isolated in Arabic text; `BRAND_NAME`, `<Brand />`; a check fails on the old name. The operator "شركة الذكاء العقاري – Aqar Intelligence" and internal identifiers are unchanged.
- **Logo:** the Aqarest marks in `public/brand`, the header lockup (mark on navy + wordmark + Arabic company name), the stacked lockup on login, icons regenerated, theme colours #154E75 / #0D2434.
- **SPEC §14** rewritten to the approved design (tokens, scales, components, pins and clusters, neutrality, accessibility, logo and naming); UI-1 … UI-4 planned and placed after M-arch in the build order; lawyer item 25 (the rename).
- **Staging:** reseed for the new placeholder illustrations.
