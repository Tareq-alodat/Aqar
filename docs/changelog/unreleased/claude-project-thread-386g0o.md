## Fix the flaky map legend fade journey (2026-12-15)

Tests only; no app change.

- e2e journeys 10 and 11 waited for the first pins with `page.waitForFunction(async () => …)`. Playwright does not await a promise the predicate returns, so any promise counts as truthy at once and the wait handed back whatever the first call found, usually nothing yet. Journey 11 then passed `undefined` to `map.project` and failed (`LngLatLike argument must be specified…`), on its first try and often on the retry too, which turned `main` and the docs PRs red.
- New helper `waitForPins(page)` in `e2e/helpers.ts` polls the `aqar-points` source with `expect.poll` + `page.evaluate` (which does await) until it has pins, and returns them; both journeys use it.
