## Country switching, default country by region, and UX fixes from the staging review (2026-12-16)

- **Switching country moves the map.** The header's selector (active countries only) and "near me" in another active
  country now open the new country's map at its default view from `countries` (centre and zoom): the map page is one
  page per country, so the map, list, count, pins, outlines and area levels start over. Before, the map stayed on the
  old country's view, searched the new country there and showed "nothing here" or "zoom in to see all". The
  country-dependent filters (budget, price per m², area, drawn area, near me, position) reset; the others stay.
  "Near me" outside every active country says Aqarest isn't available there yet and stays; denied location shows a
  notice and changes nothing.
- **Default country by region** (flag `default_country_by_region`, on in development and staging): `/`, `/ar` and
  `/en` redirect (302, uncached) to the visitor's remembered choice (cookie `country`, the code only), else
  `CF-IPCountry`, else the `Accept-Language` region, when active; else Jordan. Crawlers always get Jordan; a URL that
  names a country is never redirected; `?country=` overrides outside production. No IP, coordinates or events.
- **List heading:** "Properties in <area>" only while the map shows that area; at a wide zoom it names the country.
- **One price format:** building cards show "From JOD 85,000/month" like listing cards; the budget label uses the same
  currency name as the prices.
- **Rent budget per month:** with "Rent" the budget and price range compare each rent's monthly equivalent (daily × 30,
  weekly × 52/12, yearly ÷ 12) and say "per month". Budget brackets for EGP and EUR.
- **Map first load:** a loading overlay until the first pins arrive.
- **Short screens** (≤ 960 px tall): a compact hero and a map/list height that fits, so both end on the first screen.
- **Phones:** the filter row fades at its far edge while more filters are off screen.
- **Wizard step 1:** "Step 1 of N", and only the chosen group's property types.
- **Generated (seed) descriptions:** Arabic counted nouns ("غرفة نوم واحدة", "غرفتا نوم", "حمام واحد").
- **Flags screen:** search and a built / not built filter; "not built yet" said once per flag.

### Known gaps
- Price sorting with "Rent" still sorts by the stated amount, not the monthly equivalent.
- Budget brackets are still a named constant per currency (not yet a country setting).
- The country's default view is its centre and zoom; `countries` has no bounds column.
