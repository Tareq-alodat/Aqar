## UI-2c — the market-review items on the map (2026-12-12)

The last of the three UI-2 PRs (SPEC §14.10, §5.7). None of these items changes the order of results, and none of them reads a package, subscription or entitlement.

- **Price per m² filter** (`ppm2Min`, `ppm2Max`): in the Price panel and the mobile filters. While it is set, only listings with both a price and an area match, the same rule as the price-per-m² sort. A reversed range is read in order. A country switch drops it, because the other country has another currency.
- **Price-change filter** (`pc=reduced`, `pcDays=7|30|90`, 30 by default): under More filters. It matches listings whose latest asking-price change was a drop of 2 % or more within the period. It reads `price_history` through a new listings read builder (`latestPriceChangeSql`), never the staff-only indicator snapshots.
- **"Price reduced" on cards:** one muted line under the price, for example "Price reduced 7% · Dec 12" / "السعر انخفض 7% · 12 ديسمبر". It shows only when the latest change was a drop of 2 % or more. It uses the card's spare height (the card size is unchanged), and it is never a coloured badge. The card data gains `publishedAt` and `priceDrop`.
- **Day headers** under the "newest" sort: Today / Yesterday / the date (اليوم / أمس), by `published_at` in the country's time zone, with Western digits. Cards are never moved, and other sorts have no headers.
- **"How we order" page** (`/:lang/how-we-order`, static text in both languages): it explains each sort, says that no payment changes the order, the pins or visibility, and explains how "Best match" works. It is linked from the map's "No paid ranking" line and from the footer.
- **Expand-map button** (desktop): folds the list away so the map fills the width. "Show list" on the map brings it back. The choice is kept in the browser only (`aqar:list-collapsed`), never in the URL. The map now follows changes to its container's size.
- **Built and hidden:**
  - "Save this search" and the list's "Available / Closed prices" tabs (with the aggregated closed-prices panel and its "insufficient data" state) are hidden behind `NOT_YET` (`app/modules/search/notYet.ts`) until 7f-flags gives them their flags (`alerts`, milestone 8; `closed_prices`, milestone 12b).
  - The layers control (area outlines and names) is hidden while it would have a single entry. Milestone 12d adds the heat maps to it.
- **Zoom-dependent dots** were already built in UI-2a.

### Fixed
- Log out from the map could fail to sign out: the map's size watcher reported a move on start, and a move in the moment before the router shows the submission cancelled the logout's reload. The watcher now resizes only on a real size change, and a form submission holds map moves at once.

### Known gaps
- There is no per-user time zone setting yet, so the day headers use the country's zone.
- The dev seed has only a few price drops (4 published listings).
