## Milestone 7d — Review tools and the DLS land parcel (2026-11-30)

SPEC §2.4, §9, §18 (split 7d / 7e / 7f), §28.2, §28.5, §29.3.

- **Migration** `…_review_tools_dls`:
  - **`jo_land_parcel` takes the DLS parts:** directorate (name or number), village (4 digits), basin (3), hay (3, `000` = none), parcel (5), plus apartment for units in a building.
  - **Key and parts:** `value_normalized` is the 15-digit parcel key (`/apartment` for units), and `property_identifiers.parts` keeps the parts.
  - **Old rows** (names only) are kept and flagged `needs_dls_numbers`; a CHECK enforces the key format.
  - **New tables and settings:** `property_identifier_dls_checks` (administrative price, DLS computed area, parcel point, who/when); `listing_price_proposals`; `countries.dls_area_tolerance_pct` (5), `dls_pin_distance_m` (150) and `default_max_open_listings` (30).
- **Identifiers** (`identifierService`):
  - **Normalizing:** fixed-width, zero-padded numbers; a required group (the directorate as a name or a number); a default (hay `000`).
  - **Matching:** duplicate = same key; same building = same key with another apartment. Legacy rows and drafts are left out.
  - **Wizard:** widths, the `000` placeholder, a "name or number" hint and a notice for old-format rows.
  - **Verification:** cleared only when the value changes.
- **Review** (`dlsService`):
  - **Identifier panel:** parts, the parcel key, duplicates and same-building listings (linked when in scope, otherwise only a count), and the latest DLS check.
  - **Two checks:** area (land: its area; types on their own plot: the land area) against the country tolerance, and the true pin's distance from the DLS point.
  - **Verify form:** the assignee or the super_admin copies the figures by hand from maps.dls.gov.jo; audited, with the point stored as "[changed]".
  - **Queue flags:** duplicate parcel, DLS warning, DLS numbers missing.
- **Staff edit** (`staffEditService`, page `/:lang/backoffice/listings/:id/edit`, `PATCH /api/v1/backoffice/listings/:id`):
  - **Who and what:** the assignee or the super_admin edits a pending or published listing with the wizard's steps. Photos can be removed or reordered, not added.
  - **One save:** one transaction, one audit entry and one notification to the lister; a stale version gets 409 `edit_conflict`.
  - **Price:** editable on pending listings. On published listings it is refused (409 `price_needs_proposal`).
- **Price proposals:**
  - **Staff:** send one from the review page; a newer one supersedes the open one.
  - **Lister:** notified, accepts or declines on `/:lang/account/price-proposals/:id` (or the API). Accepting changes the price and writes price history; the proposer is notified. All of it is audited.
- **Bulk approve:** queue checkboxes, at most 50. Each listing goes through the normal approval (audited with `bulk: true`). Listings needing a confirmation or showing a warning are skipped, with the reason listed.
- **Country settings** (`/:lang/backoffice/settings`, super_admin, audited): review deadline, licence grace days, default workload cap (new supervisors take it from their country), DLS area tolerance and pin distance.
- **Seed:**
  - identifiers in the DLS format: a verified land parcel whose DLS check triggers both warnings, a verified villa with a clean check plus its duplicate typed differently, three apartments in one building;
  - a pending duplicate (queue flag) and a pending same-building listing;
  - one old-format row.
- **Tests:**
  - **Unit:** key building, padding, widths, groups, units.
  - **DB/HTTP:** key storage and the CHECK, matches by scope, queue flag and bulk approve skips, the DLS checks and the verify action (rights, audit), area check by type and tolerance, staff edit (one audit, notification, price history, 409 conflict, published price refused, lister refused), price proposals (supersede, accept/decline, strangers 404), settings (ranges, audit, default cap), and no parcel data in public output.

### Known gaps
- The DLS figures are entered by hand; automated lookups need an official DLS agreement [P3].
- The aggregated administrative price and the land indicators are built in 12b; the AML price-gap input comes in milestone 11.
- Staff can't add photos (only remove or reorder).
- Users, contact numbers, address fields and the audit-log browser are 7e; the boundary viewer and counts are 7f.
