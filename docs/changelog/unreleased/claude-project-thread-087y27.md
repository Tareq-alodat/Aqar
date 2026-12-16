## Staging review recheck: stable result count, neutral wording, one environment name (2026-12-16)

The rest of the 16 December staging review (country switching, default country by region and seven of the nine UX
fixes) was already done in the country-switch PR (#106).

- **Stable result count:** the same URL no longer shows one count and then another (224 → 238). The URL holds the
  centre and zoom, so the server-rendered count was for a guessed 860×760 map. The browser now remembers its map
  size in a functional cookie (`map_size`, two numbers) and the server counts the view at that size; on a first visit
  the count shows a placeholder until the browser's own count arrives.
- **Neutral wording:** "Discover homes" / "Explore homes" / "browse homes" (اكتشف البيوت، تصفّح المنازل) now say
  "properties" (العقارات), since the map also lists land and commercial property.
- **Flags screen:** "Now on this server" uses the same translated environment name as the rest of the screen, and the
  level value field offers the environment codes with those names.
