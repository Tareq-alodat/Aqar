## Fix — Arabic rent pin labels read the same way on every pin (2026-12-13)

- MapLibre takes a map label's direction from its first strong character, so "450/شهر" was laid out right to left and "1.2K/شهر" left to right (the K is a strong letter): the number sat on different sides of the period word from pin to pin. `shortPrice` now wraps the number of an Arabic rent label in a left-to-right isolate (U+2066 … U+2069), so every Arabic rent label is right to left; English labels and sale prices are unchanged. Traced with MapLibre 6's built-in bidi on the real labels; `app/kernel/utils/format.test.ts` checks every period and a range of prices.

## Fix — map fits keep pins clear of the legend and the other map controls (2026-12-13)

- After a jump-to, breadcrumb or area click, a pin at the edge of the fitted area could land under the legend (bottom start), the zoom buttons (top end) or the address path / jump-to row and the draw toolbar (top). Fits only padded 48 px and, on desktop, the map had no padding at all. Each fixed control now marks the side it takes room from (`data-map-reserve`), and every fit keeps 48 px beyond them, measured when the fit runs (`overlayInsets.ts`), less what the map's own padding (phones' top overlay and results sheet) already keeps clear. The map's centre is unchanged: `setPadding` still covers only the phone overlays and the sheet, so a notice or button that appears never shifts the map.
- Checked in the app at 1366, 1100, 900 and 390 px wide, in `/en` and `/ar`, with a listing at each corner of the fitted area: before, the legend, the zoom buttons and the top row covered it; after, nothing does.

## Fix — a building with sale and rent units no longer looks like a rent building (2026-12-13)

- Traced on the seeded mixed Abdoun building (sale, rent, sale): `/map/points` returns `listing_types: ["rent","sale"]`, `/map/groups/:groupId` lists the same three units, and the client picks the neutral style, so the data path was right. The neutral style itself was drawn with rent's rounded box, so only the outline colour told them apart, and in dark mode its `ink` outline vanished on the dark card.
- The neutral (mixed) building pin is now a square-cornered box (radius 2, rent keeps 8) with a `foreground` outline (unchanged in light, visible in dark); its dot is square-cornered too. SPEC §5.2 and §14.3 updated. `buildingLabel.test.ts` checks that every pin style has its own shape (it failed before the fix).

## Fix — map controls fade over pins; building pins keep their height (2026-12-13)

- A fixed map control (legend, zoom buttons, layers control, the top row and draw toolbar, attribution: the ones marked `data-map-reserve`) now fades to 40 % while one of our pins is drawn under it after a pan or a direct link, so the pin shows through; it stays clickable and is back at full opacity while hovered or focused, and once no pin is under it. Checked once per frame while the map moves and once it settles (`syncControlFade` in `overlayInsets.ts`, CSS in `app.css`); e2e journey 11 covers it.
- Pin labels never wrap (`PIN_TEXT_MAX_WIDTH`, 40 em). MapLibre's 10 em default wrapped "2 offices · from 600/yr" onto two lines, and `icon-text-fit` then stretched the pin image vertically through its glyph, so the building icon grew taller. Every pin, and its icon, is now one line high.
