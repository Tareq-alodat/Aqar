## Fix: flaky e2e read of the map's result total (2026-12-19)

- `e2e/helpers.ts` `pinsAndTotal()` waits for the map card's `data-map-total` and reads it, plus the pins and the truncated flag, in one step in the page. It used to wait for the attribute and then read it later in a separate call.
  - **Why it failed:** the page drops `data-map-total` while the list reloads, for example when the map reports its real view right after load. When the read landed in that gap, `getAttribute` returned `null` and `Number(null)` gave `0`.
  - **Effect:** `01-map-search` "the result count does not change after load" failed about 3 runs in 8 with "Expected: 44, Received: 0". The visible count stayed at 44 the whole time, so no user-facing behaviour was wrong.
- **After the fix:** the same test passes 10 runs out of 10. It is a test-only change; the app is unchanged.
