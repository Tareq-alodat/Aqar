## Fix — the area dropdowns follow the map (2026-12-18)

- The governorate/city dropdowns in the map toolbar now show the same place as the breadcrumb (SPEC §5.2): the area filter's governorate and city when `area=` is set, otherwise those of the view's address path; a country-wide view shows "All governorates". Before, they followed only `area=` and stayed on "All governorates" after a keyword search, a drawn area, "near me" or a pan into a governorate.
- One path for the list heading, the breadcrumb and the dropdowns (`viewPath` in `app/modules/search/listPlace.ts`: the path at the map centre up to the deepest area holding the whole view). The breadcrumb no longer names a governorate the view only partly shows (at the country view it read "Jordan › Ma'an" while the heading said "Jordan").
- `listPlace` also counts an area fitted to the map as the view's place (centred in it, and at most 1.5 times its size in one dimension), so after choosing Irbid or jumping to it the heading, the breadcrumb and the dropdowns all say Irbid even though the wide map shows more than Irbid's bounds.
- Showing the view's place sets no filter and fetches nothing; only a dropdown choice sets `area=`. "All governorates" with no filter set zooms out to the country.
- Tests: `jumpSelection` and `viewPath` unit tests; e2e journey 14 (`e2e/14-jump-follows-view.spec.ts`); journey 1 now checks the breadcrumb as a part of the server's path at the centre, with the dropdown on the same governorate.

### Known gaps
- While a dropdown shows the view's governorate, choosing that same governorate changes nothing (a select fires no change for its current value): to filter to it, choose a city or another governorate first.
