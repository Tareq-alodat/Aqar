## Fix — new listings are created in the right country (2026-12-18)

- Draft creation no longer uses `DEFAULT_COUNTRY` (SPEC §7, owner decisions 2026-12-18):
  - **Office members** are not asked: the listing takes the organization's countries (its office area's country
    plus extra countries the super_admin approves). One country → no question; several → the member picks one
    for each listing. An office with no country cannot start a listing (`organization_country_missing`), never
    Jordan.
  - **Individuals** pick the country as the first, required field of the location step (active countries,
    pre-filled from the header's country). The areas, map, address fields, identifiers and currency follow it;
    changing it clears the pin and the address.
  - **The pin must be in the chosen country** (server check on save and again on submit, offices too): field error
    "الموقع على الخريطة خارج الدولة المختارة".
  - **The country is fixed once the listing is submitted** (a later change = a new listing).
  - `POST /api/v1/my/listings` takes `country`; an individual without it gets `400 country_required`.
- **Additive migration** `20261226000100_organization_countries`: a new table for an office's extra approved
  countries. Nothing existing changes, no data rewritten. Back office: "Office countries" on the organization page
  (super_admin adds or withdraws one with a reason, audited as `org_country_added` / `org_country_removed`).
- `npm run listings:country-report` (read-only): listings whose country does not match their pin, by status.
- Tests: `server/modules/listings/listingCountry.db.test.ts` (office in Kuwait, office without a country, office in
  two countries, individual chose Kuwait, no country, Jordan pin with country Kuwait refused, change and lock,
  supervisors don't list), e2e journey 16 (an individual's Kuwait listing to the Kuwait map; an office member is
  not asked).
