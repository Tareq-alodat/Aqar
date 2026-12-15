## Map page: the map takes two thirds of the width; area and draw controls stacked and always legible (2026-12-15)

- **Width (desktop, from md):** the map takes about two thirds of the width and the results list the rest (at least 20rem). In Arabic the column template is mirrored, because the map is the last (leftmost) column there; before, the larger column went to the list in RTL, so the list took more than half the screen.
- **Controls:** the draw-area / "search as I move" pill now sits directly below the governorate / city dropdowns in the map's top start corner (from xl) instead of centred at the top, where it ran over the dropdowns. Below xl and on phones the tools menu is unchanged.
- **Legibility:** the dropdowns and the pill (marked `data-map-no-fade`) no longer fade when a pin is under them, since they show a state; the legend, "near me" and the other fixed controls still fade (SPEC §5.1). Only the pill and its buttons take clicks, so the draw hint lets clicks through to the map.
- **Tests:** e2e journey 11 checks the pill's place under the dropdowns, that it keeps full opacity with a pin under it, and the two-thirds split in both languages.
