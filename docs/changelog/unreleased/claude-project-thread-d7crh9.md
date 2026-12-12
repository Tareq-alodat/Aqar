## UI-2a — map pins, clusters, dots and the custom basemap (2026-12-12)

The first of three UI-2 PRs (SPEC §14.10): the map's markers and basemap move to the approved design. No API, URL or data change.

- **Custom basemap** (§14.8): OpenFreeMap's vector tiles are redrawn in the `map-*` tokens (land, roads and casings, labels, water, green areas) by `transformStyle(locale, basemapPalette())`, matched by source layer so the light and dark styles both work. The listing page's and the wizard's maps use it too.
- **Pin shapes** (§14.3): sale is a solid pill with a house glyph, rent an outlined box (card fill, 2 px rent outline, radius 8) with a key, exchange an amber hexagon with an ink outline and a swap glyph; the glyph sits at the inline start (an image per direction). Labels are the compact price; the rent label is ink (prices are never coloured).
- **Selected pin:** the same image 1.15× with a 4 px `ring` halo, always on top. **Visited pins** (opened on the map in this browser, kept in localStorage, never sent) fade to 72 %.
- **Clusters:** neutral discs of 36 / 44 / 58 px (fewer than 10, fewer than 50, 50+) with a two-step halo, no ring; never a type colour.
- **Zoom-dependent dots** (§5.7): below zoom 15 unclustered listings are dots in their type's shape cue (circle, box, hexagon), growing slightly with zoom, each with a 44 px touch target; from zoom 15 at most 40 get a price pin, chosen only by distance from the view's centre (`pinLabels.ts`, tested to ignore price, type and order). The active listing is always its price pin.
- **Building pins** (§4.3): their type's shape (mixed types: a neutral box) with the building glyph.

### Known gaps
- The design shows the rent label in the rent colour; SPEC §14.3 keeps prices ink, so the label is ink and the key glyph carries the colour.
- Interactions, the preview card, the filter bar, the mobile sheet and the states come with UI-2b; the market-review items with UI-2c.

## Fix — the header still showed the user after Log out on the map (2026-12-12)

- A map move written to the URL while the router was reloading after an action (such as Log out from the header) cancelled that reload. The map page skips its loaders for search-only changes, so the header kept the old user. CI's "password login, logout, quick login" journey failed on this about one run in three, also before UI-2a.
- `useMapUrlState` now holds a map move (a replace) until the router is idle, then writes it, or drops it if the navigation landed on another URL. Filter changes (a push) still go at once.
