## UI-3 — listing page, floor plans, listing reports and the quick-login list (2026-12-13)

SPEC §14.10 (UI-3), §10, §4.4, §22.4, §28.2, §39.

- **Listing page restyled to the design** (`Listing-AR-*`): the type and property-type badges with their icons and the reference number, the title with the area line, the gallery full width, a price card (asking price at 36 / 44 in ink, price per m² at the end), the features as icon tiles with the description in the same card, and every section as a card.
- **Photo counter** on the gallery: a card pill at the inline start, "3 / 12" in Western digits, photos only.
- **Floor plans** (SPEC §4.4): `property_images.kind` (`photo` | `floor_plan`), each kind with its own order (photos 0–19, plans 0–2, unique per listing and kind). Plans never become the cover, are not counted in the 20 photos and are not needed to submit; the search, moderation and draft cover thumbnails read photos only. The listing page shows a **Photos / Floor plans** switch when a listing has plans (the same viewer, plans shown whole, their own counter); the back-office review shows them too.
- **Floor-plan upload in the wizard**: an optional section on the photos step (up to 3, same pipeline as photos), part of the listing-intake wizard, so it shows only with `LISTING_INTAKE` on; the server refuses `?kind=floor_plan` otherwise.
- **Report a problem with this listing** (flag `listing_reports`, env `LISTING_REPORTS`, on in development only): a link in the listing page's side column opens a dialog with the five reasons and an optional note (≤ 500). `POST /api/v1/listings/:id/reports` for visitors and users: published or reserved listings in an active country, 5 an hour per IP, one per listing per day (by account, or by IP hash for visitors). New table `listing_reports`; a report never changes the listing. The assigned supervisor gets a `listing_report` notification.
- **The supervisors' report queue**: `/:lang/backoffice/reports` (Open / Handled / Dismissed, oldest open first) and `/api/v1/backoffice/reports`, in scope only, the note masked like listing text, the reporter shown only as "signed-in user" or "visitor". Handling or dismissing (optional note) writes `status_history` and `audit_log` in one transaction; out of scope is 404, staff never act on their own listing. A "Reports" entry with the open count in the back-office navigation while the flag is on.
- **Area links**: each breadcrumb part opens the map on that area (`area=` with the view fitted to its box); the last part is the current page.
- **Price indicator** (designed now, data from 12b): the asking-price index's range as a band, the asking price as a marker that slides in once (400 ms, off under reduced motion), the pill with an icon, the neutral classification (only at high or medium confidence) and the 3-bar confidence glyph, the basis line and "reference estimate, not an official valuation". No number at insufficient confidence.
- **"زارها مندوب Aqarest / Visited by an Aqarest supervisor"** (designed now, visits come with milestone 9): the same badge for every visited listing and a section with the date, what matched and the §22.4 wording (not ownership, not freedom from mortgage or seizure). No supervisor name.
- **Watch listing** (designed now, milestone 8): the button for a followed listing.
- **Tenure and service charge slot** in the features grid (the fields come with 7g).
- The price indicator, the visited badge and Watch listing are hidden by `app/modules/listings/notYet.ts` (`NOT_YET`, the UI-2c pattern) until their milestones; `/:lang/dev/listing-ui` (outside production builds only; `check:client` fails if it is in one) shows them with sample values.
- **Quick-login list** on `/:lang/login` styled as designed: a dashed warning panel, one row per account with its initial, name, e-mail, role and a "Log in" button (no more raw-button exception). Still development/staging only: the gates and `check:client` are unchanged.

### Tests
- DB: reports (visitor and user once a day, the listing unchanged, the notification, validation, listings off the market, the IP limit, flag off = 404), the queue (scope, masked note, no reporter, 401/403), handling (status history, audit, 404 out of scope, 409 twice), floor plans (apart from photos, cover unchanged, at most 3) and the floor-plan upload refused with the intake flag off.
- Unit: the `LISTING_REPORTS` default per environment, `NOT_YET`, the indicator rules (bars, classification only at high/medium, the scale, the neutral wording) and the new notification kind's snapshot.

### Known gaps
- The price indicator, visit badge and Watch listing show no real data until 12b, 9 and 8; the tenure and service-charge fields come with 7g.
- Floor plans are added and deleted, not reordered (at most 3, in upload order); staff edits do not upload plans.
