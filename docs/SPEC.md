# AQAR (عقار) — Product & Technical Specification

Map-based real estate website for Jordan and the Gulf, Arabic-first (RTL) with English (LTR).

> This spec replaces the original Replit prompt. Build it **one milestone at a time** (see §18).
> Phase 1 = everything not marked **[P2]**. Phase 2 items are specified so the data model is ready for them, but they are not built in phase 1.

---

## 0. Key decisions

| Topic | Decision |
|---|---|
| Product shape | **The map is the website.** Home page = map search. List views exist, but every search is map-driven. |
| Frontend | React 19 + **React Router v7 (framework mode, SSR)** + TypeScript + Vite + Tailwind CSS |
| Backend | Node.js + Express, hosting the React Router request handler **and** a REST API at `/api/v1` (one server, one repo) |
| Database | PostgreSQL 16 + **PostGIS** |
| Maps | **MapLibre GL JS** + **OpenFreeMap** vector tiles (style URLs from env) — no paid APIs |
| Markets | Multi-country. Phase 1 launches **Jordan**; Saudi Arabia, Kuwait, UAE exist in the schema with `is_active = false` |
| Currency | One currency per country (JOD, SAR, KWD, AED). Not selectable per listing. All searches are scoped to one country. |
| Roles | `super_admin`, `supervisor` (AQAR employees with a geographic scope), `agent` (brokers and companies; registration needs approval), `owner`, `financier` [P2]; visitors browse without an account (§3). |
| Supervisors | Every listing is **assigned to the supervisor whose scope contains its area**; all communication with interested users goes through that supervisor. Listers never receive buyers' contact details (§3, §8). |
| Offers | **Phase 1**, through the supervisor; minimum offer per country (default 80 % of the listed price). The public sees only the number of approved offers and the highest approved amount — never names. Replaces the owner-chosen `offers_visibility` (§21). |
| Location privacy | **Every listing is shown publicly as an approximate area** (~300 m), for all property types (no owner choice). The owner places the exact pin; the supervisor shares the exact location and map link with the client when a viewing is confirmed (§22). |
| Dev environment | VS Code + Claude Code, PostgreSQL/PostGIS via Docker, `.env` for secrets |
| Software & services | **All software is free / open source; only hosting is paid.** No paid third-party services or APIs. |
| Hosting | **One Linux VPS** (provider TBD, e.g. GoDaddy VPS) running **Node 24 LTS** (app), **PostgreSQL 16 + PostGIS** (database) and **Caddy** (reverse proxy, automatic HTTPS). Port read from `process.env.PORT`. `engines.node` is `>=24 <25` (Node 24 LTS). |
| Production database | PostgreSQL 16 + PostGIS **on the same VPS**, connected via `DATABASE_URL` (listening on localhost only), with the **`postgresql-contrib`** package installed (the `pg_trgm` extension used by text search, §5.6). Docker PostGIS (`docker-compose.yml`) is for local development. |
| Image storage | Always behind the storage interface. **`LocalDiskStorage` in development and production** — on the VPS, files live on its disk under `UPLOAD_DIR` and are served at `/uploads`. |
| Backups | **Nightly** `pg_dump` of the database and a copy of `UPLOAD_DIR` and `PRIVATE_UPLOAD_DIR` (private files, encrypted at rest: useless without `ENCRYPTION_KEY`, which is kept separately), kept off the VPS (destination TBD with the provider). |
| Revenue model | **Commission on deals, paid by the lister only** (never the client), per lister type (§19.2): direct owners/developers 1 % of a sale, 3 % of the first year of an annual lease, 1 % of the first year of an investment lease (تضمين); real-estate companies and brokers 25 % of their declared commission, at least 0.5 % of the final price. No commission on renewals after the first year or on exchanges. **Short-term rentals** (daily/weekly/monthly, under a year): no commission, an **annual subscription per account** by number of listings (JOD 5–50, §19.3). All rates, minimums and tiers are per-country settings, stored per listing/deal when they apply; sales tax (16 %) added when registered. The lister gives **explicit consent** to the terms and the stated commission before submitting (§19.4). Supervisors earn a share of AQAR's collected commission (employee 0.5 %, collaborator 5 %, §19.5). Collected manually in phase 1 (bank transfer / CliQ, proof required, confirmed by super_admin); online payment [P2]. Waivers, downward price corrections, refunds and cancellations need super_admin approval. Terms `2026-12-v2` (`docs/legal/commission-terms-2026-12-v2.md`) go live with milestone 10b. Brokerage licensing and the terms need legal review per country before charging (§29.6). |
| Social publishing | Approved listings are posted to the company's Facebook Page and Instagram business account per country; comments and DMs about them become enquiries for the supervisor (§30, milestone 13b). Meta Graph API (free); Meta business verification and app review first. Other networks [P2]. |
| Currency | Listings stay in their country's currency. Other currencies are a **display conversion only**, marked "≈", no margin (§24). |
| Financing | Phase 1: an estimate calculator on the listing page. Licensed banks and financial brokers as financing providers are **[P2]**; AQAR takes no fee from them (§25). |
| Market intelligence | **Aqar Intelligence** (§28): phase 1 has reference baselines (seeded from public sources, replaced by platform data at 30+ approved listings) and per-listing indicators labelled "reference estimate, not an official valuation" (milestone 12b). Paid indicators, the Partner API and the public index are [P2]. Aggregated and anonymised only. |
| AML/CFT | AQAR is a reporting entity under Law No. 20 of 2021 (§29): customer due diligence and risk flags at the deal stage (milestone 11), a `compliance_officer` with confidential cases (11b), no tipping off. Required at launch; legal points in §29.6. |
| Workflows | **Fixed, predefined in code** (no configurable workflow/SLA/permission engine in phase 1). Every status change is stored with actor, time and reason, so an engine can be added later (§26). |
| Text search | **PostgreSQL only**: full-text search (`arabic` / `english` configs) + `pg_trgm` + an Arabic normalization function (§5.6). No Elasticsearch or paid search service. |
| Email | A **free-tier** email provider (to be chosen; free products only) for verification, password reset and security notices (§20). No SMS in phase 1 (SMS is always paid). |

---

## 1. Tech stack details

- **Language:** TypeScript everywhere (`strict: true`).
- **Routing/SSR:** React Router v7 framework mode. Public pages (map, listing detail, SEO pages) are server-rendered. Use loaders/actions for page data; the same service layer also backs `/api/v1`.
- **Server:** Express app using `@react-router/express`. Mounts:
  - `/api/v1/*` → REST API (JSON, used by client-side map interactions and future mobile apps)
  - `/uploads/*` → static images from `UPLOAD_DIR` (`LocalDiskStorage`); in production Caddy serves this path straight from disk
  - `*` → React Router handler
  - socket.io on the same HTTP server **[P2]**
- **DB access:** Knex (migrations + query builder). PostGIS operations via parameterized `knex.raw` with `?` bindings. **Never** string-concatenate SQL.
- **Validation:** Zod schemas shared between client and server (`/app/shared/schemas`).
- **Styling:** Tailwind CSS using logical utilities (`ps-`, `pe-`, `ms-`, `me-`, `start-`, `end-`, `text-start`) plus `rtl:`/`ltr:` variants. No left/right utilities for layout.
- **State:** Zustand for client-only state (map view, filters, compare tray [P2]). URL search params are the source of truth for map position and filters.
- **i18n:** URL-prefixed locales `/ar/...` (default) and `/en/...`. Translation files `app/i18n/ar.json`, `app/i18n/en.json`. `<html lang dir>` set server-side from the locale.
- **Images:** `sharp` on upload → WebP, max 2000 px long edge + 400 px thumbnail. Storage behind an interface: `LocalDiskStorage` (VPS disk under `UPLOAD_DIR`) in development and production. Code outside the storage service must not assume files live on local disk, so another backend can be added later without touching callers.
- **Map:** `maplibre-gl` 6, built-in GeoJSON clustering, `terra-draw` (MapLibre adapter) for draw-to-search. Arabic labels: MapLibre 6 shapes Arabic and orders RTL text itself, so the (now deprecated) RTL text plugin is not loaded. Basemap labels are rewritten to the page language (`name:ar` / `name:en`, falling back to `name`). The map worker is served as a bundled asset (`setWorkerUrl`); pin images come from `setMissingStyleImageResolver`.
- **Tiles:** **OpenFreeMap** (free, no API key); dark/light style URLs from `MAP_STYLE_URL_DARK` / `MAP_STYLE_URL_LIGHT`. Show the OpenFreeMap / OpenMapTiles / © OpenStreetMap attribution. Do **not** use `tile.openstreetmap.org` (usage policy) or paid tile providers.
- **Scheduled jobs:** run inside the app process (one VPS process): overdue reminders every 15 minutes (§26), exchange rates daily (§24). No external scheduler or queue in phase 1.
- **Testing:** Vitest (unit/service), Playwright (a few critical flows) — added from milestone 2 on.

---

## 2. Markets & geography

### 2.1 Countries
`countries (code PK char(2), name_ar, name_en, currency char(3), currency_decimals smallint, phone_prefix, default_center geography(Point,4326), default_zoom, is_active)`

Seed: `JO` (JOD, 3 decimals, active), `SA` (SAR, 2), `KW` (KWD, 3), `AE` (AED, 2) — Gulf inactive in phase 1.

### 2.2 Administrative areas (hierarchy + boundaries)
`admin_areas (id, country_code FK, parent_id FK nullable, level FK → address_fields.key, name_ar, name_en, name_en_reviewed bool, slug, boundary geography(MultiPolygon,4326), centroid geography(Point,4326), source ENUM[osm, generated, manual], source_ref, is_active)`

- **Levels are per country**, not a fixed list: they are the area-backed fields in the country's address settings (§2.3), in order. Jordan: governorate → city → area. Kuwait (later): governorate → area → block. A child's parent is the area one level up that contains it; if a level is missing, the next one up.
- GIST index on `boundary`. Unique `(country_code, parent_id, slug)` (nulls not distinct).
- `centroid` is `ST_PointOnSurface` (always inside the shape), used for labels and the nearest-area fallback.
- **Pin → location:** when a listing pin is set, the server finds the deepest `admin_area` whose boundary contains the point (`ST_Covers`) and stores `admin_area_id`. Higher levels are derived by walking up `parent_id`. The owner never types a location hierarchy.
- **Boundary data:** imported by `scripts/import-boundaries.ts` from GeoJSON files in `data/boundaries/{country}/` (sources, queries, dates and licences recorded in `data/boundaries/{country}/SOURCES.md`). `source` records where each boundary came from: `osm` (OpenStreetMap, ODbL — the site credits "© OpenStreetMap contributors"), `generated` (derived by the import, e.g. nearest-point cells), or `manual` (drawn by the super_admin). Generated boundaries are meant to be replaced by the super_admin later; boundary editing is **[P2]**, phase 1 ships with a read-only boundary viewer.
- **Jordan:** governorates = OSM `admin_level=4`. Cities = union of the city's OSM districts (`admin_level=5`): Amman = Qasabah + Marka + Quaismeh + Al-Jami'ah + Wadi Essier; Irbid, Zarqa, Aqaba = their Qasabah district. Amman areas = one cell per OSM neighbourhood point (`place=neighbourhood`, 146 points; nearest-point/Voronoi cells clipped to the Amman city boundary), plus Jubeiha (not in OSM); the 21 Greater Amman municipal districts (`place=suburb`, e.g. منطقة تلاع العلي) are not imported — they are recorded in `SOURCES.md` for a later optional level between city and area; an area with a real OSM polygon (e.g. Dabouq) keeps it. English names missing in OSM are transliterated from Arabic with `name_en_reviewed = false` for review by the super_admin.
- Fallback: if a pin falls outside every boundary, store the nearest area (`ST_Distance` to centroid, within 5 km) and flag the listing for review by its supervisor.

### 2.3 Address fields (configured per country by the super_admin)
The super_admin decides which fields describe an exact address in each country, in what order, and who may see them.

- `address_fields` — catalog of every field the platform supports: `key PK`, `kind ENUM[admin_area, text, number, identifier]`, `label_ar`, `label_en`, `pattern` (optional regex), `strip_leading_zeros bool` (identifiers).
  - `admin_area` fields (governorate, city, district, area, block) are filled from the pin (§2.2), never typed.
  - `text` / `number` fields (street, avenue, building number, floor, unit number, postal code) are typed by the owner.
  - `identifier` fields are property/unit identifiers (§2.4).
- `country_address_fields (country_code, field_key, position, is_required default false, visibility ENUM[public, exact_only, admin_only], map_min_zoom, is_active)`, PK `(country_code, field_key)`. `map_min_zoom` applies to `admin_area` levels (map drill-down, §5.2). `visibility` applies to `text`/`number` fields: `public` = shown on the listing page; `exact_only` = never public (every listing is public as an approximate area, §4.3) — the supervisor shares it with the client when a viewing is confirmed (§22); `admin_only` = never public. Identifiers are never public regardless.
- Typed (non-identifier) values are stored in `properties.address jsonb` (`{field_key: value}`), validated by a Zod schema built from the country's settings.
- Jordan default: governorate, city, area (from pin) · street, building number (`exact_only`, so not public) · apartment number (`admin_only`) · land-registry identifier (§2.4). No floor field: the floor is the public feature `floor_number` (§4.1).

### 2.4 Property identifiers (GIS / unit IDs)
`property_identifiers (id, property_id FK, country_code FK, scheme FK → address_fields.key, value, value_normalized, verified_by FK users nullable, verified_at nullable, created_at)`, unique `(property_id, scheme)`, index `(country_code, scheme, value_normalized)` for duplicate detection (supervisors and the super_admin see "other listings with the same identifier").

- **Only property/unit identifiers — never personal civil IDs.** E.g. Kuwait PACI address number (الرقم الآلي للعنوان), never الرقم المدني.
- Schemes: Jordan land registry `jo_land_parcel`, Kuwait `kw_paci`, Saudi National Address short code `sa_national_address`. UAE schemes depend on the emirate (Makani is Dubai only) and are deferred.
- **`jo_land_parcel`** follows the Department of Lands and Survey (DLS) parcel information screen (maps.dls.gov.jo) (milestone 7d):
  - **Parts:** directorate (name and/or number; one of them required), village (name + **4-digit** number), basin (name + **3-digit** number), neighbourhood/hay (name + **3-digit** number; empty = **000**, none), parcel number (**5 digits**) and, for units in a building (apartment, hotel apartment, office, clinic, shop, showroom, §4.1), the apartment/unit number. **Numbers are required, names optional.** Numbers are zero-padded to their width; longer numbers are refused.
  - **DLS parcel key** = village(4) + basin(3) + hay(3) + parcel(5), e.g. `017900900000042`, stored as `value_normalized` (plus `/apartment` for units). The parts as entered are kept in `property_identifiers.parts` (jsonb) for editing and display; a CHECK keeps the key format.
  - **Duplicate = same parcel key (+ apartment).** The same key with different apartments is a **same-building** hint, not a duplicate.
  - **Rows saved before the DLS format** (names only) are kept with `needs_dls_numbers = true`: left out of matching, shown to the lister ("enter the DLS numbers") and the reviewer; the listing can't be resubmitted until the numbers are entered. The seed is in the new format.
- **Normalization** (`value_normalized`, applied to each part separately for multi-part schemes): trim and remove whitespace, convert Arabic-Indic (`٠-٩`) and Persian (`۰-۹`) digits to Western, uppercase Latin letters, strip leading zeros where the scheme allows (`strip_leading_zeros`).
- **Who sees them:** owners and agents enter and see identifiers on their own listings; supervisors see those of listings in their scope; the super_admin sees all; financiers see them for listings in financing requests addressed to them [P2, §25]; **never public** (no public API response, loader data, or rendered HTML). Optional by default; the super_admin can mark a scheme required per country.
- **Verification and the DLS record (milestone 7d):** the listing's assigned supervisor or the super_admin (never on their own listing) checks the parcel **by hand on maps.dls.gov.jo** and records it: the **administrative price** (JOD/m², السعر الإداري), the **DLS computed area** (m², the computed area, not the registered area) and the **DLS parcel point** (lon/lat). `property_identifier_dls_checks (id, identifier_id FK, property_id FK, value_normalized (the value checked), admin_price_per_sqm numeric(14,3), currency, dls_area_sqm numeric(12,2), dls_point geography(Point,4326), note, checked_by FK, checked_at)`; the latest check of the current value counts. Recording one marks the identifier verified (`verified_by`, `verified_at`) and is audited (`identifier_verified`: price and area, the point as "[changed]"). Changing the identifier's value clears the verification; saving the same value keeps it.
- **Checks shown to the reviewer** (review screen, a queue flag, and bulk approve skips the listing):
  - **Area:** the listing's area differs from the DLS area by more than `countries.dls_area_tolerance_pct` (default **5 %**). Land compares its `area_sqm`; types on their own plot their optional `land_area_sqm` (§4.1); other types are not compared.
  - **Pin:** the listing's true pin is farther than `countries.dls_pin_distance_m` (default **150 m**) from the DLS parcel point.
  - **Matches:** duplicates and same-building listings; a supervisor sees the ones in their scope (linked) and only a **count** of the others.
