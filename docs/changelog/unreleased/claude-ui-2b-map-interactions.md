## UI-2b — map filter bar, preview card, mobile sheet and states (2026-12-12)

The second of three UI-2 PRs (SPEC §14.10). The search, the URL and the API are unchanged. Only the map page's chrome and interactions move to the approved design.

- **Filter bar (desktop):** one row from xl. It has the search box and Near me, then a type control (All, For sale, For rent, Exchange, with icons), then chips for Price, Bedrooms and Category. Each chip opens a small panel, shows the chosen value ("50K–120K", "2, 3") and shows the check when its filter is set. Escape or a click outside closes the panel. "More filters" holds baths, area, amenities, age, "only in" and Clear filters, and its badge counts the filters set inside it. Below xl the search takes its own row. The mobile filters sheet keeps its stacked layout.
- **Results pane:** the area breadcrumb sits at the top of the list, with the count, the sort and a neutral note ("Every listing is reviewed by an Aqarest supervisor. No paid ranking."). Below lg the note opens the list, so the sheet's peek shows only the count and sort.
- **Map controls:** "Search as I move" is a switch, in one pill with Draw area / Cancel / Clear area, centred at the top of the map. There is a collapsible legend (sale, rent, exchange, cluster).
- **Preview card:** opening a pin shows the preview card over the map at every width (on mobile, above the sheet). The building preview uses the same place and the design's look: a building tile, unit rows of at least 44 px, and ink prices.
- **Mobile sheet** (§14.3): peek 96 px, half 352 px, full. A 280 ms spring with less than 4 % overshoot, off under reduced motion. At peek and half, a drag anywhere on the sheet moves it and the list doesn't scroll. At full only the handle drags. Tapping the handle cycles the snap points.
- **States:** a thin progress line under the bar while a search runs (it never loops). When the view has no listings, a card on the map offers "Expand the map" (it zooms out). When the list fails, an error card with Retry. When filters leave nothing, the empty list shows each active filter with its own Remove, plus Clear all. A notice (at most once a minute) appears when the basemap tiles fail to load.
- MapLibre's zoom buttons and attribution follow the dark theme. The listing type badge on cards no longer wraps on narrow screens; a badge keeps its icon and truncates its label instead. At peek the list under the sheet is hidden, so only the count and sort show.
- `Chip` gains `expanded` (a disclosure chip with `aria-expanded` and a chevron).

### Known gaps
- The floating controls (the area jump on desktop, the layers button on mobile) can sit over a cluster; the map does not pad for them yet.
- The market-review items (save search, "How we order", day headers, price-per-m² and price-change filters, expand map, layers, closed prices) come with UI-2c.
