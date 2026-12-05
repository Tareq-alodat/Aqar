## Fix — map breadcrumb and pins vs list; dev quick login on localhost only (2026-12-05)

SPEC §5.2, §13, §18 (milestone 16), §20.1, §20.2.

- **Breadcrumb** (address path at the map centre):
  - It is loaded by `areaPathLoader.ts`: the newest move aborts older requests, and a reply that arrives after a newer move is ignored.
  - A 429 from `/areas/at` retries after `Retry-After`.
  - During that wait and on any other error, only the country is shown, never a stale area. It no longer shows the "couldn't load" notice.
  - `/areas/at` has its own rate limit (120/min per IP), outside the general 100/min.
- **Pins vs list:**
  - Only the pins inside the last executed search's box are drawn, with search-as-I-move on or off. That is the box the list counts; the 25 % padded cache is for fetching only.
  - The search box is rounded to 5 decimals, like the request, so edge pins can't differ.
  - With search-as-I-move off, after the map moves, the "Search this area" button reads "النتائج للمنطقة السابقة — ابحث في هذه المنطقة" / "Results are for the previous area — search this area" until the user searches.
- **Dev quick login:**
  - It also needs `PUBLIC_BASE_URL` to be a `localhost` / `127.0.0.1` address, whatever `NODE_ENV` says. Otherwise it stays off: a startup warning is logged and the endpoint is not registered.
  - Milestone 16 and the pre-launch checklist gain "`NODE_ENV=production` is set".
- **Tests:**
  - Unit: the path loader (out-of-order reply ignored, failure → country only, 429 retry, a newer move cancels the retry); pins drawn = list total after a pan and a zoom-out with search-as-I-move off; the localhost rule and warning.
  - DB: lat 32.34148, lng 35.74696 → Ajloun; `/areas/at` has its own limit; pins = list total against the real API after a pan, a zoom-out and "Search this area"; a non-local base URL keeps the endpoint at 404 and logs the warning.
  - `check:dev-hydration` now turns search-as-I-move off, pans and zooms out, and checks that pins equal the list total and that the prompt shows. It checks again after "Search this area". The map page exposes both counts as `data-map-pins` / `data-map-total`.
