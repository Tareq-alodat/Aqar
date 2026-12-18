## Fix — a listing's links use its own country (2026-12-18)

- The listing page builds every link and label from the listing's market (`pageCountry` from the loader), never
  the default country: the breadcrumb's root ("الكويت" on a Kuwait listing) and its link, each area link, "View on
  map" and the building section's map link. Helpers in `app/modules/listings/listingLinks.ts`.
- The header's logo and "Explore", the phone menu's "Explore" and the footer's map link open the page's own country
  (`usePageCountry`: the URL's country, else a loader's `pageCountry`, else the default market).
- A map link whose `area=` belongs to another active country (old links built with the wrong country) redirects to
  that country's map with the same query instead of showing an empty map; the dropdowns then show the area.
- Tests: unit (`listingLinks.test.ts`, `usePageCountry.test.ts`), e2e journey 15 (Kuwait listing → breadcrumb →
  Kuwait map, governorate dropdown on the area's governorate; the cross-country redirect).

### Known gaps
- New drafts are still created in the default country (`createDraft` with `DEFAULT_COUNTRY` in
  `submission.server.ts` and `api/myListings.ts`): there is no market choice in the wizard yet.
- After login/logout, the 404 page, "How we order" and the register page's default phone country still use the
  default market: no item country is known there.
