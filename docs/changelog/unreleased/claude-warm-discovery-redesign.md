## Warm discovery redesign — palette, header and map page (2026-12-15)

- **Palette (site-wide):** the warm direction replaces Direction B. Milky white canvas, deep Aqarest blue, a clay accent for focus and highlights, the same token names (`app/app.css`, SPEC §14.2). New tokens: `surface-sunken`, `clay`, `hero` / `on-hero`. The contrast test covers them; the browser theme colour and manifest background follow.
- **Header:** a white bar, 60 px on mobile and 74 px from md.
  - The blue lockup and a country select (the live markets; it opens that country's map).
  - "Explore homes", sign in, the theme switch, a globe language switch (icon only) and a blue "List your property" button.
  - Below md: the logo and country together at the start, and a menu (a modal side panel) at the far end holding the links, sign in / out, the theme and the globe.
  - The phone bottom nav is removed.
- **Map page → discovery page:** a scrolling page with the footer.
  - The hero photo fills the width from md; phones get no photo. The eyebrow and sentence name the selected country.
  - The discovery bar: All / Buy / Rent / Exchange, budget ranges per currency (rent ranges for rent), property group, "N or more" bedrooms, and "More filters" (the full filter panel in a dialog).
  - Active filters show as removable chips, with "Reset all".
  - Map and results sit side by side from md, with the map on the left in both languages. On phones the map comes first and the list follows; the bottom sheet is removed.
- **Map controls:**
  - Expand / collapse.
  - Layers: area names, and prices in the pins.
  - "Near me" and "Search this area" on the map.
  - A selected pin's card scrolls into view inside the list panel only.
- **Sort by bedrooms** (`beds_desc`, most first) in the list and the API.
- E2E: the shell journey covers the new header, menu and discovery page; the map-search journey uses the discovery bar and centres the map before dragging.
- Every quick choice writes the same URL filters as the full filter panel. There is no new data and no sample content.

### Known gaps
- Market indicators, "Match my needs" and "Saved & compare" from the approved preview are not in the navigation: those pages do not exist yet.