- **Privacy:** the parcel key, the DLS point and the per-parcel administrative price are **staff only and never public** (same rule as identifiers; CLAUDE.md rule 2). Administrative prices may feed Aqar Intelligence only **aggregated by basin or area** (§28.2), never per parcel.
- **No scraping:** nothing is fetched from maps.dls.gov.jo automatically; staff enter the figures. Automated lookups need a future official data agreement with DLS **[P3]** (§28.5).

---

## 3. Users & roles

JWT auth (details in §13). Roles (`users.role`): **`super_admin`**, **`supervisor`**, **`agent`**, **`owner`**, **`compliance_officer`** (from milestone 11b, §29) and **`financier`** [P2] (the value exists from phase 1; §25). Visitors browse without an account. `super_admin` replaces the former `admin` role.

| Role | Who | Rights |
|---|---|---|
| **super_admin** | AQAR management | Everything: all countries and areas; creates supervisors and sets their scopes; reassigns listings; suspends/reactivates agents and users; country settings (address fields, contact numbers, commission rate, supervisor share, minimum offer, cancellation fee); confirms payments; approves waivers, downward final-price corrections, refunds and deal cancellations (§19); approves financiers [P2] |
| **supervisor** | AQAR employees, **created only by the super_admin** | Works **only within their geographic scope**: reviews agent registrations, moderates and is assigned listings, handles enquiries, viewings, offers and deals, records payments with proof; sees the lister's real phone for listings in scope (audited, §8). Has a **work mobile number** (an AQAR number) on their profile — the public contact for their listings |
| **agent** | Real-estate companies (licensed offices) and, from milestone 10b, **brokers** (unlicensed, verified by staff) — `users.lister_type` `company` / `broker` (§19.1) | Registration needs approval (below); unlimited listings; a company agent belongs to a `company` (name ar/en, logo, licence, verified badge), a broker has no company; dashboard (§11); declares their commission on each listing and pays AQAR's share of it on deals (§19.2) |
| **owner** | Property owners, and **property developers** listing their own projects (treated as direct owners, §19.1) | Self-registers; no limit on active listings (anti-spam: `SUBMISSIONS_PER_DAY` per rolling 24 h, default 10, §7); favorites; enquiries, viewings and offers as a buyer (§21–22); listing statistics (§11); pays the commission on deals for listings they submitted directly (§19) |
| **financier** [P2] | Staff of a licensed bank or financial broker | Sees only financing requests addressed to their organisation (§25) |
| **compliance_officer** | The money-laundering reporting officer (MLRO), **appointed by the super_admin** (milestone 11b) | AML/CFT only: customer due diligence records, risk flags and confidential compliance cases, reports to AMLU (§29). Does not moderate listings or run deals |

Visitors (not logged in) can browse the map, view listings, call the listing's supervisor number, see the public offer summary and use the financing calculator. Enquiries, viewing requests and offers need an account.

**Supervisor scope.** `supervisor_scopes (supervisor_id FK users, admin_area_id FK, PRIMARY KEY (supervisor_id, admin_area_id))` — one or more areas, possibly in several countries; an area includes everything inside it (descendants). A supervisor sees only data inside their scope: listings, agent registrations, enquiries, viewings, offers, deals and payments. `supervisor_profiles (user_id PK FK, work_phone_e164, work_phone_whatsapp bool, title_ar, title_en, is_active)` — the work mobile is AQAR's number, public on listings (§8). Supervisors are never self-registered.

