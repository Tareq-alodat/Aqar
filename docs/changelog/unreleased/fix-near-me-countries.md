## Near me across countries; near and area exclusive; empty results name the filters (2026-12-05)

SPEC §5.6. Fixes the staging bug where "near me" used outside Jordan, then choosing Irbid, gave an empty map forever.

- **Near me follows the real location** across active countries (`countries.is_active`):
  - inside the current country (inside one of its areas, or within the 5 km fallback): searches as before;
  - inside another active country: switches to that country's map, keeping the language, the listing type and the country-neutral filters;
  - inside none: `near` isn't applied, and the map says where AQAR is available, with a button for each active country (names from the settings).
  - New `GET /api/v1/countries/at` (own rate limit, `private, no-store`). `/map/points` and `/listings` answer `400 near_outside_country`. The search API refuses an inactive country (400).
  - A shared link with such a `near` switches country or shows the message.
- **Near and an area are mutually exclusive:**
  - choosing an area clears `near`, and turning near on clears `area=`, each with a short notice;
  - a link with both keeps the area.
  - Root cause of the bug: choosing an area kept the old `near`, so the two never overlapped.
- **Empty results** list the active narrowing filters, each with a remove button, plus "clear all filters". "Zoom out" is suggested only when the map view is the only limit.
- Activating a country is now a settings change: the route accepts every supported country (`SITE_COUNTRIES`) and 404s an inactive one.
- Fixed a hydration mismatch on hand-typed links with commas (`beds=2,3`, `near=…`): the header's language and login links now use one query encoding (`canonicalSearch`).
- A successful search no longer hides an informational map notice; only a load error's notice is cleared.