**Registration and approval.**
- **Owners and visitors** self-register (email verification from milestone 15, §20) and are active at once.
- **Agents / companies** (built in milestone 7c):
  - **Who applies:** someone who registers with "I'm a real-estate agent / brokerage" (an `owner` account with `users.agent_signup_at`, sent on to the registration), or an existing owner who applies later. One open registration per user; after a rejection they may apply again.
  - **Fields:**
    - office type: a **company office** or an **individual agent's own office** (registered as the company);
    - office name (ar, optional en);
    - the **Department of Lands and Survey (DLS) real-estate office licence number** (required);
    - the **licence expiry date** (required, not in the past);
    - the **commercial registration number** (required for a company office, optional for an individual's own office);
    - the office's **contact mobile** (encrypted, staff only, "show phone" audited);
    - the **office area** (an `admin_area`, which routes the review);
    - an optional logo.
  - **Documents:** a copy of the **office licence** (required) and of the **commercial registration** (required for a company office); anything else through "request more information".
    - **Formats:** images (JPEG/PNG/WebP, re-encoded) or PDF (checked by its file signature, stored as-is), at most 10 MB each.
    - **Storage:** **private and encrypted at rest** (§13), one row per file in `agent_application_documents` (replaces the `documents jsonb` column below).
    - **Who sees them:** staff in scope and the super_admin only. **PDFs download only** (`Content-Disposition: attachment`, never rendered inline). Every view is audited. The applicant sees the list of their files, not their contents.
  - **Status:** `submitted → under_review → approved | rejected (reason) | info_requested` (the applicant answers → `under_review` again).
    - **Under review:** the first time the assignee or the super_admin opens a submitted application.
    - **More information:** the reviewer picks the items to change and writes a message. The answer is refused until every requested item changed (fingerprints, as for returned listings).
  - **Routing:** the review goes to the **supervisor whose scope contains the office area** (deepest match, active, not on leave; ties → fewer open applications). Else it goes to the super_admin's queue. The super_admin may reassign with a reason.
  - **Approval:** the reviewer confirms they **checked the licence with DLS** (manually; no API), recorded as `companies.license_verified_by` / `license_verified_at`. Approval sets `role = agent` (signs the user out once, §13) and **creates** the `company` (verified) or **links** an existing one with the same licence number (one licence = one office). It publishes the logo.
  - **While pending:**
    - Someone who **registered as an agent cannot submit listings** until approved (drafts are saved).
    - An **existing owner who applies keeps listing as an owner**. Their earlier listings stay owner listings after approval (owner card, owner pays the commission), and listings submitted after approval are agent listings.
- **Office licence** (milestone 7c): the DLS licence belongs to the **office** (the `companies` row); its agents inherit its status.
  - **Reminders:** an in-app reminder to each agent every **2 days from 7 days before expiry**, until a renewed licence is approved or the grace period ends (§26).
  - **Grace period:** `countries.license_grace_days`, **default 15** (setting per country; no edit screen before 7d).
    - **During grace** the agent can still submit listings. The supervisor sees "licence expired – in grace period until <date>" on the agent's listings (queue flag and review screen). Approving them needs a "**renewal checked**" confirmation (audited).
    - **After the grace period** the agent **can't submit or resubmit** listings until a renewed licence is approved. Drafts are saved; existing listings stay and are flagged for the supervisor.
  - **Renewal:** any agent of the office submits the renewed licence: number, a **later** expiry date and a copy. It goes through the same queue, routing and decisions. Approval updates the office's licence and verification, which ends the reminders and the block.
- **Lister types** (§19.1, milestone 10b): **direct owner** (incl. developers), **real-estate company** (as above) and **broker** — an unlicensed person listing others' properties, who registers **without licence documents**; staff verify identity and reputation by hand and record who, when and what (`identity_checked_by/at`, `identity_check_notes`). Brokers are enabled per country in the settings (`countries.brokers_enabled`). Brokers and companies declare, at registration and on each listing, that they **have the owner's consent** and that **their declared commission is their actual one**.
- **Suspend / reactivate** (any user) — super_admin only, with a reason.
- **Status history** for every registration and account status change: actor, time, reason (§26).
- `agent_applications (id, kind ENUM[registration, renewal], user_id FK, company_id FK nullable (renewal: the office; registration: set on approval), applicant_type ENUM[company, individual], company_name_ar, company_name_en, license_number, license_expires_on, commercial_registration_number, contact_phone_encrypted, contact_phone_hash, office_admin_area_id FK, status ENUM[submitted, under_review, info_requested, approved, rejected], status_reason, requested_fields text[], requested_snapshot jsonb (hashes), assigned_supervisor_id FK nullable, assigned_at, review_started_at, submitted_at, answered_at, decided_by FK, decided_at, created_at, updated_at)` and `agent_application_documents (id, application_id FK, kind ENUM[license, commercial_registration, other, logo], storage_key, content_type ENUM[image/webp, application/pdf], byte_size, sha256, uploaded_by, uploaded_at, removed_at, removed_by)`. `companies` gains `kind`, `commercial_registration_number`, `license_expires_on`, `license_verified_by`, `license_verified_at`, `license_reminded_on` and `office_admin_area_id` (licence number unique, case-insensitive).

---

## 4. Listings

### 4.1 Fields
**Basic:** `title_ar`, `title_en`, `description_ar`, `description_en` (at least one language required; the missing one falls back to the other on display), `property_type` (the taxonomy below; replaces `category`), `listing_type ENUM[sale, rent, exchange]`, `rent_period ENUM[daily, weekly, monthly, yearly]` (rent only; `daily`/`weekly` are short-term rentals, see below), `price numeric(14,3)` (null allowed only for `exchange`), `currency` (copied from country, not user input).

**Property taxonomy** (built before milestone 7d; config in `app/shared/propertyTypes.ts`, one source for the database value lists, the wizard, filters, search and cards). Two levels, group → type; the group is derived from the type, not stored:

| Group | Types |
|---|---|
| Residential | `apartment`, `villa` (villa/palace), `house` (independent house), `townhouse`, `residential_building`, `hotel_apartment` (hotel apartment/suite), `room` (room/student housing, **rent only**) |
| Leisure / agricultural | `chalet`, `farm` |
| Commercial | `shop`, `office`, `clinic`, `showroom`, `warehouse` (warehouse/store), `commercial_building` (building/complex), `mixed_use_building`, `hotel` |
| Industrial | `factory` (factory/industrial facility) |
| Land | `land`, with a **required** `land_zoning ENUM[residential_a, residential_b, residential_c, residential_d, commercial, agricultural, industrial, other]` |

- **Attributes, not types:** studio, duplex and roof (penthouse) are `apartment_style ENUM[studio, duplex, roof]` on apartments (optional; null = standard); furnished stays `furnished`.
- **Fields depend on the type** (config, not hard-coded checks): e.g. no bedrooms for land, warehouses and factories; floor number only for units in a building (apartment, hotel apartment, office, clinic, shop, showroom) and rooms; floor count for whole buildings, villas, houses and chalets. Fields a type does not have are refused when saved and cleared when the type changes.
- **Land area:** optional `land_area_sqm` for every type built on its own plot (villa, house, townhouse, residential/commercial/mixed-use building, chalet, farm, warehouse, factory, hotel). The DLS area check (milestone 7d, §2.4) uses it; land listings use their own `area_sqm`. It also feeds the valuation in milestone 12b (§28.2).
- **Short-term rent** (`daily`, `weekly`): allowed for chalets, farms, hotel apartments and furnished apartments (`furnished` yes or partial). Short-term rentals are a separate commission model (§19, from milestone 11).
- **Not a property listing:** selling a business (goodwill / key money, e.g. "salon for sale") is not accepted for now.
- **Migration of existing rows:** house, apartment and villa keep their type; land gets zoning `other`; commercial becomes `shop`. Both are flagged (`needs_type_review`) for the reviewer, who corrects or confirms them on the review screen ("property type" card; assignee or super_admin; audited `listing_type_corrected`).

**Features:** `area_sqm`, `bedrooms`, `bathrooms`, `floors`, `floor_number`, `age_years`, `parking`, `garden`, `pool`, `elevator`, `furnished ENUM[yes, no, partial]`, `amenities text[]` (from a fixed tag list in i18n), and from milestone 12b the optional `finishing` and `view` (fixed lists in i18n; they feed the value-range factors, §28.2). Which of them a listing has depends on its type (above).

**Location:** `point geography(Point,4326)` (true pin), `display_point geography(Point,4326)`, `location_precision` (no longer a user setting: always `approximate`, enforced by a CHECK; the column stays for compatibility), `admin_area_id FK`, `address jsonb` (typed address fields per §2.3; replaces `street_ar/en`), `country_code FK`. Unit identifiers live in `property_identifiers` (§2.4).

**Contact:** `owner_phone_encrypted` (AES-256-GCM, pre-filled from the user's profile phone, editable per listing). The public contact is the **assigned supervisor's work mobile**; `contact_numbers` rows (including `scope = 'property'`) are the fallback (§8).

**Assignment:** `assigned_supervisor_id FK users nullable` (set on submission, §4.2; null = the super_admin's queue), `assigned_at`.

**Offers:** the owner-chosen `offers_visibility` setting is **removed** (offer visibility is fixed, §21; the column is dropped when offers are built).

**Commission (§19):** `commission_payer_type ENUM[agent, owner]` (set at submission from the submitter's role), `commission_terms_version`, `commission_terms_accepted_at` (the lister accepts the listing terms at submission — commission, and consent to share property data with licensed financiers when a buyer applies for financing, §25), and `commission_rate numeric(6,4)` — the agreed rate shown to the lister before submission and stored with the accepted terms version (set exactly when the terms are; it changes only through a new recorded agreement, §19).

**Purpose and consent (milestone 10b, §19.4):** `listing_purpose ENUM[sale, annual_lease, investment_lease, short_term_rent, exchange]` (sets `listing_type`; short-term = daily, weekly or monthly under a year), for companies and brokers `declared_commission_kind ENUM[percent, amount]` + `declared_commission_value`, the consent record in `listing_consents` (terms version, rule and expected amount shown, time, user), and `hidden_reason` (e.g. `subscription_expired`, §19.3). For terms `2026-12-v2` these replace the single `commission_rate`, which v1 listings keep.

**Prices:** the asking price is `price`; the accepted offer amount and the final price live on the deal (§23) and are never written back over the asking price.

**System:** `status`, `status_reason` (rejection or return reason; replaces `rejection_reason`), `is_featured`, `featured_requested_at`, `view_count`, `slug`, `published_at`, `created_at`, `updated_at`, `needs_location_review bool`, `close_reason ENUM[via_aqar, elsewhere, unavailable] nullable` and `closed_at` (why and when a published/reserved listing was taken off the market, §4.2).

### 4.2 Status (single vocabulary — use these exact values everywhere)

`draft → pending → published | rejected | returned`, then `published → reserved | sold | rented | archived`. **`returned`** (returned for changes) is new in the business model v2; every change is stored in the status history with actor, time and reason (§26).

- **Submit → `pending`**, and the listing is **automatically assigned** to the supervisor whose scope contains its area (the **deepest** matching scope area on the listing's area path; ties → the supervisor with fewer open listings; no match → the super_admin's queue, `assigned_supervisor_id = null`). The super_admin can **reassign** any listing (with a reason).
- **Supervisor (or super_admin) review:**
  - approve → `published` (+ `published_at`);
  - reject → `rejected` + reason (final; the lister may submit a new listing);
  - return for changes → `returned` + reason; the lister edits and resubmits → `pending` (same supervisor).
- Any lister edit to **price, pin or photos** on a `published` listing → back to `pending` (re-review). Edits to text/features stay published.
- An accepted offer → `reserved` (§21). A completed deal → `sold` (sale) or `rented` (rent) (§23). A cancelled deal → back to `published` (super_admin approval, §19).
- The lister can **archive** a listing. Archiving a `published` or `reserved` listing asks for a reason (`close_reason`, `closed_at`, audited):
  - **Sold/rented through AQAR** (`via_aqar`) → opens a **deal** for the supervisor to complete (§23): the listing is `reserved` while the deal is open; the supervisor records the final price and evidence; the listing becomes `sold`/`rented` when the deal completes. Exchange listings carry no commission at launch, so they are archived with the reason only.
  - **Sold/rented elsewhere** (`elsewhere`) / **No longer available** (`unavailable`) → `archived`, no deal.
  - Archived listings that had enquiries are listed for the supervisor's follow-up (§19).
- Overdue reviews (pending > 48 h) trigger reminders (§26).
- **Review decisions** (milestone 7b): only the assigned supervisor or the super_admin decides; another supervisor whose scope contains the listing can open it read-only. Staff never decide on their own listing (the super_admin included). Each decision updates the listing, writes `status_history` and `audit_log` and notifies the lister (in-app; email from milestone 15) in one transaction. Reject and return need a reason (shown to the lister); return also names the fields to change (type, title, description, price, features, amenities, pin, address, identifiers, photos, phone), and the reviewer may add a note for the next reviewer (staff only). Approving a listing flagged for location review needs an explicit "location checked"; approving one with contact details in its text needs an explicit "publish anyway" (they stay masked publicly, §8.1) — otherwise the reviewer returns it.

**A. The lister chooses the supervisor (milestone 7b)**
- On submission the lister **may choose** from the available supervisors whose scope covers the listing's area (shown with name and title only — no personal data). Without a choice, automatic assignment applies. The server validates the choice with `canBeAssigned` (active profile and account, area in scope, not the listing's owner, and available per B).
- On **resubmission** of a returned listing it stays with its supervisor; the lister may change to another available supervisor in scope **at most once per listing**. The full history (return reasons, requested fields, reviewer notes, supervisor changes) moves with the listing and is shown to the new supervisor. The **requested fields must have been changed** before resubmitting (checked against fingerprints stored when it was returned). A resubmission is not a new submission (no daily-limit count; the accepted terms stay unless the terms version changed).
- **Rejected listings cannot be resubmitted** (rejection is final).
- The super_admin can still reassign at any time. Every choice and change is audited (`listing_supervisor_chosen`, `listing_supervisor_changed_by_lister`).
- If the super_admin owns a listing nobody else can take, it shows "needs another reviewer"; the super_admin can assign it to any active supervisor whose scope covers the area (assigning is not reviewing).

**B. Supervisor availability: leave, workload, overdue reviews (milestone 7b-2)**
1. **Leave:** a supervisor (or the super_admin for them) records leave with start and end dates and a **backup supervisor whose scope covers theirs**. During leave they are hidden from the lister's choice, new listings skip them, and their open listings move to the backup (or to normal assignment for a listing the backup can't take), audited with reason `leave`. Contact numbers on moved listings resolve to the new assignee automatically (§8). After the leave ends only new listings come back to them; moved listings stay where they are.
2. **Workload cap:** a maximum number of open listings per supervisor (`pending`, `returned`, `published`, `reserved`); default **30**, editable by the super_admin per supervisor. At the cap a supervisor is hidden from the lister's choice and skipped by automatic assignment (fall back to the next match or the super_admin's queue).
3. **Overdue reviews:** a review deadline setting (default **48 hours**, counted from submission or resubmission). After the deadline: an in-app reminder to the assignee and the super_admin, and an "overdue" badge in the queues. After **twice** the deadline: automatic reassignment to another available in-scope supervisor (or the super_admin's queue), audited with reason `overdue`. Runs as a small in-process scheduled job every 15 minutes: idempotent, safe when two instances run, no external services.
4. The back office shows each supervisor's status (available / on leave until … / at capacity) with open and overdue counts.

Built in 7b-2 (`availabilityService`; availability rules in `scopeService`): the cap is `supervisor_profiles.max_open_listings`; the deadline is `countries.review_deadline_hours` (its edit screen comes with the 7d settings); leave days are Jordan days (`Asia/Amman`), from today at the earliest, with no overlaps, and a leave starting today moves the listings at once. The super_admin's own reassignment may go over a supervisor's cap (a deliberate decision), never to someone on leave. The 2× reassignment happens once per submission: a resubmission restarts the clock.

### 4.3 Location privacy

- **Every public listing shows an approximate area, for all property types**; there is no owner choice. `display_point` = `point` offset by a random bearing/distance of 150–300 m, **computed once when the pin is saved and stored**. Never recompute per request (averaging repeated random offsets would reveal the true point). The detail page shows a ~300 m circle, never a pin.
- `point` is **never** returned by any public endpoint or loader. Public code reads only `display_point`.
- **Who sees the exact pin:** the listing's owner/agent (in the editing flow), the supervisor of the listing's area (in scope), and the super_admin — always `Cache-Control: private, no-store`. Financiers see it for listings in requests addressed to them [P2, §25].
- **Sharing with a client:** the supervisor shares the exact location (pin and map link) and the `exact_only` address fields with a client **when a viewing is confirmed** (§22). The share is recorded on the appointment (who, when) and in the audit trail; the client sees it on their own viewing page only.
- **Address details can reveal the location as precisely as `point`.** Only `public` address fields are shown publicly; `exact_only` fields are shared as above; `admin_only` fields and property identifiers (§2.4) are never public. Public serializers use the allow-list of fields this rule permits.

### 4.4 Images
Up to 20 per listing; **at least 1 photo is required to submit, except for land** (optional, with a warning when there are none); first = cover; drag-and-drop reorder; jpg/png/webp, max 10 MB each; client-side resize before upload; server converts to WebP + thumbnail.
`property_images (id, property_id FK, url, thumbnail_url, width, height, order_index, uploaded_at)` — cover = `order_index = 0`.

---

## 5. Map search (core feature)

### 5.1 Layout
- **Desktop (≥1024px):** split view — map ~60% / results list ~40% (list on the start side: right in Arabic, left in English). Filter bar above both.
- **Mobile:** full-screen map; results in a **bottom sheet** with three snap points (peek showing count, half, full). Bottom nav: Map, Saved, Add, Profile.
- Hovering a result card highlights its pin; clicking a pin scrolls/highlights the card (desktop) or opens a mini card (mobile).

### 5.2 Behaviour
- **Search as I move the map** (toggle, default on): on `moveend`, debounce 300 ms, query by current bbox; when off, a "Search this area" button appears. Points are fetched for the view padded by 25 % on each side and cached in the browser: while the view stays inside that area with the same filters (zooming in, small pans), nothing is refetched; a truncated response is never reused. A 429 shows a gentle message and retries after `Retry-After`.
- **Draw to search:** polygon tool (terra-draw). Active polygon replaces bbox filtering; "Clear area" button restores it.
- **URL holds state:** `/ar/jo/map?lat=31.95&lng=35.91&z=12&type=sale&cat=apartment&minPrice=50000&maxPrice=150000&beds=2,3&poly=<encoded>`. Any view is shareable and restorable on refresh.
- **Country switcher** in header flies the map to the country's default center and resets currency.
- **Jump to location = area filter:** choosing a governorate/city in the jump dropdowns, the "only in" area select of the filters, or an area suggestion in the search bar (§5.6) sets the **area filter** (`area=<admin_area id>` in the URL) **and** fits the map to the area's bounds. While an area is set, the list, the count and the pins include only listings whose `admin_area` is that area or a descendant — listings outside it are hidden even inside the viewport; with "search as I move" on, results = area ∩ viewport. The area shows as a removable chip next to the search bar ("الزرقاء ×"); removing it clears `area=` and returns to viewport results. The URL is the single source of truth: the dropdowns, the filters' area select and the chip all reflect `area=` ("All governorates" clears it, "All cities" keeps only the governorate). The selected area's outline stays highlighted (primary, 2 px, 8 % fill). A link with `area=` and no map position opens fitted to the area. Clicking an area outline on the map stays zoom-only (no filter), so drill-down browsing still works. No external geocoding API in phase 1.
- **Drill-down:** area outlines and labels appear by level as the user zooms in (each level's `map_min_zoom`, §2.3) — cities first, then neighbourhoods. The full address path of the area in view (country › governorate › city › area) is shown and updates while drilling down: it is the path of the deepest area containing the map centre among the levels visible at the current zoom; each part zooms back out to that area. Clicking an area zooms to it.
- **Basemap & credit:** OpenFreeMap `positron` (light, default theme) and `dark` — both muted so the pins stand out, with water and green areas softly tinted (§14); switching theme swaps the basemap. "© OpenStreetMap contributors" (linked to the OSM copyright page) is always visible next to OpenFreeMap's own credit, never collapsed.
- **Pins:** price label in short form (`85K`, `1.2M`, `450/mo`) on a callout with a pointer tail, colour by listing type — sale `#A32A44`, rent `#1D6A9E` (white labels), exchange `#F2A93B` (dark ink) (§14) — white 2px outline and soft shadow; the hovered pin grows slightly; featured listings get an amber ring.
- **Clustering:** MapLibre GeoJSON source with `cluster: true`; cluster bubbles in the primary colour with a white count and halo, sized by count, darker on hover; click zooms in.
- Result count always visible ("124 عقار في هذه المنطقة").

### 5.3 Filters
Listing type, **property group** (chips) and **property types** within the group (multi-select), price range, area range, bedrooms (multi), bathrooms (min), amenities (pool, parking, garden, elevator, furnished), max property age, governorate/city. Sort (list only): newest, price ↑, price ↓, most viewed, price per m² ↑.

### 5.4 API
- `GET /api/v1/map/points?country=JO&bbox=minLng,minLat,maxLng,maxLat&<filters>` → GeoJSON `FeatureCollection` of `display_point`s with minimal properties `{id, price, currency, listing_type, rent_period, property_type, is_featured}` (`rent_period` for the "450/mo" label). Cap 3,000 features; if exceeded return `truncated: true` and the client shows "zoom in to see all". **Rate limit: 60/min per IP, separate from (not counted in) the general 100/min.**
- `GET /api/v1/areas/tree?country=JO` → area levels with their `map_min_zoom` and the first two levels' areas with bounds (jump-to dropdowns). `GET /api/v1/areas/outlines?country=JO&level=` → that level's boundaries simplified for display (cached; label point and bounds per area). `GET /api/v1/areas/at?country=JO&lng=&lat=&z=` → address path at a point for a zoom.
- Search state (URL, page loader and API share one Zod schema, `app/shared/schemas/mapSearch.ts`): `type, g` (property group), `pt` (property types, list; types outside `g` are dropped; links with the old `cat=` are read and rewritten as `g`/`pt`), `minPrice, maxPrice, minArea, maxArea, beds` (list; `5` = 5+), `baths` (min), `amen` (`pool, parking, garden, elevator, furnished`), `maxAge, area` (governorate/city id, includes everything inside), `sort, page`, and `poly` (encoded polyline, ≤ 100 corners, must not cross itself).
- `POST /api/v1/map/points` with `{ polygon: GeoJSON, ...filters }` for draw-to-search.
- `GET /api/v1/listings?country=JO&bbox=...|polygon=...&<filters>&sort=&page=&pageSize=20` → result cards (cover thumb, title, price, type, property type, area name, beds, baths, area_sqm).
- Spatial predicates: the map view `bbox` is a **flat lng/lat rectangle**, `display_point::geometry && ST_MakeEnvelope(..., 4326)`. That is the rectangle the map shows and the client counts pins in; a geography envelope has great-circle edges and disagreed with the pins on wide views. Drawn areas use `ST_Covers(polygon, display_point)`. Only `status = 'published'`.

### 5.5 Indexes
GIST on `properties.display_point` and on `(display_point::geometry)` (the map view bbox); btree on `(country_code, status, listing_type, property_type, price)`; btree on `(status, published_at desc)`.

### 5.6 Text search (milestone 4b)
- **Search bar** on the map page: one bilingual free-text box over listing title, description and area names (the listing's area path). Tolerant of typos and of Arabic spelling variants.
- **Arabic normalization** (`aqar_normalize_ar(text)`, an `IMMUTABLE` SQL function used both when indexing and on the query): remove diacritics (tashkeel U+064B–U+0652, superscript alef U+0670) and tatweel (U+0640); `أ إ آ` → `ا`; `ة` → `ه`; `ى` → `ي`; Arabic-Indic and Persian digits → Western; lower-case Latin.
- **Matching and ranking:** PostgreSQL full-text search (`to_tsvector('arabic', …)` for Arabic text, `'english'` for English, `'simple'` for area names) in a stored `tsvector` column on `properties` with a GIN index, plus `pg_trgm` (GIN `gin_trgm_ops` on the normalized title and area names) for typo tolerance (`word_similarity`). A listing matches on full-text **or** trigram similarity above a threshold; results are ranked by `ts_rank` and similarity. Only `status = 'published'`.
- **Location autocomplete** over `admin_areas` (Arabic and English names, normalized, `pg_trgm` index): suggestions show the area path (e.g. "عبدون، عمان"); choosing one flies the map to the area's bounds (like jump-to, §5.2) rather than filtering by text.
- **Near me:** a button that asks for the browser's location **only when pressed** (never on page load), then searches within a radius (default 2 km; choices 1/2/5/10 km) of that point with `ST_DWithin` on `display_point`. The location is not stored or logged on the server; in the URL it is rounded to 3 decimals (~100 m).
- **Search state:** new URL/API parameters `q` (free text, ≤ 100 characters), `near=lng,lat&radius=` and `in=view` in the shared schema (`app/shared/schemas/mapSearch.ts`); they combine with the filters (§5.3). Scope (milestone 4b decision):
  - `q` alone searches **the whole country** and the map fits to the results (the points response carries the `bbox` of all matches); moving the map does not change the results.
  - **"Search this area"** keeps `q` and limits it to the map view (`in=view`, so the link restores it; "Search all of {country}" goes back).
  - A drawn polygon or "near me" limits `q` to that area. **Near me and a drawn polygon are mutually exclusive**: setting one clears the other (a URL with both keeps the polygon; the API answers 400).
  - Choosing an autocomplete suggestion flies the map there; with a country-wide `q` it switches to `in=view`.
  - Text searches sort by **relevance** (`sort=relevance`, "Best match": `ts_rank` + word similarity) unless another sort is chosen.
- **Type words:** words that name a property type ("شقة", "شقق", "villas", "شقق فندقية"…, in the type config) become a type filter and are removed from the text; an explicit `g`/`pt` filter wins over them. A query that is only a type word still fits the map to its results.
- **Matching details:** every word of the query must match (full-text in any of the three configs, or trigram word similarity ≥ 0.6 for typos); stop words ("في", "in") are skipped. Index columns `properties.search_tsv` / `search_norm` are kept by triggers (titles, descriptions, area path; refreshed when an area on the path is renamed or moved); `admin_areas.search_norm` is a generated column. **Contact details** written into listing text (§8.1) are removed before indexing (`aqar_strip_contacts`), so they are never searchable.
- **API:** `q` / `near` on `GET /api/v1/listings` and `/api/v1/map/points`; `GET /api/v1/areas/suggest?country=JO&q=` → up to 8 areas with path and bounds. Points and listings keep their limits (§13); **`/areas/suggest` has its own limit, 120/min per IP**, not counted in the general one, so typing does not use it up. Request logs redact `near`, `lat` and `lng`.
- **Constraint:** PostgreSQL only (built-in full-text search + `pg_trgm`); no Elasticsearch or other search server, and no paid search API.

---

## 6. SEO pages

Google cannot read a map, so the site also generates server-rendered landing pages that link into the map:

- **Area pages:** `/ar/jo/amman/abdoun/apartments-for-sale` (country / city / area / `{type}-for-{sale|rent}`, with a plural slug per property type from the type config, e.g. `apartments`, `hotel-apartments`, `land`, and per group, e.g. `commercial`), with H1 like "شقق للبيع في عبدون", a server-rendered list of listings, a static-position map preview, and a "عرض على الخريطة" button opening the map at that area's bounds with filters applied.
- **Listing detail:** `/ar/property/{id}-{slug}` — SSR, `<title>`, meta description, Open Graph image (cover), JSON-LD (`schema.org` `RealEstateListing` / `Offer`), canonical URL.
- `hreflang` alternates for ar/en on every page; `sitemap.xml` generated from published listings and area pages; `robots.txt`.
- Only render area pages that have ≥1 published listing (avoid thin pages).

---

## 7. Listing submission (multi-step form)

1. **Type:** property group, then type (§4.1), listing type (and rent period); the listing types and rent periods offered follow the type.
2. **Location:** pick governorate/city to fly the map, then **drop/drag a pin**. Show the detected area path live (server lookup). Fill the country's typed address fields and property identifiers (§2.3–2.4; required ones as configured by the super_admin), with a note on which are never shown publicly. The lister sees their exact pin and a preview of what the public will see: the approximate area (~300 m circle) around the stored public point. There is no exact/approximate choice (§4.3).
3. **Details:** price, area, the type's fields (§4.1: zoning for land, apartment style, land area for types on their own plot), amenities, titles/descriptions (ar/en tabs).
4. **Photos:** upload, reorder, choose cover.
5. **Contact & review:** confirm phone (shown with note "لن يظهر رقمك للعامة"), summary, from milestone 10b the **commission box** (the platform's rate and the expected AQAR commission; for companies and brokers their declared commission, 25 % of it and the 0.5 % minimum; for short-term rentals the subscription tier and status; link to the terms) and the **consent checkbox**, unticked by default, without which submit stays disabled and the server refuses (`terms_consent_required`, §19.4), **accept the listing terms** (required checkbox, link to the terms page in Arabic and English: commission §19, and data sharing with financiers §25), submit → `pending` and assigned to the area's supervisor (§4.2). (The offers-visibility setting is removed, §21.) The listing stores `commission_payer_type`, `commission_terms_version` and `commission_terms_accepted_at`.

**From milestone 10b (§19.4):** step 1 asks the **purpose** (sale / annual lease / investment lease / short-term rental / exchange), which sets the listing type, and companies and brokers enter **their commission** (percentage or amount).

Drafts autosave (`status = draft`; at most 10 drafts per user). No limit on active listings; each user may submit at most `SUBMISSIONS_PER_DAY` listings per rolling 24 h (default 10; counted from the database at submit, 429 with `Retry-After`). The phone in step 5 is shown masked (e.g. `+962 •••••••67`) with "use a different number"; a new number goes only into the submit request and is never sent back to the page (§8). Commission terms: version `2026-12-v1` (the reviewed text in `docs/legal/commission-terms.md`; it replaced the placeholder `2026-11-draft`); `2026-12-v2` (`docs/legal/commission-terms-2026-12-v2.md`) replaces it in milestone 10b, together with `COMMISSION_TERMS_VERSION`. The review step shows the commission rate the listing will be submitted with. From milestone 15, submitting requires a **verified email** (§20); until then, submission is allowed without it. Agents can submit only once their registration is approved (§3). Drafts can be saved either way.

---

## 8. Contact privacy & proxy numbers (critical)

- **All communication with interested users goes through the listing's supervisor.** Listers (agents and owners) **never receive buyers' contact details**; buyers never receive the lister's.
- **Public contact number** on a listing (server-side `resolveContactNumber(listing)`):
  1. the **assigned supervisor's work mobile** (`supervisor_profiles.work_phone_e164`, an AQAR number, with WhatsApp if enabled);
  2. if no supervisor is assigned (or the profile is inactive), the `contact_numbers` fallback in order: property-level number → the listing's `admin_area`, then each ancestor (area → city → governorate) → country → global default.
- Public page shows the resolved number with **call** and **WhatsApp** buttons.
- Lister's real phone stored **AES-256-GCM encrypted** (`ENCRYPTION_KEY` from env; IV + auth tag with the ciphertext), plus `owner_phone_hash` (HMAC-SHA256, indexed) for search without decrypting.
- Phones are normalized to E.164 for the listing's/user's country before encrypting and hashing (`normalizePhone(input, countryCode)` in `app/shared/phone.ts`, prefix = `countries.phone_prefix`). Accepted input: the local formats — JO mobile `07[789]XXXXXXX` with or without the leading `0`, JO landline `0[2356]XXXXXXX` (leading `0` required); KW 8 digits; SA/AE mobile `05XXXXXXXX` or `5XXXXXXXX` — or international `+`/`00`; spaces, dashes, brackets, Arabic-Indic digits and a trunk `0` after the country code are tolerated. Jordanian numbers must be a 077/078/079 mobile or a 02/03/05/06 landline however they are typed (including `+962…`). Only the normalized form is hashed. A phone is optional at registration and required when submitting a listing.
- **Who may see the lister's real phone:** the super_admin (any listing) and the **supervisor for listings in their scope**, only through `GET /api/v1/backoffice/listings/:id/contact`; every view is written to the audit trail. Financiers never see it [P2].
- **It must never appear in:** any public API response, **any React Router loader return value** outside that back-office view (loader data is serialized into the HTML), client state, localStorage, logs, or error messages. Public serializers use an explicit allow-list of fields — never spread DB rows into responses.
- **Buyers' contact details** (enquiries, viewings, offers) are visible to the supervisor in scope and the super_admin only — encrypted at rest like phones, never shown to listers.
- `contact_numbers (id, phone_number, whatsapp bool, label, scope ENUM[global, country, admin_area, property], country_code, admin_area_id FK, property_id FK, is_active, created_by FK, created_at)` — fallback numbers, managed by the super_admin.

### 8.1 Contact details in listing text

All contact goes through the supervisor, so **listers must not put their own contact details in listing text** (titles and descriptions, Arabic and English).

- **Detection** (shared detector `app/shared/contactDetails.ts`, unit-tested): phone numbers in any form (Western or Arabic-Indic/Persian digits; spaces, dashes, dots or brackets between digits; `+962` / `00962` / `07…` prefixes; 9+ digits, or `+` and 8+), email addresses, links/URLs (with or without `http://`/`www.`, e.g. `wa.me/…`, `t.me/…`, `name.com`), `@handles`, and WhatsApp/Telegram/Instagram/Facebook mentions (Arabic spellings with `ال`/`بال`/`و`… prefixes, and Latin), incl. a handle after a colon.
- **On submit and on every edit** (milestone 7): the listing is **flagged to its supervisor** in the moderation queue with the detected text highlighted; the supervisor removes it (edit) or **returns the listing for changes** before publishing. Each detection is recorded in the audit trail (`audit_log`, §9: action `contact_details_detected`, the kinds and positions found — not the values).
- **Safety net (from milestone 4b):** in all public output (pages, API, search results: card titles, listing title and description, meta tags), detected contact details are **masked** as `•••`, even if a listing was published with them. The owner's own editing flow shows the text as written.
- **Search index:** detected contact details are never indexed (`aqar_strip_contacts`, §5.6).
- [P2] Contact details written inside photos (OCR).

---

## 9. Back office (`/ar/backoffice`) — super_admin and supervisors

One back office for both roles; **supervisors see only their scope**, the super_admin sees everything (§3). Every list shows items **overdue** per §26.

- **Supervisors (super_admin):** create supervisor accounts (never self-registered), set work mobile, scopes (area tree, several countries allowed), activate/deactivate; a supervisor's open work is reassigned when deactivated.
- **Agent registrations** (§3): queue per scope; approve / reject (reason) / request more information; documents viewer (private). Built in 7c: `/:lang/backoffice/agents` (queues and the offices' licences) and `/:lang/backoffice/agents/:id` (review, decisions, reassign, "show phone", documents through the audited API), with registrations and licence renewals in one queue. Suspend/reactivate users — super_admin only (7d).
- **Moderation queue:** pending listings assigned to me (super_admin: all, plus the unassigned queue); thumbnail, title, price, submitter, area, submitted at, waiting time, location-review flag, **contact-details flag** (detected text highlighted, §8.1); detail view with the **true pin** and identifiers (duplicate / same-building warnings, verify action, §2.4); **approve, reject (reason), return for changes (reason)**, edit any field; bulk approve. Reassign (super_admin). Built in 7b: the queues, the detail view, the decisions and reassignment. **Built in 7d:**
  - **Edit any field** (`/:lang/backoffice/listings/:id/edit`, `PATCH /api/v1/backoffice/listings/:id`): the assigned supervisor or the super_admin, never on their own listing, on a **pending or published** listing, with the wizard's steps; one save = one transaction, one audit entry (`listing_edited_by_staff`, changed fields; text, location, address and identifiers as "[changed]") and one notification to the lister; the status does not change; photos can be removed or reordered, not added; a stale version is refused (409 `edit_conflict`).
  - **Price:** staff change the price of a **pending** listing directly (price history written). A **published** listing's price is the commission base (§19), so staff **cannot change it**: they send a **price proposal** (`listing_price_proposals`, one open per listing, a newer one supersedes it) and the lister **accepts or declines in-app** (`/:lang/account/price-proposals/:id`); price history is written only when accepted; all audited.
  - **Bulk approve** (queue checkboxes, at most 50): each listing through the normal approval; listings that need a confirmation (location, contact details, licence) or show a warning (type review, duplicate identifier, DLS check, missing DLS numbers) are skipped with the reason.
  - **Identifier warnings and the verify action** (§2.4).
- **Lister contact:** "show phone" on a listing in scope (audited, §8).
- **Enquiries & viewings** (§22), **offers** (§21), **deals** (§23): queues and detail screens per scope.
- **Commissions & collections** (§19): due / overdue / partially paid / paid / waived; record payments with proof (supervisor); confirm payments, approve waivers, downward corrections, refunds and cancellations (super_admin); printable invoice; supervisor earnings.
- **Follow-up list:** archived listings that had enquiries (archive reason, enquiry count, last status), so the supervisor can check whether a deal went through AQAR and open one (§23).
- **Settings (super_admin):** per country — address fields (§2.3), contact numbers (§8), commission rules per lister class and purpose with the minimum and the share of the lister's commission (§19.2), short-term subscription tiers (§19.3), brokers enabled (§19.1), supervisor share rates for employees and collaborators (§19.5), minimum offer %, cancellation fee %, payment due period, display currencies (§24); social channels (§30). All audited.
- **Boundaries viewer:** map of `admin_areas` per country/level, read-only in phase 1; highlights `source = generated` boundaries and English names with `name_en_reviewed = false`.
- **Country settings built in 7d** (`/:lang/backoffice/settings`, super_admin, audited `country_settings_changed`): review deadline (hours), licence grace period (days), default workload cap for new supervisors, DLS area tolerance (%) and pin distance (m). Address fields and contact numbers come with 7e; money settings with 10b.
- **Analytics (basic in phase 1):** counts by status; per-supervisor workload and overdue items; top viewed listings; verified final prices only for price figures (§23). Charts **[P2]**.
- **Audit trail:** every back-office action is written to an **append-only** `audit_log`: approve, reject, return, reassign, edit (before/after values of the changed fields), registration decisions, suspend/reactivate, scope and role changes, contact-number changes, **viewing a real phone or a buyer's contact details**, sharing an exact location (§22), offer, deal and payment actions, approvals (§19) — and, from listers, closing a listing. Failed logins are recorded there too (email as a keyed hash, IP hash). Personal data (phones, names, emails) is never copied into `before`/`after`; the entry records that the field changed. Append-only is enforced in the database (a trigger rejects `UPDATE` and `DELETE`). Screen to browse and filter it (super_admin; supervisors see entries for their scope) — milestone 7d; until then each listing's review screen shows its own history.
  `audit_log (id bigserial, actor_user_id FK nullable, action, entity_type, entity_id, before jsonb, after jsonb, reason, ip_hash, created_at)`

---

## 10. Property detail page

Gallery (thumbnail strip + lightbox), title, price (+ price per m²; optional **≈ conversion** into the visitor's display currency, §24), property type and listing type badges, breadcrumb from the admin area hierarchy (country › governorate › city › area) plus the `public` address fields (§4.3), features grid, amenity chips, description, map (approximate circle — never a pin), **contact: the supervisor's work mobile** (call / WhatsApp, §8), favorite toggle, share (copy link + WhatsApp share), view count, owner/agent card (first name only for individual owners; name, company + verified badge for agents — **no phone**), similar listings (same property type and listing type, nearest 4 within 5 km via `ST_DWithin`, else same city).

Added by the business model v2:
- **Send an enquiry** and **request a viewing** (logged-in users; §22).
- **Offers** (sale and rent listings, logged-in users): make an offer; the public summary shows only the **number of approved offers and the highest approved amount**, never names (§21).
- **Financing calculator** (estimate only), later the entry point for financing requests (§25).

View counting: at most once per visitor per listing per 24 h (cookie/IP hash).

---

## 11. Accounts & profile (phase 1 subset)

Tabs:
- **My Listings** (listers): status badges with the reason for `rejected`/`returned`; edit and resubmit `returned` listings; edit published listings (price/pin/photos → re-review); archive with a reason (§4.2); offers received on my listings, as forwarded by the supervisor, with accept / reject / counter (§21); enquiry and viewing **counts** (never buyers' details).
- **My enquiries, viewings and offers** (buyers): status of each; confirmed viewings show the exact location once the supervisor shares it (§22); my own offers and counter-offers.
- **Saved** (favorites).
- **My commissions** (listers): amount, status, due date, payments, invoices (§19).
- **My subscription** (short-term rentals, §19.3): tier, listings posted this year, expiry, renewal and upgrade, invoices (milestone 11).
- **Registration status** (agents): the approval steps and any request for more information (§3).
- **Settings:** name, email, phone, password, language, theme, display currency (§24); data export and account deletion from milestone 15 (§20).

- **Agent dashboard:** portfolio summary; status pipeline (pending / returned / published / reserved / sold / rented counts); views over time per listing (from `property_views`, per day); enquiry, viewing and offer counts per listing.
- **Owner statistics:** views, enquiry and offer counts per listing over time.
- Agents: company profile page with logo, listings map, verified badge.

`saved_properties (id, user_id FK, property_id FK, saved_at, UNIQUE(user_id, property_id))`

---

## 12. Phase 2 features [P2]

Offers moved into phase 1 (§21). Larger later-phase items are in §27 (and financing providers in §25).

- **Compare:** up to 3 listings (4 under consideration — decide later), floating compare tray, side-by-side table, best price per m² highlighted with a recommendation line.
- **Comments:** threaded, likes (`comment_likes` table), delete own; supervisors (in scope) and the super_admin delete any.
- **Interest:** "أبدي اهتمامك" once per user per listing (`property_interests` table); owner sees count.
- **Notifications:** bell with unread badge, last 20 dropdown, full history; socket.io room `user:{id}`. Triggers: listing approved/rejected/returned, offer forwarded/decided/countered, viewing proposed/confirmed, new comment/reply, price drop on saved listing, new listing matching a saved search. (Phase 1 has back-office overdue reminders and email for key events, §26.)
- **Saved searches:** store filters **+ map area** (bbox or polygon) — "notify me about new listings in this area".
- **Price history** (`price_history` table, written from phase 1 on so history exists).
- **Analytics charts**, boundary editor (super_admin), nearby places layer (schools, mosques, hospitals), featured-listing billing, Gulf country activation.
- **Price insights** on the listing page: price and price per m² compared with similar listings in the same area (median, range) and with recently sold/rented ones.
- **Home / discovery page:** featured carousel, category shortcuts, recently viewed and nearby listings, all linking into the map.
- **Bulk upload for agents:** CSV import with a validation report; listings are created as `pending`.
- **Follow agents/companies:** followers are notified of new listings.
- **Broadcasts** by the super_admin, targeted by role, country/city and category.
- **Interest notifications** to listers, aggregated per day.
- **Email notifications** (and push later) in addition to in-app ones.
- **Ownership documents:** the lister uploads a title deed or contract (private: the listing's supervisor and the super_admin only) to support identifier verification (§2.4).
- **"Get directions"** button (opens the user's maps app; to the approximate area, since the exact address is shared at viewing time).
- **Online commission payment** (§19); collecting commission in another currency (§24).
- **Installable web app (PWA)** with push notifications; native iOS/Android apps are [P3] (§27).
- **SMS OTP** (verification/login codes) as a later option; SMS is always paid.
- **Contact details in photos:** OCR of listing photos for phone numbers and handles, flagged like text (§8.1).

---

## 13. Security

- **Sessions:** access JWT (HS256, `JWT_SECRET`) 15 min + opaque refresh token, both in **httpOnly, SameSite=Lax, Path=/ cookies** (`aqar_at` / `aqar_rt`; `Secure` and the `__Host-` prefix when `PUBLIC_BASE_URL` is https), so SSR loaders can read auth. The access token holds only user id, role and session (family) id; every request re-reads the user (role, status) and checks the session is still active, so suspension, role changes and logout take effect immediately. The server refuses to start without `JWT_SECRET` and `REFRESH_TOKEN_SECRET`.
- **Refresh tokens:** stored only as HMAC-SHA256 (`REFRESH_TOKEN_SECRET`) in `refresh_tokens`; one-time use, rotated by the server whenever a request arrives with an expired access token (pages and API) or on `POST /api/v1/auth/refresh`. All tokens of one login form a family. A rotated token presented again within **30 s** is treated as a concurrent request (served, no new tokens); later, as theft: the whole family is revoked. **Lifetime:** sliding expiry after **30 days** of inactivity, never more than **90 days** from login (`family_started_at`); **super_admin and supervisors: 1 day / 7 days** (financiers too, [P2]). The cap uses the user's current role.
- **Login:** an unknown email is checked against a dummy scrypt hash, so timing does not reveal which emails exist; the same error (`invalid_credentials`) for a wrong email or password; "suspended" only after the right password; hashes with old scrypt parameters are re-hashed on login (`needsRehash`). At most 2 scrypt runs at once (~128 MiB each); others queue. Registration creates `owner` accounts, or agent registrations pending approval (§3); supervisors are created only by the super_admin. Email verification, password reset and new-device login notices arrive in milestone 15 (§20).
- **CSRF:** SameSite=Lax cookies + origin check on every POST/PUT/PATCH/DELETE (API and page actions): `Origin`, else `Sec-Fetch-Site: same-origin`, else `Referer` must match `PUBLIC_BASE_URL` (plus `localhost`/`127.0.0.1` in development); requests with none of them are refused (403). Logout is POST only. `?next=` redirects accept only same-site paths.
- Role middleware on every protected API route (`requireAuth`, `requireRole`); equivalent checks in loaders/actions (`requireUser`, `requireRole` in `app/utils/auth.server.ts`). Pages receive only `{ id, name, role }` of the signed-in user.
- **Scope checks:** every supervisor query is filtered server-side to their scope (`supervisor_scopes`, descendants included); an out-of-scope id is a 404. Scope filtering lives in services, never only in the UI.
- Zod validation on every endpoint, loader input, and action.
- Rate limits (in memory, one process): 100 req/min general (`/api/v1`, including listings and area calls), 5 req/min auth (login + register, API and page forms combined), 60 req/min on `/api/v1/map/points` per IP (its own limit, not counted in the general one; milestone 4 decision); 120 req/min on `/api/v1/areas/suggest` per IP (location autocomplete; its own limit, milestone 4b); plus 10 failed logins per email per 15 min; photo uploads 30/min per user; listing submissions `SUBMISSIONS_PER_DAY` per user per rolling 24 h (default 10, counted in the database so restarts do not reset it). 429 with `Retry-After`. Behind Caddy, Express trusts the loopback proxy for the client IP.
- Parameterized SQL only. Uploads: MIME sniffing (not extension), images only, 10 MB max, re-encoded by sharp (strips EXIF incl. GPS).
- AES-256-GCM for phones and buyers' contact details (owner, user, supervisor-recorded caller and enquiry phones); private files (agent documents, payment proofs, deal evidence, financing documents [P2]) are never served from public `/uploads`; key only from env; never logged.
- **Private files (milestone 7c):** stored under `PRIVATE_UPLOAD_DIR` (outside `UPLOAD_DIR`, checked at startup), **encrypted at rest** with AES-256-GCM (`ENCRYPTION_KEY`), with server-generated keys (never the uploaded name). They are never served by a URL: an authorized, audited endpoint reads them (`private, no-store`, `nosniff`, a sandboxing CSP; PDFs as downloads only).
- Back-office actions, real-phone and contact views, exact-location shares and failed logins go to the append-only `audit_log` (§9).
- Seed credentials are **development only**; seed script refuses to run when `NODE_ENV=production`.
- **One-time passwords (milestone 7a):** supervisor accounts are created (and their passwords reset) by the super_admin with a server-generated one-time password, shown once in that response and never stored in plain text, logged or audited (the audit entry is `password_issued`). It sets `users.must_change_password`: until the user picks their own password, pages redirect to `/:lang/account/password`, other page form submissions and every API route except `/auth/password`, `/auth/me`, `/auth/refresh`, `/auth/logout` and `/health` return 403 `password_change_required`. A reset revokes the user's sessions.
- **Session revocation (milestone 7a):** any change to a user's role or status, or to a supervisor profile's `is_active`, revokes all of that user's refresh-token families in the same transaction (database triggers, so every code path is covered).
- **Append-only tables:** `audit_log` and `status_history` triggers reject UPDATE, DELETE and TRUNCATE; there is no bypass in the schema. The dev seed and database tests clean them with `session_replication_role = replica` (superuser only, `server/db/devTruncate.ts`); the **production application role must not be a superuser** (milestone 16).

---

## 14. UI / design

- **Brand:** the platform is **AQAR** (Arabic: **عقار**); the operating company is **شركة الذكاء العقاري – Aqar Intelligence**. Page titles and the web manifest use "AQAR" (Arabic pages: "عقار"); the footer and legal/terms pages name the company (i18n `brand.company`). The repository name stays.
- **Light theme default**, dark mode via the header toggle (cookie `theme`); mobile-first, 360–1440 px.
- **Palette (design v2)** (tokens in `app/app.css`; components use the Tailwind tokens, never hex values):

  | Token | Light | Dark |
  |---|---|---|
  | `background` | `#F7F4EF` | `#121519` |
  | `surface` | `#FBF9F6` | `#181D23` |
  | `card` | `#FFFFFF` | `#1E252D` |
  | `border` (dividers, cards) | `#E6DFD4` | `#2C3640` |
  | `foreground` (text) | `#22262B` | `#F1ECE4` |
  | `muted` (secondary text, form-control borders) | `#5F6670` | `#9AA3AD` |
  | `primary` (buttons, fills, clusters) | `#A32A44` | `#C2415A` |
  | `primary-hover` | `#7E1F33` | `#A32A44` |
  | `on-primary` (text on primary, sale/rent and status colours) | `#FFFFFF` | `#FFFFFF` |
  | `secondary` | `#1D6A9E` | `#6FB3E0` |
  | `secondary-hover` | `#154E75` | `#8EC5EA` ¹ |
  | `on-secondary` | `#FFFFFF` | `#121519` ¹ |
  | `accent` (amber: "Add listing" button, featured ring/badge) | `#F2A93B` | `#F2A93B` |
  | `accent-hover` | `#C98516` | `#C98516` |
  | `on-accent` (ink on accent, exchange and warning) | `#22262B` | `#22262B` |
  | `header` (top bar) | `#154E75` | `#0F2A3D` |
  | `on-header` (text and icons on the header) | `#FFFFFF` | `#FFFFFF` |
  | `primary-text` (brand colour as text, links, focus rings) | `#A32A44` | `#E8A0AE` ¹ |
  | `error-text` (error messages) | `#B3261E` | `#F2827A` ¹ |
  | `map-water` / `map-green` (basemap tints) | `#CFE3F0` / `#DCEBD6` | `#17293A` / `#1C2A21` ¹ |

  Status (both themes): success `#2F7D5B`, error `#B3261E`, warning `#E0A43A` (dark text on it).
  Listing types (pins and badges, both themes): sale `#A32A44` and rent `#1D6A9E` with white labels, exchange `#F2A93B` with dark ink.
  ¹ Not given in the brand palette: chosen to meet WCAG AA in dark mode (dark `primary` is ≈3.1–3.7:1 as text on the dark backgrounds, and white on dark `secondary` is 2.3:1) or as the darker equivalents of the light tints.
- **Contrast:** WCAG AA. Text ≥ 4.5:1 on `background`/`surface`/`card` and on the header; form-control borders and focus indicators ≥ 3:1, so inputs use `muted` borders (`border` is for decorative dividers only). `app/theme.contrast.test.ts` checks the token pairs in both themes (incl. white on the header and ink on amber).
- **Header:** the `header` colour with white text and icons, the country as a translucent white chip, and an amber **"أضف إعلانك / Add listing"** button (`accent`, ink text, `accent-hover`). Below it on the map page, the filter bar on a white surface (`card`; dark: card colour) with a subtle bottom border, framing the map. On mobile, a row of listing-type chips (All / For sale / For rent / Exchange, scrolling sideways) and the filters button takes its place.
- **Logo** (`public/brand/`): "AQAR" large with "شركة الذكاء العقاري" underneath. The header (coloured) shows `aqar-logo-dark.svg` in both languages and themes; `aqar-logo.svg` is for light backgrounds; only the mark (`aqar-mark-dark.svg` on the header, `aqar-mark.svg` on light backgrounds) below 400 px wide. Alt text "AQAR – شركة الذكاء العقاري". Don't recolour or stretch the files.
- **Icons:** `aqar-favicon.svg` is the source for `favicon.ico` (16/32/48), `apple-touch-icon.png` (180), `icon-192.png`, `icon-512.png` and `site.webmanifest` (name "AQAR", theme colour `#154E75`), all generated by `npm run icons` (`scripts/generate-icons.ts`, sharp) and committed. `<meta name="theme-color">` follows the header colour per theme. UI icons: `lucide-react` (ISC).
- **Fonts:** IBM Plex Sans Arabic (Arabic) and IBM Plex Sans (Latin), weights 400/500/600/700, self-hosted via `@fontsource` (OFL). Numbers use Western digits by default (setting for Arabic-Indic later).
- **Map:** basemap follows the theme (OpenFreeMap `positron` in light mode, `dark` in dark mode) with water tinted `map-water` and parks/green areas `map-green`. **Pins:** callouts with a pointer tail, in the listing-type colour, white 2px outline and a soft shadow; the hovered/selected pin is slightly larger; featured listings get an amber ring. **Clusters:** `primary` with a white count, a white ring and a soft halo, growing with the count, darker on hover. **Selected/hovered area and drawn search area:** `primary` 2px outline, 8 % fill.
- **Listing cards:** white (`card`), `rounded-xl`, soft shadow, lift and a stronger shadow on hover; image on top (4:3; without a photo, a gradient in the type's colour with the property type's icon); price large and bold in the primary colour; solid type badge; key facts as icons with numbers (beds, baths, m²); highlighted with their pin (card ↔ pin). Two-column grid in the results panel.
- **Footer** (all pages except the full-screen map): the operating company and links.
- **Motion:** 150–200 ms transitions on hover/focus, smooth bottom-sheet and panel transitions; everything respects `prefers-reduced-motion` (global CSS rule; MapLibre skips animations itself).
- Loading skeletons, empty states, toasts.
---

## 15. Folder structure

```
/app                      # React Router v7 app
  /routes                 # file routes: $lang.$country.map, $lang.property.$id, $lang.backoffice.*, ...
  /components
    /map                  # MapView, PricePin, ClusterLayer, DrawControl, BottomSheet
    /listing              # ListingCard, Gallery, FeaturesGrid, ContactBox
    /form                 # SubmitWizard steps
    /ui                   # buttons, inputs, toasts, skeletons
  /hooks                  # useMapUrlState, useAuth, useFavorites
  /store                  # zustand stores
  /i18n                   # ar.json, en.json, i18n setup
  /shared/schemas         # zod schemas shared client/server
  /utils                  # formatPrice, formatArea, shortPrice
/server
  /api                    # express routers under /api/v1
  /services               # listingService, mapService, contactService, cryptoService, storageService
  /db
    /migrations
    /seeds
  /middleware             # auth, rbac, rateLimit, validate, csrf
  index.ts                # express + react-router handler (+ socket.io in P2)
/scripts                  # import-boundaries.ts, generate-sitemap.ts
/data/boundaries/JO       # GeoJSON boundary files + manifest.json + SOURCES.md
/docs                     # SPEC.md, decisions
docker-compose.yml        # postgis/postgis
.env.example
```

---

## 16. Environment

`.env.example`:
```
DATABASE_URL=postgres://aqar:aqar@localhost:5433/aqar
JWT_SECRET=
REFRESH_TOKEN_SECRET=
ENCRYPTION_KEY=          # 32 bytes, base64
PHONE_HASH_KEY=
MAP_STYLE_URL_DARK=
MAP_STYLE_URL_LIGHT=
PUBLIC_BASE_URL=http://localhost:3000
UPLOAD_DIR=./uploads
PRIVATE_UPLOAD_DIR=./private-uploads   # private files (encrypted); outside UPLOAD_DIR; back it up
SUBMISSIONS_PER_DAY=10   # listing submissions per user per rolling 24 h
# §24: free exchange-rate source (to be chosen; free products only).
EXCHANGE_RATES_URL=
# Milestone 15 (§20): email provider to be chosen (free tier only); names may change with the provider.
EMAIL_FROM=
EMAIL_PROVIDER_API_KEY=
# Company legal details (required in production, §20).
COMPANY_LEGAL_NAME_AR=
COMPANY_LEGAL_NAME_EN=
COMPANY_CR_NUMBER=
COMPANY_TAX_NUMBER=
COMPANY_SALES_TAX_REGISTERED=   # true / false
COMPANY_DLS_LICENSE_NUMBER=
```

---

## 17. Seed data (Jordan)

- Users: 1 super_admin; 2 supervisors with work mobiles (one scoped to Amman city, one to the other Jordanian governorates); 2 agents (1 company, verified) and 1 agent registration under review; 3 owners — dev passwords only.
- Boundaries: Jordan governorates; cities Amman, Irbid, Zarqa, Aqaba; all Amman neighbourhoods from OSM (§2.2), including Abdoun, Khalda, Sweifieh, Jubeiha, Dabouq, Tla' Al-Ali.
- Address settings: the address field catalog and Jordan's country settings (§2.3); a few listings with land-registry identifiers: one verified, two with the same full key written with different digits (duplicate warning), and two apartments in the same parcel (same-building hint).
- **Scenario listings** (kept for the tests and the demo cases): 40 published spread across those areas with realistic coordinates, mixed property type/listing type/price (JOD); 3 pending (one with `needs_location_review`); 2 sold; all approximate (public point 150–300 m from the pin).
- **Fixture listings** (`server/db/seeds/data/jo-listings.json`, built by `npm run seed:fixture -- <csv>` from a CSV kept outside the repo): about 106 listings in real areas (mostly west Amman) and about 84 synthetic ones in the other 11 governorates, roughly by population (Irbid, Zarqa, Balqa first; Tafilah last), around real towns with a realistic type mix (apartments in city centres, land and houses outside them, shops/offices, chalets and farms in the Jordan Valley, Dead Sea and Ajloun, apartments and chalets in Aqaba). A short list in code (`EXTRA_LISTINGS`) adds the property types the CSV has no rows for (townhouses, buildings, hotel apartments, rooms, clinics, showrooms, warehouses, hotels, factories), so the dev map shows every type of §4.1; penthouses and studios are apartments with style `roof` / `studio`, land gets a zoning by area tier, and types on their own plot get a land area. The fixture keeps only a kind, our admin-area path and image keywords — never source ids, URLs or ad text. Area names are matched with `aqar_normalize_ar` plus an alias table for transliteration variants and a few landmarks (the circles, Sports City); unmatched rows are skipped. Prices, sizes, rooms, floors, sale/rent/exchange mix and short Arabic/English titles and descriptions are generated deterministically, priced by area tier (west Amman > middle > east Amman > other cities > rural). Points are realistic: inside the neighbourhood cell when the area is one; for a governorate or a large city/district, around its main town (or the listing's town) — within ~2.5 km for apartments, studios, villas, houses, offices and shops, ~5 km for land, farms and chalets — clipped to the polygon (which excludes the Gulf of Aqaba and the Dead Sea); every listing goes through the normal pipeline (area from the pin, stored approximate point, encrypted phone, terms version and rate, supervisor assignment).
- **Photos (dev only):** downloaded at seed time, never committed or hotlinked — Pixabay API (`PIXABAY_API_KEY`, Pixabay Content License), else Openverse (CC0 / public domain only), else the local placeholders (offline, CI and tests: `SEED_PHOTOS=placeholder`). 3–6 photos for **every** listing (scenario listings included) by type and room — broader searches on Pixabay then Openverse when a listing has fewer than 3, placeholders only when offline — people and off-topic scenes filtered out by tags, no reuse on nearby listings while other photos remain, every photo through the normal upload pipeline (WebP, resized, EXIF stripped). Searches and downloads are cached in `.seed-cache/` (gitignored, with a credits file), so re-seeding does not download again; downloads run 4 at a time and API searches respect the rate limits. First seed with downloads: about 5 minutes; from the cache: about 10–30 s.
- Contact numbers (fallback): 1 global, 1 country (JO), 1 for Amman city, 1 for Abdoun area, 1 property-specific. Published listings are assigned to the supervisor of their area.
- From the milestones that add them: sample enquiries, viewings, offers, a completed deal with a confirmed payment, and a cancellation request.

---

## 18. Phase 1 build order (one milestone per Claude Code session)

Done: 1–6, 4b, 7a (supervisor model), 7b (moderation), 7b-2 (supervisor availability), 7c (agent registration and office licences), the property taxonomy (§4.1) and 7d (review tools and the DLS parcel); 7e–7f follow, see `docs/CHANGELOG.md`. The order from milestone 7 on follows the business model v2: the supervisor model, assignment and contact come with the back office (7); offers, enquiries/viewings, deals, commission and collections are phase 1 milestones (9–11).

1. **Scaffold:** RR v7 + Express + TS + Tailwind, Docker PostGIS, Knex, `.env.example`, ar/en routing with RTL/LTR, theme toggle, layout shell.
2. **Database:** all phase 1 migrations (+ P2 tables that phase 1 writes to, e.g. `price_history`), address field catalog and country settings, property identifiers, boundary import script, seeds.
3. **Auth:** register/login/logout, cookies, refresh rotation, roles, CSRF, rate limiting.
4. **Map search:** map page, points endpoint, clustering, price pins, filters, URL state, list panel/bottom sheet, draw-to-search.
5. **Listing detail page** incl. contact resolution, similar listings, view counting.
6. **Submit wizard** incl. pin → area lookup, approximate public point, image pipeline, drafts, submission rate limit, listing terms checkbox (§19).

**4b. Text search** (scheduled right after milestone 6): search bar with bilingual free-text search, Arabic normalization, typo tolerance, location autocomplete, "near me" (§5.6). PostgreSQL only.

7. **Back office & supervisor model:** roles `super_admin` (replaces `admin`), `supervisor` (and the reserved `financier` value); supervisor accounts, work mobiles and scopes; scope filtering; **agent registration approval** with status history; **listing assignment** on submission (deepest scope match, super_admin queue fallback, reassignment); moderation (approve / reject / **return for changes**); **public contact = supervisor's work mobile** with the `contact_numbers` fallback; lister-phone view (audited); **contact details in listing text** flagged in the moderation queue on submit and every edit, with the detection audited (§8.1); `status_history` and `audit_log`; overdue reminders (§26); address settings, contact numbers, users, boundary viewer, basic counts (§3, §4.2, §8, §9). **Split:** 7a supervisor model, 7b moderation, 7b-2 availability, 7c agent registration and office licences, **7d review tools and the DLS parcel** (edit any field with price proposals, bulk approve, identifier warnings and DLS checks, country settings), **7e administration** (users with suspend/reactivate, contact numbers, address-field settings, the audit-log browser), **7f** boundary viewer and basic counts.
8. **Profile:** My Listings (returned/rejected reasons, edit and resubmit, re-review on price/pin/photo edits, archive with reason), Saved, Settings (incl. display currency), registration status; agent company page; agent dashboard; owner statistics (§11).
9. **Enquiries & viewings:** enquiry form and supervisor-logged calls, enquiry pipeline, viewing appointments (request, propose, confirm, reschedule, cancel, outcome), exact-location sharing on confirmation (audited) (§22).
10. **Offers:** submission with the per-country minimum, supervisor review, forwarding, accept / reject / counter, reservation, public summary (§21).
**10b. Lister types & commission at listing** (before 11, §19.1, §19.4): the broker lister type (registration without licence documents, manual identity/reputation verification recorded, enabled per country), the owner-consent and true-commission declarations, listing purpose and declared commission in the wizard, the commission box and the consent checkbox with the server check (`terms_consent_required`, consent reset on changed inputs, fresh consent on resubmission or a new terms version), `listing_consents` (audited), terms `2026-12-v2` live with `COMMISSION_TERMS_VERSION = 2026-12-v2`, per-country commission rules and subscription tiers in the settings, `supervisor_profiles.supervisor_type`.
11. **Deals, commission & collections:** deal recording with evidence and confirmations, completion → commission due with the listing's stored rule (owner rates, 25 % of the declared commission with the 0.5 % minimum, no commission on renewals or exchanges, §19.2); the **short-term subscription** (tiers, advance payment with tax and invoice, upgrades, reminders, grace, hiding, §19.3); payments with proof and super_admin confirmation; supervisor share (employee / collaborator, §19.5); approvals (waivers, downward corrections, refunds, cancellations) and refunds with the administrative fee; invoices; My commissions; follow-up list (§19, §23). **AML/CFT at the deal stage:** customer due diligence for buyer and seller (encrypted; compliance officer and super_admin only), the rule-based risk flags including sanctions screening, and the completion hold (§29.2–29.3).

**11b. Compliance officer:** the `compliance_officer` role (appointed by the super_admin); screens for CDD records, flags and confidential cases (decision, date reported to AMLU, reference) with no tipping off; record retention setting; staff training acknowledgement (§29.1, §29.4–29.5).

12. **Listing page extras:** display currency conversion with stored rates (§24) and the financing calculator (§25).

**12b. Aqar Intelligence baseline & phase-1 indicators** (after milestone 12): `market_baselines` and its versioned CSV import (area matching, governorate aliases, the parent mapping in §28.1, report of rows still unmatched), super_admin editing (audited); optional **`finishing`** and **`view`** fields on the listing form (wizard step and edit, both languages; used by the value-range factors); `market_series` seeded from its CSV and updated monthly; per-listing indicators (price vs area, estimated value range v0, confidence, estimated monthly mortgage payment) on the listing page and in the submit wizard, with the "reference estimate" label and the friendly notice above +25 % (§28.1–28.3).
13. **SEO:** area pages, meta/JSON-LD, hreflang, sitemap, robots.

**13b. Social publishing and social inbox** (after 13, §30): per-country Facebook Page and Instagram channels; an async post queue with retries on approval, never blocking it; post ids per listing and channel; updates and deletions when sold, let, withdrawn or rejected; allow-listed content with UTM links; Meta webhooks for comments, Messenger and Instagram DMs → enquiries for the assigned supervisor (unmatched → super_admin queue); replies from the back office with the 24-hour window countdown, standard public replies; encrypted, staff-only, audited. Needs Meta business verification and app review first.
14. **Hardening:** tests for contact privacy (real phone, buyers' details, true point never in public responses or rendered HTML; scope isolation between supervisors), Playwright happy paths, performance check with 10k seeded listings. **First map load:** after a dev server restart the first map page load sometimes showed no pins or no map; check first-load behaviour (SSR first paint, client hydration, MapLibre init) and fix it if it is real (and not only the dev server's first-request bundling). **Dev first-load reload:** done early (dev hydration fix, 2026-11-30): `lucide-react`, `zod` and `zustand` are pre-bundled at dev startup (`OPTIMIZE_DEPS_INCLUDE`), checked by `npm run check:dev-hydration` in CI.
15. **Launch readiness:** the server refuses to start in production while the active terms version is a draft (§20); email sending (free-tier provider), password reset, email verification (required before submitting listings), new-device login notice, personal-data export and account deletion (§20). **Account deletion anonymises the user** instead of deleting the `users` row (personal fields cleared or replaced, sessions and refresh tokens revoked, listings handled per §20), because `audit_log` and `status_history` reference users with `ON DELETE RESTRICT`.
16. **Deployment:** the VPS setup from §0 — Node 24 LTS app, PostgreSQL 16 + PostGIS on localhost (with `postgresql-contrib` for `pg_trgm`), Caddy with automatic HTTPS (behind Cloudflare: Caddy trusts Cloudflare's IP ranges and forwards the real client IP, so rate limits see visitors, not Cloudflare), `/uploads` served by Caddy, private files outside it, nightly `pg_dump` + file backups off the VPS; **two database roles:** a migration/owner role that owns the schema and runs migrations, and a runtime app role with only the privileges it needs — on `audit_log` and `status_history` only `INSERT` and `SELECT` (no `UPDATE`, `DELETE` or `TRUNCATE`, and not the table owner), so the append-only rule holds even if the app is compromised (the triggers stay as a second line).

**After launch** (§25, §27, §28): [P2] financing providers, disputes, paid market intelligence, the Partner API, the public "Aqar Index" and the valuation tool, the other §12 items; [P3] the regulatory reference dashboard, property catalog, configurable workflow/SLA/permission engines, native mobile apps.

Each milestone ends with: typecheck clean, tests passing, short note in `docs/CHANGELOG.md`.

---

## 19. Revenue model: commission, short-term subscription, supervisor share and collections

**Decision:** AQAR earns a **commission on deals** (sale, annual lease, investment lease) and an **annual subscription for short-term rentals**. **Legal:** brokerage licensing must be confirmed per country with a lawyer before charging (§29.6).

**Terms versions.**
- **Live:** `docs/legal/commission-terms.md`, version **`2026-12-v1`**, rendered on `/:lang/terms/commission`. It is what listers accept today (`COMMISSION_TERMS_VERSION`).
- **Next:** `docs/legal/commission-terms-2026-12-v2.md`, version **`2026-12-v2`** (Arabic authoritative, English translation), committed but not yet shown. In **milestone 10b** it replaces the live file and `COMMISSION_TERMS_VERSION` becomes `2026-12-v2` in the same change, so the page and the recorded consent always match.
- **Earlier listings** stay on the version they accepted (v1 listings keep their stored single rate, §19.2) unless the lister accepts the new version.

### 19.1 Lister types (§3)
- **Direct owner:** an owner listing their own property. **Property developers** listing their own projects are treated as direct owners.
- **Real-estate company:** a licensed real-estate office (DLS licence), registered and approved as in milestone 7c; its agents inherit the office's licence.
- **Broker:** an **unlicensed person listing others' properties**.
  - Registers without licence documents, through the same queue as agent registrations (§3).
  - Staff **verify identity and reputation manually** and record **who verified, when and what was checked** (like the licence check).
  - The type is **enabled or disabled per country** in the settings (`countries.brokers_enabled`); when disabled, the option is hidden and new broker registrations are refused (no code change needed).
- **Declarations:** brokers and companies tick, at registration and on every listing, that they **have the owner's consent** to list the property and that **their declared commission is their actual one** (terms clauses 4.1 and 4.6).
- **Stored as:** `users.lister_type ENUM[owner, company, broker]` (set when an agent registration is approved; owners are `owner`), `agent_applications.applicant_type` gains `broker`, and the broker's verification record is `agent_applications.identity_checked_by`, `identity_checked_at`, `identity_check_notes` (what was checked; staff only, audited).

### 19.2 Commission on deals
- **Direct owner / developer:**
  - sale: **1 %** of the final price;
  - annual lease (one year or more): **3 %** of the first year's rent;
  - investment lease (تضمين): **1 %** of the first year's value.
- **Real-estate company / broker:**
  - **25 %** of the lister's own commission, as **declared when listing** (a percentage or an amount, stored with the listing);
  - on the sale, on the first year of an annual lease, or on the first year of an investment lease;
  - **minimum 0.5 % of the final price**, whatever the declared commission.
- **No commission:** on renewals of an annual lease or investment lease after the first year; on exchange deals.
- **Payer:** the **lister only**, whatever their type; **never the client**.
- **Sales tax:** general sales tax (Jordan **16 %**) is added when the company is registered (below).
- **Concealed deals or under-declared commission** (terms clause 5.11): commission is due in full on the documented final price and the documented lister's commission, or on the listed price if they cannot be established.
- **Per-country settings, stored when they apply:** every rate, minimum and share is a country setting (`country_commission_rules (country_code, lister_class ENUM[owner, intermediary], purpose ENUM[sale, annual_lease, investment_lease], rate numeric(6,4) nullable, share_of_lister_commission numeric(6,4) nullable, minimum_rate numeric(6,4) nullable, valid_from)`, edited by the super_admin and audited). The rule that applied is **copied onto the listing at consent and onto the commission when the deal completes**, so later changes never alter them.
- **Replaces** the single agreed rate of `2026-12-v1` (`countries.commission_rate` / `commission_rate_max`, and the planned `commission_agreements`). v1 listings keep their stored `commission_rate`. A different commission for one listing is possible only by **written agreement**: recorded by the super_admin on the listing, with the document (private file), audited (terms clause 5.3).

### 19.3 Short-term rental subscription
- **Short-term rentals:** daily, weekly and monthly rentals of **less than one year** (purpose `short_term_rent`, §7). They carry **no commission**.
- **Annual subscription per account**, priced by the number of short-term listings posted during the subscription year:

  | Listings in the year | Price (Jordan) |
  |---|---|
  | 1–9 | JOD 5 |
  | 10–19 | JOD 10 |
  | 20–49 | JOD 20 |
  | 50 or more | JOD 50 |

  A per-country price table (`short_term_subscription_tiers (country_code, min_listings, max_listings nullable, price numeric(14,3), valid_from)`), editable by the super_admin (audited).
- **Payment:** in advance, plus sales tax, with an invoice (JoFotara, below). Collected and confirmed like commission payments (§19.6).
- **Tier limit:** a lister who reaches the tier's limit pays the difference to the next tier **before** posting new short-term listings (submission refused with `subscription_tier_full` until then).
- **Expiry:** a reminder **one week** before expiry; after expiry a **7-day grace period**; then the lister's short-term listings are **hidden from the public, not deleted** (status unchanged; `properties.hidden_reason = subscription_expired`), until renewal.
- **Refunds:** none once the first listing under the subscription is published.
- `short_term_subscriptions (id, user_id FK, country_code, starts_on, ends_on, tier_min, tier_max, listings_posted, amount numeric(14,3), tax_rate, tax_amount, total_amount, status ENUM[pending_payment, active, grace, expired], first_listing_published_at, jofotara_invoice_number, jofotara_qr, created_at, updated_at)`; tier upgrades as rows in `short_term_subscription_upgrades`.

### 19.4 Listing purpose and explicit consent at submission (§7)
- **Purpose:** the wizard asks the purpose: `sale`, `annual_lease`, `investment_lease`, `short_term_rent` (and `exchange`, no commission). It sets the listing type (`sale` → sale; the others → rent) and decides the commission rule or the subscription. Stored as `properties.listing_purpose`.
- **Declared commission:** for companies and brokers, their commission on the deal, as a percentage or an amount (`properties.declared_commission_kind ENUM[percent, amount]`, `declared_commission_value numeric(14,4)`).
- **The commission box** on the review step states, clearly:
  - the platform's rate and the **expected AQAR commission** for this listing;
  - for companies and brokers: their declared commission, 25 % of it, and the 0.5 % minimum;
  - for short-term rentals: the subscription tier and its status;
  - a link to the full terms.
- **Consent checkbox**, unticked by default: "I have read and accept the Listing & Commission Terms (version 2026-12-v2) and the platform's commission stated above". **Submit stays disabled until it is ticked**, and the **server refuses any submission without current consent** (`terms_consent_required`), so the API cannot bypass it.
- **Stored per listing**, append-only: `listing_consents (id, property_id FK, user_id FK, terms_version, purpose, lister_class, rule jsonb (rate, share, minimum as shown), declared_commission, expected_amount numeric(14,3), currency, subscription_tier nullable, inputs_hash, consented_at, ip_hash)`. Audited (`listing_terms_consented`).
- **Consent resets** when a commission input changes after it (price, purpose, declared commission): `inputs_hash` no longer matches. A resubmission of a returned listing, and a listing moving to a new terms version, need **fresh consent**.

### 19.5 Supervisor share (internal; not in the lister terms)
- **Employee supervisors:** **0.5 %** of AQAR's share on the deals they handle, on top of their salary (paid through payroll; tax and social security outside the system).
- **Collaborator supervisors** (non-employees): **5 %** of AQAR's share on their deals (paid on their invoice, outside the system).
- **Stored:** `supervisor_profiles.supervisor_type ENUM[employee, collaborator]`. The rates are per-country settings (`countries.supervisor_share_employee_rate` / `_collaborator_rate`), copied when each payment is confirmed.
- **Base:** only **confirmed collections** of commission; refunds reverse the share proportionally. **No share from subscriptions** for now.
- `supervisor_earnings (id, supervisor_id FK, commission_id FK, payment_id FK nullable, refund_id FK nullable, supervisor_type, amount numeric(14,3) (negative for reversals), currency, rate numeric(6,4), status ENUM[accrued, paid_out], paid_out_at, created_at)`.

### 19.6 Due dates, payment, tax, invoices and collections
- **Protection period:** commission is due on any deal with a client the platform **introduced** to the property (enquiry, viewing, offer, contact through the supervisor **or through the platform's social media pages**, §30), **even if concluded outside the platform**, within **12 months** of that introduction, including the client's **relatives up to the second degree** or representatives.
- **Notification:** the lister reports any such deal and its final price **within 7 days**, with evidence.
- **When it is due:** a commission record is created with status `due` when the **deal completes** (§23); due date = completion + `countries.commission_due_days` (Jordan **14**). Payment by bank transfer or CliQ.
- **Late payment:** **no interest**; after a reminder the company may **suspend the lister's listings and account** until paid, and pursue collection.
- `commissions (id, deal_id FK, property_id FK, payer_user_id FK, lister_class ENUM[owner, intermediary], purpose ENUM[sale, annual_lease, investment_lease], basis_amount numeric(14,3) (final price, or the first year's value), currency char(3), rule jsonb (rate / share / minimum applied), declared_commission numeric(14,3) nullable, commission_amount numeric(14,3) (net), tax_rate numeric(6,4), tax_amount numeric(14,3), total_amount numeric(14,3), collected_amount numeric(14,3) default 0, status ENUM[due, partially_paid, paid, waived, refunded, partially_refunded], due_date, jofotara_invoice_number nullable, jofotara_qr nullable, invoice_recorded_by FK nullable, invoice_recorded_at nullable, notes, created_at, updated_at)`. "Overdue" is derived. Amounts use the country's decimal count; currency from the listing's country.
- **General sales tax:** commission and subscriptions are **net**; tax is added at `countries.sales_tax_rate` (**Jordan 16 %**) **when the company is registered** (company legal setting, §20). Each record stores base, rate, tax and total; not registered → rate 0, and the statement says so.
- **Invoices through JoFotara:** phase 1 — issued manually on the JoFotara portal; the supervisor in scope or the super_admin records the invoice number and QR code (audited). Phase 2 [P2] — API integration (UBL 2.1). AQAR's printable statement references the JoFotara invoice and shows the company's legal details (§20).
- **Refunds:** a credit note through JoFotara referencing the original invoice. **Cancellation of a completed deal:** refund = collected commission − **10 %** administrative fee (`countries.cancellation_fee_rate`); none for sham cancellations.
- **Retention:** invoice records kept **at least 4 years**; account deletion (§20) keeps them with personal data minimised.
- **Payer identification:** JoFotara may need the payer's national ID or tax number (never used to identify properties, §2.4). Stored AES-256-GCM encrypted, super_admin only, every view audited.
- **Collections (manual in phase 1):** the supervisor records each payment with proof (private file); the super_admin confirms or rejects with a reason; only confirmed payments change `collected_amount`. `commission_payments (id, commission_id FK nullable, subscription_id FK nullable, amount numeric(14,3), currency, method ENUM[bank_transfer, cliq, cash, other], reference, proof_file_key nullable, recorded_by FK, recorded_at, status ENUM[recorded, confirmed, rejected], confirmed_by FK nullable, confirmed_at, reason)`. A collection in another currency records the rate used (§24).
- **No contact details** in listing text or photos (§8.1); all client contact goes through the supervisor.

### 19.7 Controls — super_admin approval required
- **Commission waivers** (full or partial), **downward corrections of a final price** (upward ones audited, no approval), **all refunds**, **cancelling a completed deal**, and **a written commission agreement on a listing** (§19.2).
- `approval_requests (id, type ENUM[commission_waiver, final_price_decrease, refund, deal_cancellation, commission_agreement], entity_type, entity_id, payload jsonb (amounts), reason, requested_by FK, requested_at, status ENUM[pending, approved, rejected], decided_by FK nullable, decided_at, decision_reason)`.
- `commission_refunds (id, commission_id FK, approval_request_id FK, collected_amount, fee_amount, refund_amount, currency, method, reference, proof_file_key, status ENUM[approved, paid], paid_by FK, paid_at)`.
- **Everything is audited** (§9) and every status change is in the status history (§26).

**Screens:** back office (§9) — commissions due / overdue / paid / waived / refunded, subscriptions (active / grace / expired, tier, listings posted), filters by country, supervisor, payer, date; payment recording and confirmation; approvals queue; printable statements; supervisor earnings (employee / collaborator). Listers: **My commissions** and **My subscription** (§11).

**Placement:**
- **Milestone 10b** (lister types and commission at listing): the broker type with its verification and the per-country switch; the declarations; purpose and declared commission in the wizard; the commission box and the consent checkbox with the server check (`terms_consent_required`); `listing_consents`; the v2 terms file goes live with `COMMISSION_TERMS_VERSION = 2026-12-v2`; per-country commission rules and subscription tiers in the settings; `supervisor_profiles.supervisor_type`.
- **Milestone 11:** commission on deals with the stored rule (including the minimum, renewals and exchanges), the short-term subscription (tiers, payment, invoices, upgrades, reminders, grace and hiding), collections, supervisor shares, approvals, refunds and the screens above.

**Decided (legal & tax update):** sales tax and invoicing as above (general sales tax when registered; invoices through JoFotara, which also provides the invoice numbering).

---

## 20. Launch readiness (milestone 15)

- **Production launch guard (implemented in the legal & tax update, `server/launchChecks.ts`):** the server **refuses to start in production** while the active commission terms version is a draft (the active version is `2026-12-v1`, §19) **or any company legal setting is missing**. Company legal settings (env, see `.env.example`): company name in Arabic and English (`COMPANY_LEGAL_NAME_AR` / `_EN`), commercial registration number (`COMPANY_CR_NUMBER`), tax number (`COMPANY_TAX_NUMBER`), general sales-tax registration status (`COMPANY_SALES_TAX_REGISTERED`, `true`/`false`; drives the tax on commissions, §19) and the Department of Lands and Survey real-estate office licence number (`COMPANY_DLS_LICENSE_NUMBER`). **Decision:** these stay in environment variables — they are not editable in the back office (§9 settings); changing them is a deployment change and needs a restart. They are shown in the **footer** and on **invoices/statements** (milestone 11: same component, copied onto each invoice record so a later change does not alter issued invoices).
- **Email:** sent through a **free-tier** provider (to be chosen; free products only), behind an `emailService` interface so the provider can change. Bilingual templates (the user's language). A sending failure never blocks the user's action, and addresses and tokens are never logged.
- **Email verification at registration:** a one-time code or link (to be chosen at the start of the milestone); tokens stored as HMAC hashes with an expiry, single use. **Unverified accounts cannot submit listings** (they can browse, save and keep drafts); the check applies from milestone 15, and until then submission is allowed without verification.
- **Password reset** by email link: single-use, short-lived token (stored hashed); the same response whether or not the email exists; a reset revokes the user's sessions (refresh-token families, §13).
- **No SMS OTP in phase 1** (SMS is always paid); listed as a later option (§12).
- **New-device login notice:** an email when someone logs in from a device not seen before (device identified by a first-party cookie id stored as a hash, plus a coarse user-agent summary); the email says how to secure the account.
- **Personal data (Jordan Personal Data Protection Law):**
  - **Export:** the user downloads their data (profile, listings, saved listings, enquiries, viewings, offers, deals and commission records) as a file.
  - **Account deletion:** the user deletes their account; their listings are archived; personal data (name, email, phones, profile) is cleared or replaced; sessions and refresh tokens are revoked. The `users` row is **anonymised, not deleted**: `audit_log` and `status_history` reference it with `ON DELETE RESTRICT`. The audit trail, status history, deals and commission records keep only non-personal references (e.g. a user id with no personal data attached) where the law allows. Enquiry, viewing and offer contact data follows the same rules on request; financing data [P2] per the consent records (§25).
  - The exact retention rules need legal review before launch.

---

## 21. Offers (milestone 10)

- **Who:** logged-in users (not the listing's own lister) on `sale` and `rent` listings that are `published`. Exchange listings take a text **exchange proposal** instead of an amount (no minimum).
- **Minimum:** amount ≥ **X % of the listed price**, X per country (`countries.min_offer_ratio numeric(4,3)`, default `0.800`), set by the super_admin. Validated **server-side** (and in the form), 400 with a clear message: "الحد الأدنى للعرض هو {amount}" / "The minimum offer is {amount}". Rentals: on the listed rent for the listed period.
- **Flow (fixed, §26):** `submitted → under_review` (the listing's supervisor) `→ forwarded` (to the lister) `→ accepted | rejected | countered`; the supervisor can also decline before forwarding (`declined`, reason) and the bidder can `withdraw` an open offer; offers can `expire` (expiry date set by the supervisor). A **counter** is a new linked offer in the other direction (lister → bidder), relayed by the supervisor, with the same states; the chain continues until one side accepts or rejects.
- **Accepted:** the listing becomes `reserved` (§4.2) and a deal is opened (§23); the other open offers on the listing are closed (`superseded`) and their bidders informed through the supervisor.
- **Visibility (replaces `offers_visibility`):**
  - **Visitors and other users:** only the **number of approved offers** (forwarded or later) and the **highest approved amount** — never names, never the bidder's details.
  - **The lister:** all offers forwarded to them (amount, time, conditions; the bidder shown as "a buyer" — no contact details).
  - **The supervisor (in scope) and the super_admin:** all offers with bidder details.
  - **A bidder:** their own offers and counters.
- `offers (id, property_id FK, bidder_id FK, parent_offer_id FK nullable (counter chain), direction ENUM[to_lister, to_bidder], amount numeric(14,3) nullable, currency, proposal_text nullable (exchange), conditions, status ENUM[submitted, under_review, forwarded, accepted, rejected, countered, declined, withdrawn, expired, superseded], status_reason, supervisor_id FK, expires_at, created_at, updated_at)`. The accepted amount is copied to the deal (§23); the asking price is never changed by an offer.
- Overdue reminders: offers `submitted`/`under_review` for more than 48 h, `forwarded` without a lister answer for more than 48 h (§26).

---

## 22. Enquiries & viewings (milestone 9)

**Enquiries**
- **Sources:** the **enquiry form** on the listing page (logged-in users; message, preferred contact time) and **calls/WhatsApp** received on the supervisor's number, logged by the supervisor (caller name and phone encrypted, §8).
- Assigned to the **listing's supervisor** (else the super_admin queue). Pipeline: `new → contacted → qualified → viewing_requested → offer_submitted → converted | closed | lost` (with reason).
- Listers see only **counts** per listing, never the enquirer's details.
- `enquiries (id, property_id FK, user_id FK nullable, source ENUM[web_form, call, whatsapp, other], contact_name_encrypted nullable, contact_phone_encrypted nullable, contact_phone_hash nullable, message, supervisor_id FK nullable, status ENUM[new, contacted, qualified, viewing_requested, offer_submitted, converted, closed, lost], status_reason, created_at, updated_at)` (replaces the earlier call-only enquiry log).

**Viewings**
- Request (by the user, from the listing or an enquiry) → the supervisor **proposes** time(s) → the user **confirms** → it can be **rescheduled** or **cancelled** (by either side, with reason) → after the viewing the supervisor records the **outcome** (`interested`, `not_interested`, `offer_expected`, `no_show`) and notes.
- **Exact location:** when a viewing is **confirmed**, the supervisor shares the exact pin, a map link and the `exact_only` address fields with that client (§4.3). The share is recorded on the appointment (`location_shared_at`, `location_shared_by`) and audited; the client sees it on their viewing page only (`private, no-store`).
- `viewing_appointments (id, property_id FK, enquiry_id FK nullable, user_id FK, supervisor_id FK, status ENUM[requested, proposed, confirmed, rescheduled, cancelled, completed], proposed_times jsonb, scheduled_at, location_shared_at, location_shared_by FK nullable, outcome ENUM[interested, not_interested, offer_expected, no_show] nullable, notes, cancel_reason, created_at, updated_at)`.
- Overdue reminders: requests without a proposal for more than 48 h (§26).

---

## 23. Deals (milestone 11)

- A deal opens when an offer is accepted (listing `reserved`), or when the lister reports "sold/rented through AQAR" (§4.2), or when the supervisor opens one from the follow-up list.
- **Flow:** `reserved → price_recorded` (the supervisor records the **final price** and **evidence**: the contract, or written confirmations — private files) `→ awaiting_confirmation` (buyer and seller confirm in their accounts, or the supervisor records each party's confirmation, with how it was given) `→ completed` (the listing becomes `sold`/`rented`; the **commission is due**, §19). A reserved deal can be `abandoned` (reason; the listing returns to `published`). A completed deal can be **cancelled only with super_admin approval** (§19).
- **Prices are kept separately:** `asking_price` (the listing's price at the time), `accepted_offer_amount` (if any), `final_price`. **Only verified final prices** (completed deals with evidence) feed analytics and price insights; asking prices and negotiated amounts are labelled as such.
- `deals (id, property_id FK, offer_id FK nullable, buyer_user_id FK nullable, lister_user_id FK, supervisor_id FK, deal_type ENUM[sale, rent], asking_price, accepted_offer_amount nullable, final_price nullable, rent_period nullable, annual_amount nullable, currency, status ENUM[reserved, price_recorded, awaiting_confirmation, completed, abandoned, cancellation_requested, cancelled], evidence jsonb (private file keys), buyer_confirmed_at, buyer_confirmation_method, seller_confirmed_at, seller_confirmation_method, completed_at, final_price_verified bool, financing_offer_id nullable (§25, [P2]), status_reason, created_at, updated_at)`.

---

## 24. Currency display (milestone 12)

- Every listing stays in its **country's currency** (CLAUDE.md rule 5). Prices can additionally be shown **converted into a display currency** chosen by the visitor (setting, cookie for visitors), marked **"≈"** and labelled as an estimate.
- **No margin** on display conversion. Rounded to the nearest 1 below 1,000 and to the nearest 10 from 1,000 up (in the display currency).
- **Rates** from a **free** source (to be chosen; free products only, `EXCHANGE_RATES_URL`), fetched daily by a scheduled job and stored: `exchange_rates (id, base char(3), quote char(3), rate numeric(18,8), rate_date, source, fetched_at)`. The rate and its date are stored with any record that used one (e.g. a payment in another currency), so amounts can be reproduced later.
- **Margins** apply only when **collecting commission in another currency** (§19): the rate, the margin and the date are recorded on the payment.

---

## 25. Financing

**Calculator (phase 1, milestone 12)**
- On the listing page: price (prefilled with the asking price, editable), down payment (amount or %), annual rate (labelled "interest or profit rate"), years → **monthly instalment** and **total cost** (annuity formula; 0 % handled). Clearly marked as an **estimate**, not an offer. Calculation in the browser; nothing stored.
- Later the entry point for financing requests (below).

**Financing providers [P2]** (role `financier`)
- **Who:** licensed financial brokerage companies and licensed banks offering mortgage financing.
- **Onboarding:** an organisation account — name (ar/en), type (`bank`, `financial_broker`), licence number, regulator, countries served, logo — **approved only by the super_admin after licence verification**. The organisation has several staff users (role `financier`) and **sees only requests addressed to it**.
- **Financing request:** a logged-in user applies from the listing page (starting from the calculator): income, employer, existing obligations, down payment, requested tenor, documents (**private, encrypted**). The applicant chooses one or more financiers, or all active financiers in the country, and gives **explicit consent per financier** to share their data (consent record with time and text version — Jordan PDPL).
- **Financier access:** for each request addressed to it, the full property data needed for valuation (exact location, area, features, photos, parcel identifiers) — **never the owner's real phone**. The listing terms include the lister's consent to share property data with licensed financiers when a buyer applies for financing (§4.1, §7).
- **Financier response:** decision (`approved`, `conditionally_approved`, `rejected`, `more_info_needed`) with reason; offer details: financing amount, rate type (**interest or Islamic profit rate, fixed or variable**, labelled correctly), rate, tenor, monthly instalment, fees, conditions, offer expiry date.
- **Applicant:** compares received offers side by side and selects one; the selection is linked to the deal (`deals.financing_offer_id`). AQAR never presents an offer as guaranteed.
- **AQAR customer benefit:** AQAR takes **no fee or commission from financiers**. Each financier's agreement defines an "AQAR customer benefit" (rate discount, processing-fee waiver, or cashback on funding), stored per financier with validity dates. **Every financier response states this benefit in a separate, clearly labelled field**, shown on the offer and in the comparison. The applicant-facing text says the benefit is provided by the financier under its agreement with AQAR, and that **AQAR receives nothing from the financing**.
- **Controls:** every view of applicant data is audited; expected response time per financier (e.g. 3 business days) with overdue reminders; financiers see only their own requests.
- **Data model:** `financiers`, `financier_users`, `financier_benefits (validity dates)`, `financing_requests`, `financing_request_targets` (per financier, with consent), `financing_consents (text version, time)`, `financing_documents` (encrypted, private), `financing_offers`. **Prepared in phase 1** where it avoids later migrations or re-consent: the `financier` role value (milestone 7), `deals.financing_offer_id` (milestone 11, nullable; FK added in P2), and the data-sharing clause in the listing terms (next terms version, before launch). The rest is delivered in phase 2.

---

## 26. Workflows, status history & reminders

- **Workflows are fixed and predefined in code** (listing review, agent registration, enquiries, viewings, offers, deals, payments, approvals). There is **no configurable workflow, SLA or permission engine in phase 1** (§27).
- **Every status change is stored** with actor, time and reason: `status_history (id bigserial, entity_type, entity_id, from_status, to_status, actor_user_id FK nullable, reason, created_at)` — append-only like `audit_log`, so an engine can be added later without losing history.
- **Overdue reminders (simple):** a scheduled job in the app process (every 15 minutes) flags items waiting longer than fixed thresholds — **48 h** for pending listing reviews, agent registrations, offers under review or awaiting the lister, viewing requests without a proposal, and payments awaiting confirmation. Overdue items are highlighted in the back office (per supervisor and for the super_admin) and, from milestone 15, emailed daily to the person responsible. Thresholds are constants in code, except the listing review deadline, a per-country setting (§4.2 B3; the job runs from milestone 7b-2 and also reassigns listing reviews at twice the deadline). Agent registrations and licence renewals show the 48 h overdue badge in their queue (milestone 7c; waiting for the applicant is not overdue). **Office licence reminders** (milestone 7c, same job): every 2 days from 7 days before the DLS licence expires until a renewal is approved or the grace period ends, one in-app reminder to each agent of the office (`companies.license_reminded_on` makes it once per day).

---

## 27. Later phases

- **[P2] Financing providers** (§25).
- **[P2] Disputes:** initiation (by a party or the supervisor), assignment, evidence (private files), resolution and full history.
- **[P2] Market intelligence:** paid indicators, the Partner API, the public index and the valuation tool; see §28 (the phase 1 baseline and per-listing indicators are milestone 12b).
- **[P3] Property catalog** separate from listings: asset hierarchy (land → building → units); listings reference assets; identity resolution (identifiers, location, features) with **manual review of uncertain matches**; merge history.
- **[P3] Configurable workflow, SLA and permission engines** (built on `status_history`, §26).
- **[P3] Native mobile apps** (iOS/Android), after launch, on the same `/api/v1`.

---

## 28. Vision & data products (Aqar Intelligence)

**Aqar Intelligence** is the operating company's data line. Phase 1 starts with **market reference prices** and **per-listing indicators** (§28.1–28.2). These are followed by paid market indicators for banks, developers and investors [P2]:
- price per m²;
- asking vs negotiated vs verified final prices (§23);
- time on market;
- trends by area and period;
- a confidence indicator.

**Everything is aggregated and anonymised:** no indicator or export ever identifies a listing, a lister, a buyer, an exact location or a parcel (rules 1–2 in CLAUDE.md, §2.3–2.4, §8).

### 28.1 Seed baseline (phase 1, milestone 12b, before launch)

Before the platform has its own data, each area and type gets a **reference baseline** from public sources.

- **Table:** `market_baselines (id, country_code FK, admin_area_id FK, property_type, metric, low, median, high, unit, as_of, source, source_url, confidence, method, notes, created_at, updated_at)`:
  - `low` / `median` / `high`: `numeric(14,3)`, each nullable. A source may give only a median or only a range. The unit is in `unit`, e.g. `JOD/m2` or `JOD/month`.
  - `property_type`: a type key of the taxonomy (§4.1); `apartment_1BR` / `apartment_3BR` stay as reference rows (below). Land rows may carry the zoning in `segment` (e.g. `residential_b`) once a source gives it.
  - `metric`: e.g. `sale_price_per_m2`, `rent_monthly`.
  - `confidence ENUM[very_low, low, medium, high]`.
  - `method`: free text, e.g. `listing_average`, `2020_range_uplifted`, `crowd_index`, `listing_sample`, `cost_plus_land`, `press_range`.
  - `source_area_ar` / `source_area_en`: the area name as the source gave it.
  - `segment`: nullable text, used when several source areas map to the same `admin_area`, e.g. `centre` and `outside`.
  - `mapped_to_parent bool`: true when the source area had no exact match and the row sits on a parent area (see the mapping below).
  - Unique on (`admin_area_id`, `property_type`, `metric`, `as_of`, `segment`), with nulls treated as equal.
- **Import:** a **versioned import script** (e.g. `npm run intelligence:import-baseline -- <csv>`) reads `docs/intelligence/aqar-intelligence-seed-baseline-2026-11.csv`.
  - **Area matching:** the CSV names areas, not ids (`governorate_ar/en`, `area_ar/en`). The script maps them to `admin_areas` using the normalised name (`aqar_normalize_ar`, §5.6), inside the governorate.
  - **Governorate aliases:** the CSV calls Amman governorate "العاصمة" (the capital); in `admin_areas` it is "عمان". The script holds the governorate aliases with the mapping below.
  - **Parent mapping** for source areas with no `admin_areas` match. Each row goes to the nearest parent area, with `mapped_to_parent = true`. The mapping is a versioned list in the import script, and this table is its record:

    | Source area (CSV) | Rows | Mapped to | `segment` | Use |
    |---|---|---|---|---|
    | عمّان المركزية / Amman centre | rent, `apartment_1BR` and `apartment_3BR` | Amman **governorate** | `centre` | General rent reference for Amman |
    | عمّان خارج المركز / Amman outside | rent, `apartment_1BR` and `apartment_3BR` | Amman **governorate** | `outside` | General rent reference for Amman |
    | إربد (مناطق مخدومة) / Irbid serviced areas | land, sale per m² | Irbid **city** | — | City-level land reference |
    | السكنيات / Residential areas (Aqaba) | apartment, sale per m² | Aqaba **city** | — | City-level apartment reference |

  - **Fallback use:** a parent-mapped row is a fallback only. Indicators use it only when the listing's own area, and any area between it and that parent, have no data. The confidence indicator says the figure is a wider-area reference.
  - **Rows still unmatched:** a row that matches neither an area nor the mapping is **reported and not imported**, never guessed. A new mapping entry, added to the script and to this table, brings it in.
  - **Bedroom-band types** (`apartment_1BR`, `apartment_3BR`) are stored as given. They are reference rows for rent and do not feed the per-m² formula.
  - **Re-running is idempotent:** the script upserts on the unique key, and the report lists inserted, updated, unmatched and invalid rows.
- **Editing:** the super_admin can edit baselines in the back office (add, edit, retire). Every change is audited (`audit_log`, before/after), and baselines are never deleted.
- **Platform data replaces the baseline** for an area and type once it has **30 or more approved listings**. The value then becomes the **median of approved listings** (price per m², outliers removed: outside 1.5 × IQR). **Verified final prices** from completed deals (§23) get the **highest weight**; asking prices count as asking prices. The baseline stays stored for history, and the indicator shows which source it used.

### 28.2 Per-listing indicators

**Phase 1 (shown from launch, milestone 12b):**
- **Land: asking price vs administrative price** — the ratio of the listing's asking price per m² to the DLS administrative price (§2.4). Shown only as an **aggregate reference** (e.g. the basin's or area's median administrative price), never the parcel's own figure, which is staff only. Where market data is thin (fewer listings than the thresholds), the aggregated administrative price is the **fallback reference** for land, with its confidence marked low.
- **Price vs area:** the listing's price per m² ÷ the area median for its type.
  - Within ±10 % it is shown as "in market"; above or below that, by how much.
  - The area median comes from the deepest area with data: the listing's area, else its city, else its governorate.
- **Estimated value range (v0 formula):** area median per m² × the listing's area × factors.
  - **Factors:** floor, age, finishing, size band and view. Each factor is a constant in code, versioned with the formula (`v0`).
  - **New listing fields (milestone 12b):** optional `finishing` and `view`. They are added to the listing form and to §4.1, with values from fixed lists in i18n, and are never required.
  - **Missing input:** when a listing lacks an input (e.g. listings without `finishing` or `view`), that factor is neutral (1.0).
  - **Range:** ±8 % at high confidence, ±15 % at medium, ±25 % at low. With very low confidence, no range is shown.
- **Confidence indicator:** from the sample size, the share of verified prices and the age of the data (`as_of`, or the newest listing). Shown as a level (low / medium / high) with a short explanation.
- **Estimated monthly mortgage payment:**
  - **Defaults:** 20 % down payment and the **current average bank rate**. The rate is a per-country setting kept by the super_admin, informed by the market series (§28.3), and shown with its date.
  - **Editable by the visitor:** it uses the same calculator as §25 (in the browser, nothing stored).
- **Later indicators** appear **automatically once their data thresholds are met** (each threshold is a constant in code): rental yield, payback years, area trend, demand, expected time to sell, negotiation gap, price vs replacement cost and market timing. **An indicator is never shown without enough data:** it is hidden, not shown as zero or as a guess.
- **Labelling:** every figure is labelled **"reference estimate, not an official valuation"** (i18n, both languages).
- **Lister side (submit wizard, §7):** the lister sees the indicators before submitting. A price **more than 25 % above the area median** gets a **friendly notice**. It is **never blocked** and never changes the review.
- **Privacy:** indicators are computed from aggregates. The public payload has the figures only, with no comparable listings' ids, prices or points. Text from listings never enters indicator output (contact masking, §8.1, is unaffected).

### 28.3 Market series

- **Table:** `market_series (id, country_code FK, period, metric, value numeric, unit, note, source_url, created_at, updated_at, updated_by FK users)`:
  - `period` is a month (`2026-04`), a year (`2025`), a range (`2026-01..10`) or a date (`2026-09-21`), stored as text with `period_start` / `period_end` dates for sorting.
  - Unique on (`country_code`, `period`, `metric`).
- **Seed:** `docs/intelligence/aqar-intelligence-market-series-2026-11.csv`:
  - Department of Lands and Survey (DLS) monthly and annual trading figures;
  - the Central Bank of Jordan (CBJ) policy-rate change;
  - rent inflation.
- **Updates:** the super_admin updates it **monthly** in the back office (audited).
- **Use:** context for the area-trend and market-timing indicators and for the public index (§28.6). It is never used as a price for a single listing.

### 28.4 Partner API [P2]

- **Path:** `/api/partner/v1`, separate from `/api/v1`.
- **Keys:** per-partner **API keys**. They are stored **hashed** and shown once, **revocable** and **scoped** to `public_listings`, `market_indicators` and `financing_requests` (the last for financiers, §25).
- **Limits and billing:** per-key **rate limits** and **quotas** (the usage counts are the basis for billing).
- **Audit:** **every call is audited** (key, endpoint, time, result size; no response bodies).
- **Docs:** **OpenAPI** documentation.
- **Privacy:** the same rules as the site. It **never returns phones, exact locations (`point`), parcel or unit identifiers (`property_identifiers`) or personal data**. It uses explicit allow-list serializers.

### 28.5 Regulatory reference [P3]

A supervisory dashboard for the competent authorities: DLS, the Anti-Money Laundering and Counter Terrorist Financing Unit (AMLU), the Central Bank of Jordan and the Department of Statistics.
- **Conditions:** only under a **formal agreement** and a **legal basis under the Personal Data Protection Law No. 24 of 2023** (§29.6).
- **Content:** **aggregated indicators by default**. Anything finer needs that legal basis and is audited per view.
- **Official data from DLS:** a future agreement with the Department of Lands and Survey for **automated parcel lookups** (administrative price, computed area, parcel point) would replace the manual entry of §2.4. Until then nothing is fetched or scraped from maps.dls.gov.jo.

### 28.6 Public index and valuation tool [P2]

- **"Aqar Index":** a public monthly report of aggregated prices and trends by area, with its method and confidence shown.
- **"What is my property worth?":** a free tool. It runs the §28.2 estimate on what the visitor enters, with the same labelling, and stores nothing unless the visitor chooses to list.

---

## 29. AML/CFT compliance (phase 1, required at launch)

AQAR is a real-estate business. Under Jordan's **Anti-Money Laundering and Counter Terrorist Financing Law No. 20 of 2021**, that makes it a **designated non-financial business or profession (a reporting entity)**, supervised by the **Companies Control Department** (§29.6). The items below are built in milestones 11 and 11b (§18).

### 29.1 Compliance officer

- **New role:** `compliance_officer`, the money-laundering reporting officer (MLRO). It is **appointed by the super_admin** (never self-registered), and the appointment is audited.
- **Rights:** sees customer due diligence records, risk flags and compliance cases. **No geographic scope:** they cover every country the company operates in, unless the super_admin limits them by country.
- **Limits:** they do not moderate listings or run deals.
- **Super_admin access:** the super_admin can see the same data.
- **Other roles:** supervisors and every other role see none of it, beyond the "under review" marker (§29.4).

### 29.2 Customer due diligence (deal stage, milestone 11)

- **When:** at the deal stage (§23), for **both buyer and seller**.
- **What is recorded:**
  - **identity**: the document type and number, and copies as **private files**;
  - the **beneficial owner** when a **company or an agent acts for someone**, with that person's details and the relationship;
  - the purpose of the transaction and the **source of funds** for payments above a threshold (setting).
- **Storage:** **encrypted** (AES-256-GCM, like `owner_phone_encrypted`), in private files outside `/uploads`.
- **Visibility:** the **compliance officer and the super_admin only**. Every view is audited. The data is never in public responses, loader data outside these screens, logs or the search index.
- **Relation to rule 2:** rule 2 in CLAUDE.md ("never collect personal civil IDs") covers listings and listers. **CDD is the legal exception**, collected only at the deal stage, for AML/CFT, and kept only here (§29.6).
- **Deal completion:** a deal cannot be **completed** (§23) until CDD is recorded for both parties, or the compliance officer records why it was waived. A waiver is audited.

### 29.3 Risk flags (rules, configurable)

**Where flags come from:** rules run on deal events (price recorded, parties confirmed, payment recorded) and create **flags** for the compliance officer. **Who configures them:** each rule has thresholds in country settings, edited by the super_admin and audited.

**The rules:**
- a **large gap** between the agreed final price and the reference price (§28), the declared price, or — for parcels with a DLS check (§2.4) — the **administrative price** (agreed price per m² vs the administrative price per m²);
- **quick resale** of the same parcel (via `property_identifiers`) within a set period;
- **repeated parties**: the same buyer, seller or beneficial owner across deals within a set period;
- **large cash payments** above a threshold;
- a **mismatched beneficial owner**: the declared beneficial owner differs from the paying party or the account holder;
- a **sanctions-list match** (targeted financial sanctions). Parties are screened against the UN and national lists, loaded from **free official files** (no paid screening service) and refreshed on a schedule. A possible match blocks completion until the compliance officer clears or escalates it.

**Flag records:** `compliance_flags (id, deal_id FK, rule, details jsonb (no free text from listings), status ENUM[open, dismissed, escalated], decided_by, decided_at, reason, created_at)`. Every status change goes to `status_history` (§26).

### 29.4 Case management (milestone 11b)

- **Cases:** **confidential cases** for the compliance officer. A case is opened from one or more flags, or manually.
- **Contents:** linked deals and flags, notes, attachments (private, encrypted) and the **decision**:
  - **no report**, with the reason;
  - **reported to AMLU**, with the **date reported** and **AMLU's reference**.
- **Status:** `compliance_cases (id, status ENUM[open, under_review, closed_no_report, reported], opened_by, assigned_to, decision, reported_at, amlu_reference, created_at, updated_at)`. Every change goes to `status_history` and `audit_log`.
- **No tipping off:**
  - nothing about a flag or a case is visible to the **parties** or to **supervisors**;
  - the only thing shown outside compliance is a neutral **"under review"** on the deal, with no reason;
  - notifications, emails and loader data never mention a case;
  - the deal's supervisor learns only that completion is on hold.

### 29.5 Retention and training

- **Record retention:** CDD records, flags, cases and the related deal records are kept for the period set by the **AMLU instructions**. The period is a setting, at least the legal minimum.
  - This overrides account deletion (§20) for those records. The user's other data is anonymised as usual.
  - Records are deleted or anonymised automatically when the period ends, and that run is audited.
- **Staff training acknowledgement:** staff (super_admin, supervisors, compliance officer) record that they completed AML/CFT training, with the date and the training version. The back office shows who is missing or overdue (refreshed yearly, setting).

### 29.6 Lawyer review list

**Every point here needs legal confirmation before launch.** Items marked elsewhere in this spec are listed too.

1. **AQAR's status:** that AQAR is a reporting entity under AML/CFT Law No. 20 of 2021 as a real-estate business, and that the Companies Control Department is the supervisor. Also the registration or notification needed before launch.
2. **CDD:** the scope, when it applies (sale and rent, thresholds), the accepted documents, and how beneficial ownership is checked (§29.2).
3. **Collecting ID documents:** the legal basis for collecting and storing national ID and passport data for CDD under the PDPL, and how this fits the "no civil IDs" rule (§29.2).
4. **Reports to AMLU:** the deadlines, format and channel for suspicious transaction reports, and whether any threshold-based reports are required (§29.4).
5. **No tipping off:** the wording shown to parties and staff ("under review") and the hold on completion (§29.4).
6. **Retention:** the period under the AMLU instructions, and how it interacts with PDPL deletion rights (§29.5, §20).
7. **Sanctions screening:** which lists, how often, and the obligations on a match (§29.3).
8. **Regulatory dashboard:** the legal basis and agreement terms for any sharing with authorities (§28.5).
9. **Aqar Intelligence products:**
   - that the indicators and the "reference estimate, not an official valuation" wording do not count as regulated valuation (§28.2, §28.6);
   - the licensing of the source data used in the baselines (§28.1);
   - the anonymisation standard for paid data and the Partner API (§28.4).
10. **Listing during the licence grace period** (§3): whether an agent may keep listing for the grace period after the office's DLS licence has expired (default 15 days), and what AQAR must check or record meanwhile.
11. **Unlicensed brokers** (§19.1): may the platform publish an unlicensed broker's listings and take a share of their commission?
12. **Already in the spec:** brokerage licensing and the commission terms per country (§19), and the retention rules for personal data (§20).

---

## 30. Social publishing and social inbox (milestone 13b)

Approved listings are posted to the company's Facebook Page and Instagram business account in each country. Comments and messages about them become enquiries for the listing's supervisor. The lister agrees to this in the terms (`2026-12-v2`, clause 9). It uses the Meta Graph API, which is free; no paid social tool.

### 30.1 Publishing
- **Channels:** per country, the company's **Facebook Page** and **Instagram business account**. `social_channels (id, country_code FK, platform ENUM[facebook_page, instagram_business], external_id, name, access_token_encrypted (AES-256-GCM), is_active, created_by, created_at, updated_at)`, managed by the super_admin (audited; the token is never shown again or logged).
- **When:** on **approval** (§4.2), one post per listing **per active channel of the listing's country** is queued. Posting is **asynchronous** and **never blocks or fails the approval**.
- **Queue:** a database-backed job queue run by the in-process scheduler (like the availability job, §26): retries with backoff (e.g. 1 min, 10 min, 1 h, 6 h, then `failed` for the super_admin to retry), idempotent, safe when two instances run (advisory lock).
- **Records:** `social_posts (id, property_id FK, channel_id FK, status ENUM[queued, posted, failed, updating, deleted], external_post_id, attempts, last_error, posted_at, updated_at)`, unique `(property_id, channel_id)`.
- **Later changes:** when the listing is **sold, rented, withdrawn/archived, or rejected later**, its posts are **updated** (marked sold/let) or **deleted**; a price change updates the caption.
- **Content (allow-list, like the public serializers):** photos, title, price, the **approximate area** name, a link to the listing page with **UTM tags** (`utm_source=facebook|instagram&utm_medium=social&utm_campaign=listing`), and the **supervisor's work number**. **Never:** the parcel key or other identifiers, the exact pin, the lister's name or phone, or anything from the listing text that the contact-detail masking would hide (§8.1).

### 30.2 Social inbox
- **Webhooks:** `POST /api/webhooks/meta`, separate from `/api/v1`, verified with the app secret (`X-Hub-Signature-256`), with the subscription handshake on `GET`. It receives **Page comments, Messenger messages and Instagram DMs**.
- **Matching:**
  - a **comment on a listing's post** → that listing;
  - a **DM referencing a listing** (its link or reference number, or a reply to a listing post's story or share) → that listing;
  - otherwise **unmatched** → the super_admin's social queue, where it can be linked to a listing by hand.
- **Enquiries:** a matched message becomes an **enquiry for the listing's assigned supervisor** (§22, milestone 9 pipeline), with the platform, the sender's name and handle, and the text. Later messages in the same thread join it.
- **Replies from the back office:**
  - **DMs:** the supervisor replies from the enquiry screen; a **countdown shows Meta's 24-hour messaging window** (after it, replying is disabled, per Meta's rules).
  - **Public comments:** a standard reply only ("details sent privately"), in the comment's language. **No prices or details in public replies.**
- **Records:** `social_messages (id, channel_id FK, platform, kind ENUM[comment, dm], external_thread_id, external_message_id unique, sender_name_encrypted, sender_handle_encrypted, text_encrypted, property_id FK nullable, enquiry_id FK nullable, direction ENUM[in, out], sent_by FK nullable, received_at, window_expires_at)`.
- **Privacy:** social contact data is a **buyer's contact detail** (CLAUDE.md rule 1): encrypted at rest, visible only to the supervisor in scope and the super_admin, every view audited, never in public output, loader data outside those screens, or logs.

### 30.3 Prerequisites and later
- **Before 13b ships:** Meta **Business verification** and **app review** for the permissions used (publishing to the Page and Instagram, reading engagement, and messaging); a privacy-policy URL. Tokens and the app secret come from `.env` or encrypted rows, never from the repo.
- **[P2]:** Snapchat, TikTok, Telegram and WhatsApp.
