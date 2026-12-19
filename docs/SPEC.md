# Aqarest — Product & Technical Specification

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
| Markets | Multi-country. Phase 1 launches **Jordan**; Saudi Arabia, Kuwait, UAE, Egypt and Germany exist in the schema with `is_active = false`. The super_admin activates or deactivates a country, with a required reason and a readiness checklist the server enforces (§2.1, milestone 7g). A user's **phone country** is separate from the markets: a phone from any country may register, enquire and list in an active market (§8). |
| Currency | One currency per country (JOD, SAR, KWD, AED). Not selectable per listing. All searches are scoped to one country. |
| Roles | `super_admin`, `supervisor` (Aqarest employees with a geographic scope), `agent` (brokers and companies; registration needs approval), `owner`, `financier` [P2]; visitors browse without an account (§3). |
| Organizations | Every agent belongs to an **organization**: a real-estate company or office; an unlicensed broker is an organization of one. Members have equal rights and no roles; only staff add or remove them. The organization is the lister for terms, consent, commission, invoices, licence checks and subscriptions; the submitting member is recorded for audit (§3.1, milestone 7h). |
| Supervisors | Every listing is **assigned to the supervisor whose scope contains its area**; all communication with interested users goes through that supervisor. Listers never receive buyers' contact details (§3, §8); the one exception is the introduction notice (buyer's first name and family initial with the reference number, §22.3). |
| Offers | **Phase 1**, through the supervisor; minimum offer per country (default 80 % of the listed price). The public sees only the number of approved offers and the highest approved amount — never names. Replaces the owner-chosen `offers_visibility` (§21). |
| Location privacy | **Every listing is shown publicly as an approximate area** (a 150 m circle; the public point is 50–100 m from the pin), for all property types (no owner choice). Units in one building share one public point and one map pin (§4.3). The owner places the exact pin; the supervisor shares the exact location and map link with the client when a viewing is confirmed (§22). |
| Dev environment | VS Code + Claude Code, PostgreSQL/PostGIS via Docker, `.env` for secrets |
| Software & services | **All software is free / open source; only hosting is paid.** No paid third-party services or APIs, with three approved exceptions, each behind a feature flag (§32) and off until its contract or approval: the payment provider's fees (eFAWATEERcom, §34), WhatsApp Business messages (Meta's per-message pricing, §33) and an optional LLM with a monthly cost cap that switches it off (§37; only the **conversational AI** comes before launch, the other LLM features after it, §37.0). |
| Feature flags | Own table, read from memory, no external service (§32). New features are off in production and on in development until enabled. Flags never control security settings. Flags are not entitlements: who may use a paid feature is decided by packages and subscriptions (§38). |
| Notifications | One channel layer for every notification: in-app now, email from milestone 15, WhatsApp prepared in milestone 8 and off until Meta approves the templates (§33). |
| Hosting | **One Linux VPS** (provider TBD, e.g. GoDaddy VPS) running **Node 24 LTS** (app), **PostgreSQL 16 + PostGIS** (database) and **Caddy** (reverse proxy, automatic HTTPS). Port read from `process.env.PORT`. `engines.node` is `>=24 <25` (Node 24 LTS). |
| Production database | PostgreSQL 16 + PostGIS **on the same VPS**, connected via `DATABASE_URL` (listening on localhost only), with the **`postgresql-contrib`** package installed (the `pg_trgm` extension used by text search, §5.6). Docker PostGIS (`docker-compose.yml`) is for local development. |
| Image storage | Always behind the storage interface. **`LocalDiskStorage` in development and production** — on the VPS, files live on its disk under `UPLOAD_DIR` and are served at `/uploads`. |
| Staging | A permanent test copy behind **Cloudflare Access** (Oracle Cloud Always Free VM, Ubuntu 24.04 ARM64, Cloudflare tunnel, no inbound web port), updated automatically from `main` (pull-based timer, rollback on a failed health check). `APP_ENV=staging` runs the production build in its **staging mode**: every request needs a valid Access JWT; the dev quick login on the staging host (super_admin only for `STAGING_ADMIN_EMAILS`); a demo banner, noindex, demo phone numbers only, no outgoing email or WhatsApp, an upload quota. The production guards key on `APP_ENV=production`. Scripts in `deploy/` (reused for production in milestone 16); see `docs/deploy/staging.md`. |
| Backups | **Nightly** `pg_dump` of the database and a copy of `UPLOAD_DIR` and `PRIVATE_UPLOAD_DIR` (private files, encrypted at rest: useless without `ENCRYPTION_KEY`, which is kept separately), kept off the VPS (destination TBD with the provider). |
| Revenue model | **Commission on deals, paid by the lister only** (the client never pays a commission). Rates come from **commission rules** the super_admin designs per country (§19.2, milestone 10b): matched on area, property type, deal nature and lister type, with validity dates, versioned once used, with a simulator. **Seeded with today's model:** direct owners/developers 1 % of a sale, 3 % of the first year of an annual lease, 1 % of the first year of an investment lease (تضمين); real-estate companies and brokers 25 % of their declared commission, at least 0.5 % of the final price; no commission on renewals after the first year or on exchanges. **No retroactive effect:** the rule and amount shown at consent are stored on the listing's consent record and on the deal. **Short-term rentals** (daily/weekly/monthly, under a year): no commission; a yearly **package** by number of listings (seeded JOD 5–50, §19.3). **Packages and subscriptions** (milestone 9c, §38): super_admin-designed packages give users or organizations entitlements; **no package changes search ranking, pin prominence or public visibility**. Sales tax (16 %) is a per-country setting added on top when registered. The lister gives **explicit consent** to the terms and the stated commission before submitting (§19.4). Supervisors earn a share of Aqarest's collected commission (seeded employee 0.5 %, collaborator 5 %; rules of the same engine, §19.5). **Separate service fee:** a remote viewing costs the buyer a service fee (JOD 5 including tax, per-country setting; free until online payment is live, §22.2); it is not a commission. **Online payment** through eFAWATEERcom (Aqarest as a biller) in milestone 9b, live before launch (§34); the manual path (bank transfer / CliQ with proof, confirmed by the super_admin, §19.6) stays as a fallback. Waivers, downward price corrections, refunds (except the two automatic remote-viewing fee refunds, §19.8) and cancellations need super_admin approval. **Terms v3** (replacing the committed `2026-12-v2`, which never goes live) go live with milestone 10b and refer to "the rate shown and accepted at submission" instead of fixed numbers (§19). Brokerage licensing and the terms need legal review per country before charging (§29.6). |
| Free periods and promotions | **An admin option, never a constant** (§38.7, milestone 9c): the super_admin decides which packages, paid features and service fees are free or discounted, for which country and audience, and **between which dates**; every change has a reason and is audited, and the value applied is recorded on the invoice or subscription (no retroactive effect). **Commission is not part of it:** it is set per listing by the commission rules and the lister's consent (§19.2, §19.4), so a commission-free period is a zero rule with validity dates. **Launch plan (owner, 2026-12-15):** every feature free for the first 6 months; of the AI features only the **conversational AI** (§37.0, §41.14) is offered in that period. |
| Personalisation and ranking | **The default map and list order uses only what the user stated in this search** (area, filters, purpose); learned preferences appear only in labelled surfaces: a "Suggested for you" rail and a "Best fit for me" sort the user picks; variety (MMR) is opt-in (§40.3, §40.11; **owner decision, 2026-12-15**). No payment, package, quality, freshness or intelligence signal ever enters the ranking (§14.4, §38.5, §40.2). |
| Visitor behaviour | First-party only (no third-party analytics or pixels), **consent per purpose** (§41.4), no coordinates or destinations in events, **never changes the order of results**; it feeds the OR's next-best-action (a prompt, a suggestion or silence) and aggregate demand and investor-interest signals (§41). |
| Social publishing | Approved listings are posted to the company's Facebook Page and Instagram business account per country; comments and DMs about them become enquiries for the supervisor (§30, milestone 13b). Meta Graph API (free); Meta business verification and app review first. Other networks [P2]. |
| Currency | Listings stay in their country's currency. Other currencies are a **display conversion only**, marked "≈", no margin (§24). |
| Financing | Phase 1: an estimate calculator on the listing page. Licensed banks and financial brokers as financing providers are **[P2]**; Aqarest takes no fee from them (§25). |
| Market intelligence | **Aqar Intelligence** (§28): phase 1 has reference baselines (seeded from public sources, replaced by platform data at 30+ approved listings), reference deals collected from real-estate offices (milestone 12a, §28.9), the **asking-price index** and per-listing indicators with honest confidence labels and a published methodology, labelled "reference estimate, not an official valuation" (milestone 12b, §28.2, §28.8), indicator history (§28.7), nearby places (12c, §35), heat maps (12d, §28.10) and public area pages (13, §6.1). Paid indicators, the Partner API and the public index are [P2]. Aggregated and anonymised only. |
| AML/CFT | Aqarest is a reporting entity under Law No. 20 of 2021 (§29): customer due diligence and risk flags at the deal stage (milestone 11), a `compliance_officer` with confidential cases (11b), no tipping off. Required at launch; legal points in §29.6. |
| Workflows | **Fixed, predefined in code** (no configurable workflow/SLA/permission engine in phase 1). Every status change is stored with actor, time and reason, so an engine can be added later (§26). |
| Text search | **PostgreSQL only**: full-text search (`arabic` / `english` configs) + `pg_trgm` + an Arabic normalization function (§5.6). No Elasticsearch or paid search service. |
| Email | A **free-tier** email provider (to be chosen; free products only) for verification, password reset and security notices (§20). No SMS in phase 1 (SMS is always paid). |
| Admin control | **Admin-controlled, not hard-coded, wherever practical** (§0.1): features, settings, thresholds, limits, user-facing texts and commercial values are set by the super_admin in the back office, with a reason, audited and versioned. Code holds the safe defaults and the rules that must never be switchable: security, privacy, neutrality and legal invariants. |


### 0.1 Admin control over hard-coding (standing rule, 2026-12-15)

**Principle.** A feature, setting, threshold, limit, user-facing text or commercial value is **controlled by the super_admin in the back office rather than fixed in code, whenever that is practical**. The code ships a safe default and the checks; the business decides the value. A request for a new feature therefore includes, in its design, which parts the super_admin controls and where they are kept.

**Where each kind of value lives** (one home per kind, never a second mechanism):

| Kind | Home | Notes |
|---|---|---|
| A feature on or off (platform, environment, country, user group, user) | **Feature flags** (§32, milestone 7f-flags) | Registry of keys and code defaults in `app/kernel/shared/featureFlags.ts`; the value in `feature_flags`. On/off only. |
| Who may use a paid feature, and its limits | **Packages and entitlements** (§38, milestone 9c) | Never a flag alone, never a constant. A paid feature needs its flag on and the entitlement (§32.3). |
| Commission and supervisor-share amounts | **Commission rules** (§19.2, milestone 10b) | Never a rate in code or in settings. |
| Free periods and promotions (e.g. the free launch months) | **Packages and entitlements** (§38.7 promotions) plus **commission rules** (§19.2) | A promotion (free access or a discount, for a country and audience, with **required start and end dates**) is answered by the entitlement service, or a complimentary or zero-price package grant with dates; a zero-commission rule with `valid_until` waives commission for that period. Each is versioned and recorded on the subscription, invoice line, consent or deal it applied to, so the promotion ending changes nothing already agreed. No date or price of a promotion is in code. |
| Operational numbers of a country (deadlines, review hours, grace periods, workload caps, minimum offer, fees, tax rate, tolerances) | **`countries` / country settings** (§9 "Settings", §2.1) | Edited on `/:lang/backoffice/settings` and the countries screen. |
| Parameters of formulas and engines (weights, priors, bands, data gates, minimum counts) | **`intelligence_params`** (§40, milestone OR-0e) | The one registry for OR and behaviour parameters, with namespaces `or` / `behavior` / `copy_caps` (§40, §41). Per country, versioned with an effective date; each stored result records the parameter version it used. Until OR-0e a parameter may be a named constant in one module file with its future key noted. |
| User-facing texts the business wants to change (notices, banners, help texts, message templates, e-mail and WhatsApp wording) | **Database copy over the i18n files** | Stored as `*_ar` / `*_en` (rule 6), keyed by the i18n key. The i18n files stay the source of every key and the **fallback**: a missing or empty override shows the file text. Added by the milestone that first needs an editable text. Message templates (§33.3 WhatsApp, §41 behaviour messages) use the same home. **An override is validated before saving:** the same placeholders and plural categories as the i18n key, no phone numbers, emails or links (§8.1), "Aqarest" in Latin letters (§14.1), and none of the forbidden words ("market price", "opportunity" in public text, featured/promoted wording; §28.2, §14.4). |
| Legal documents (terms, privacy) | **Versioned documents** (§19, §20) | A change is a new version with legal review; an accepted version is never edited in place. |

**Every admin change** is made by the super_admin (or the role the section names), with a **required reason**, written to the **append-only `audit_log`** with before/after values, and **versioned** wherever a stored result, consent or deal depends on the value (the value used is recorded with it, never re-read later: no retroactive effect, as for commission rules). Changes apply through the normal read path (flags from memory, refreshed every minute; settings and parameters read per request or cached with the same refresh), without a deploy.

**Never admin-switchable — these stay in code, with tests:**
- **Security:** authentication, sessions, rate limiting, CSRF and origin checks, encryption, the production guards, `DEV_QUICK_LOGIN` and other environment-only switches (§13, §32.3).
- **Privacy:** contact and phone privacy, location privacy (`display_point`, the approximate area, never exposing `point` or `anchor_point`), property identifiers staff-only, contact masking in listing text, staff-only signals (CLAUDE.md rules 1–2, §4.3, §8, §31). An admin never turns a protection off. Where a privacy number is a setting at all, the code enforces its safe range. Some are not settings: the 50–100 m location offset is a code constant.
- **Privacy minimums are floors:** the public minimums (at least 3 listings per aggregate, 5 for area pages, 5 deals from 2 offices, demand only from 10 distinct users; §6.1, §28.2, §28.9, §40) may be **raised** by the super_admin, **never lowered** below these values; the code refuses a lower value.
- **Neutrality:** no featured, promoted or paid ranking, pin prominence or visibility; ordering by the user's chosen sort only (§14.4, §38.5). No setting, flag, package or parameter may affect it.
- **Legal and data invariants:** the listing status vocabulary and the fixed workflows (§4.2, §26), append-only tables, money as `numeric(14,3)` with the country's currency, roles and scope filtering, AML/CFT duties and no tipping off (§29), the approvals that need the super_admin (§19.7), and the Aqar Intelligence wording rules (§28.2).

**When it is not practical** (a value read before the database is available, a structural choice, a one-off constant with no business meaning), keep it in code as a named constant and say why in the PR. Admin-controlled values are validated with Zod against the code's allowed range before saving; a value outside it is refused.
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
- **Validation:** Zod schemas shared between client and server (`app/kernel/shared/schemas` and each module's `schemas/`, imported through its `shared.ts`).
- **Styling:** Tailwind CSS using logical utilities (`ps-`, `pe-`, `ms-`, `me-`, `start-`, `end-`, `text-start`) plus `rtl:`/`ltr:` variants. No left/right utilities for layout.
- **State:** Zustand for client-only state (map view, filters, compare tray [P2]). URL search params are the source of truth for map position and filters.
- **i18n:** URL-prefixed locales `/ar/...` (default) and `/en/...`. Translation files `app/kernel/i18n/ar.json`, `app/kernel/i18n/en.json`. `<html lang dir>` set server-side from the locale.
- **Images:** `sharp` on upload → WebP, max 2000 px long edge + 400 px thumbnail. Storage behind an interface: `LocalDiskStorage` (VPS disk under `UPLOAD_DIR`) in development and production. Code outside the storage service must not assume files live on local disk, so another backend can be added later without touching callers.
- **Map:** `maplibre-gl` 6, built-in GeoJSON clustering, `terra-draw` (MapLibre adapter) for draw-to-search. Arabic labels: MapLibre 6 shapes Arabic and orders RTL text itself, so the (now deprecated) RTL text plugin is not loaded. Basemap labels are rewritten to the page language (`name:ar` / `name:en`, falling back to `name`). The map worker is served as a bundled asset (`setWorkerUrl`); pin images come from `setMissingStyleImageResolver`.
- **Tiles:** **OpenFreeMap** (free, no API key); dark/light style URLs from `MAP_STYLE_URL_DARK` / `MAP_STYLE_URL_LIGHT`. Show the OpenFreeMap / OpenMapTiles / © OpenStreetMap attribution. Do **not** use `tile.openstreetmap.org` (usage policy) or paid tile providers. The production tile source is confirmed before launch, with a **fallback style URL in the settings** so the map can switch without a deployment (§20.1).
- **Scheduled jobs:** run inside the app process (one VPS process), each under a PostgreSQL advisory lock and idempotent: overdue and stalled-deal reminders every 15 minutes (§26), exchange rates daily (§24), payment reconciliation daily (§34), subscription reminders, grace and expiry daily (§38), alert digests daily/weekly (§33), and the monthly jobs (indicator snapshots §28.7, nearby places §35). No external scheduler or queue in phase 1.
- **Testing:** Vitest (unit/service, each module's tests runnable alone from M-arch) and Playwright: 5–6 core journeys in CI from M-arch (§18); more flows and the performance check in milestone 14.

---

## 2. Markets & geography

### 2.1 Countries
`countries (code PK char(2), name_ar, name_en, currency char(3), currency_decimals smallint, phone_prefix, default_center geography(Point,4326), default_zoom, is_active)`

Seed: `JO` (JOD, 3 decimals, active), `SA` (SAR, 2), `KW` (KWD, 3), `AE` (AED, 2), `EG` (EGP, 2), `DE` (EUR, 2) — all but Jordan inactive in phase 1. The countries the code supports are `SITE_COUNTRIES` (`app/kernel/shared/countries.ts`); adding another one is a code change, activating a supported one is not. Kuwait, Egypt and Germany have default address settings (Germany's first level is a federal state, `state`) and **placeholder boundaries** from Natural Earth (`source = generated`, to be replaced by OSM before activation); the development seed can fill them with synthetic test listings (`SEED_MARKETS`, §17). Germany is listed in Arabic and English only: a German launch needs a German locale, German legal details (Impressum, the § 34c GewO broker permit, GDPR) and a review of the commission model against the German broker-fee rules (whoever hires the broker for a rental pays).

**Country activation (milestone 7g).** A **countries screen** (super_admin only) lists every country with its status and its readiness checklist.
- **Activate / deactivate:** each needs a **required reason**. The change is written to `status_history` (entity `country`) and `audit_log` (`country_activated` / `country_deactivated`, with the checklist as it stood).
- **Readiness checklist,** shown on the screen and **enforced by the server.** Activation is refused while an item is unmet (`409 country_not_ready`, listing the items):
  1. **Boundaries imported:** active `admin_areas` at every area-backed level of the country's address settings (§2.2).
  2. **Currency and phone rules set:** `currency`, `currency_decimals` and `phone_prefix`, and `phone_prefix` equals the country's calling code (§8).
  3. **Legal settings present:** the country's **legal settings** record is complete (below and §20: legal name ar/en, CR number, tax number, sales-tax registration, the DLS/real-estate licence number and the country's own required items), its sales-tax rate (§19.6), and the commission terms version that applies there (§19).
  4. **Commission rules:** at least one active commission rule (a zero rule counts) for **each deal nature**: sale, annual lease, investment lease, short-term, exchange and renewal (§19.2).
  5. **Supervisors:** at least one active supervisor whose scope is inside the country (§3).
  6. **Address fields:** the country's address-field settings (§2.3) are saved, including its area-backed levels.
- **Who checks what:** each module registers its own readiness checks with the kernel's activation service (the kernel owns `countries` and imports no module, §15), like the notification kinds.
- **Items from later milestones:** an item whose milestone is not built yet counts as **not met**. Until 10b that is item 4, so **no new country can be activated before milestone 10b**. Jordan stays active, and deactivation works from 7g.
- **Deactivation keeps all data.**
  - The country's listings leave **every public output**: map, search, listing pages (404), area pages, sitemaps, social posts and alerts.
  - New drafts and submissions there are refused (`409 country_inactive`).
  - Listers still see their own listings; existing enquiries, viewings, offers and deals continue in the back office.
  - Reactivating needs the checklist again.
- **Market switching** — "near me" (§5.6), the country links and the `:country` URL segment — follows `is_active` only.

**Default country (the entry points).** A URL that names a country (`/ar/kw/map`) is **always respected, never redirected**. Only the entry points without a country — `/`, `/ar`, `/en` — choose one, with a **temporary redirect (302, `Cache-Control: private, no-store`)**; first match wins:
1. the country the visitor **chose before**: the functional first-party cookie `country` (the country code only, a year, `SameSite=Lax`), written when the visitor picks a country in the header's selector or "near me" switches country;
2. the **request's country**, only when it is an active market: Cloudflare's `CF-IPCountry` header (the site is behind Cloudflare; no paid geolocation service), else the region of `Accept-Language` (`ar-KW` → Kuwait);
3. **Jordan** (`DEFAULT_COUNTRY`).
- **Crawlers** (search engines, link previews, any request without a user agent) are never geo-redirected: they always get Jordan, with canonical and hreflang as before (§6).
- **Country level only:** no IP address is read or stored, no coordinates, nothing logged and nothing in events (§41); the cookie holds only the code. It is a functional preference like `theme` and needs no consent.
- **Flag `default_country_by_region`** (§32.4): on in development and staging; in production the super_admin turns it on **once a second country is active** — until then every answer is Jordan anyway (only active countries count). Off, every entry point opens Jordan.
- **Testing without Cloudflare:** `?country=<code>` on an entry point overrides the rules in development and staging (`APP_ENV`), **never in production**.
- Code: `resolveEntryCountry` (`app/kernel/shared/countryChoice.ts`, pure and unit-tested), `entryCountry` (`app/kernel/utils/entryCountry.server.ts`) in the loaders of `/` and `/:lang`.

**Legal settings per country (milestone 7g).** The operating company's legal details are stored **in the database, per country**, not in environment variables.
- `country_legal_settings (country_code PK FK, legal_name_ar, legal_name_en, cr_number, tax_number, sales_tax_registered bool, real_estate_license_number (Jordan: the DLS real-estate office licence), extra jsonb (the country's own required items, keys listed per country in code), updated_by FK, updated_at)`, owned by the kernel with `countries`.
- **History is kept:** every change writes a row to `country_legal_settings_history` (append-only: the full record, who, when, the reason).
- **Only the super_admin** edits them, on the countries screen, with a **required reason**; audited (`country_legal_settings_changed`, before/after; these are company details, not personal data).
- **Jordan moves to this model in 7g:** a migration copies today's `COMPANY_*` env values into Jordan's record **once**; the `COMPANY_*` variables are then removed from `.env.example`, the deploy config and the docs, and the code reads only the database.
- **Checked by** the readiness checklist (item 3) for activation, and by the production launch guard for **every active country** (§20).
- **Read per country** by the footer (the country of the page; the default market elsewhere) and by invoices and statements (the invoice's country; copied onto the invoice, §19.6).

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
- **Required by property type (OR logic review 2026-12-17; built in the first code PR that touches listings: migration, intake Zod schema, form):** in Jordan a listing of **land, a house or a villa** cannot be submitted without the data of the DLS parcel screen; apartments, shops and offices stay optional. The required rule is set **per property type inside a country's scheme** (here `jo_land_parcel`: land, house, villa), extending "required per country" above; other countries' schemes (`kw_paci`, `sa_national_address`) work the same way when the super_admin sets it.
  - **Fields:** directorate (name or number, one of them), village (4 digits), basin (3), neighbourhood (3, `000` if none), parcel (5), **administrative price** (JOD per m², positive) and **DLS area** (m², positive), as shown by DLS. The parcel key is computed from the four numbers, never typed (a real DLS screen confirms the format: village 0262 + basin 004 + neighbourhood 000 + parcel 00724 = `026200400000724`). For a house or villa the administrative price is the **land** price per m² (DLS adds the building value separately).
  - A listing without them is saved as a draft and cannot be submitted, using the existing `needs_dls_numbers` state; the input page shows a picture of where each field sits on the DLS screen.
  - The lister's administrative price and DLS area are **"entered"** until the supervisor checks the parcel by hand (above), then **"verified"**. At verification the administrative price must match within 1 %, otherwise the supervisor's value is kept and the lister is told; the area and pin checks above raise their existing flags.
  - **Only verified values enter Aqar Intelligence** (the ratio study and anchor of §28.2 and `formulas-v7.md` §3, and the `price_below_admin_value` flag, §31.2); entered values are shown to the reviewer only.
  - Published land, house and villa listings made before the rule starts stay visible for **60 days** (a country setting the super_admin changes with a reason) with a notice to the lister; after that they are hidden until the fields are entered (`listings.hidden_reason = needs_completion`; the status does not change, §4.2).
- **Price review for outliers (general rule, §9):** a strongly deviating asking price, tested against the valuation, the area and, where the anchor is reliable, the verified administrative prices, is shown once to the responsible supervisor after the first approval. `price_below_admin_value` (§31.2) and the compliance review of a large gap on closed deals (§29.3) are unchanged.
- **Privacy:** the parcel key, the DLS point and the per-parcel administrative price are **staff only and never public** (same rule as identifiers; CLAUDE.md rule 2). Administrative prices may feed Aqar Intelligence only **aggregated by basin or area** (§28.2), never per parcel; the DLS area of a parcel is staff only too. Archive deals from real estate companies (§28.9) follow the same rule: addresses staff only, and anything shown outside staff needs at least 5 deals from at least 2 offices.
- **No scraping:** nothing is fetched from maps.dls.gov.jo automatically; staff enter the figures. Automated lookups need a future official data agreement with DLS **[P3]** (§28.5).

---

## 3. Users & roles

JWT auth (details in §13). Roles (`users.role`): **`super_admin`**, **`supervisor`**, **`agent`**, **`owner`**, **`compliance_officer`** (from milestone 11b, §29) and **`financier`** [P2] (the value exists from phase 1; §25). Visitors browse without an account. `super_admin` replaces the former `admin` role.

| Role | Who | Rights |
|---|---|---|
| **super_admin** | Aqarest management | Everything: all countries and areas; creates supervisors and sets their scopes; reassigns listings; suspends/reactivates agents and users; activates and deactivates countries (§2.1); country settings (address fields, contact numbers, minimum offer, cancellation fee); designs the commission and supervisor-share rules (§19.2) and the packages, and grants complimentary subscriptions (§38); adds and removes organization members (§3.1); confirms payments; approves waivers, downward final-price corrections, refunds and deal cancellations (§19); approves financiers [P2] |
| **supervisor** | Aqarest employees, **created only by the super_admin** | Works **only within their geographic scope**: reviews agent registrations, adds and removes members of organizations whose office area is in scope (§3.1), moderates and is assigned listings, handles enquiries, viewings, offers and deals, records payments with proof; sees the lister's real phone for listings in scope (audited, §8). Has a **work mobile number** (an Aqarest number) on their profile — the public contact for their listings |
| **agent** | Real-estate companies (licensed offices) and, from milestone 10b, **brokers** (unlicensed, verified by staff) — the lister type comes from the organization's kind (§19.1) | Registration needs approval (below); unlimited listings; **every agent belongs to an organization** (§3.1): a company or office (name ar/en, logo, licence, verified badge), or a broker's organization of one; every member has the same rights; dashboard (§11); declares their commission on each listing and pays Aqarest's share of it on deals (§19.2) |
| **owner** | Property owners, and **property developers** listing their own projects (treated as direct owners, §19.1) | Self-registers; no limit on active listings (anti-spam: `SUBMISSIONS_PER_DAY` per rolling 24 h, default 10, §7); favorites; enquiries, viewings and offers as a buyer (§21–22); listing statistics (§11); pays the commission on deals for listings they submitted directly (§19) |
| **financier** [P2] | Staff of a licensed bank or financial broker | Sees only financing requests addressed to their organisation (§25) |
| **compliance_officer** | The money-laundering reporting officer (MLRO), **appointed by the super_admin** (milestone 11b) | AML/CFT only: customer due diligence records, risk flags and confidential compliance cases, reports to AMLU (§29). Does not moderate listings or run deals |

Visitors (not logged in) can browse the map, view listings, call the listing's supervisor number, see the public offer summary and use the financing calculator. Enquiries, viewing requests and offers need an account.

**Supervisor scope.** `supervisor_scopes (supervisor_id FK users, admin_area_id FK, PRIMARY KEY (supervisor_id, admin_area_id))` — one or more areas, possibly in several countries; an area includes everything inside it (descendants). A supervisor sees only data inside their scope: listings, agent registrations, enquiries, viewings, offers, deals and payments. `supervisor_profiles (user_id PK FK, work_phone_e164, work_phone_whatsapp bool, title_ar, title_en, is_active)` — the work mobile is Aqarest's number, public on listings (§8). Supervisors are never self-registered.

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
  - **Approval:** the reviewer confirms they **checked the licence with DLS** (manually; no API), recorded as `companies.license_verified_by` / `license_verified_at`. Approval sets `role = agent` (signs the user out once, §13) and **creates** the `company` (verified) or **links** an existing one with the same licence number (one licence = one office). It publishes the logo. **From milestone 7h** (§3.1): approval creates the **organization** with the applicant as its first **member**, or the reviewer links the applicant to the existing organization with that licence number as part of the approval. Both go through the staff add-member action (one membership, seats, audit); there are no invitations.
  - **While pending:**
    - Someone who **registered as an agent cannot submit listings** until approved (drafts are saved).
    - An **existing owner who applies keeps listing as an owner**. Their earlier listings stay owner listings after approval (owner card, owner pays the commission), and listings submitted after approval are agent listings.
- **Office licence** (milestone 7c): the DLS licence belongs to the **office** (the `companies` row, the **organization** from 7h, §3.1); all its members inherit its status.
  - **Reminders:** an in-app reminder to each member every **2 days from 7 days before expiry**, until a renewed licence is approved or the grace period ends (§26).
  - **Grace period:** `countries.license_grace_days`, **default 15** (setting per country; no edit screen before 7d).
    - **During grace** the agent can still submit listings. The supervisor sees "licence expired – in grace period until <date>" on the agent's listings (queue flag and review screen). Approving them needs a "**renewal checked**" confirmation (audited).
    - **After the grace period** the agent **can't submit or resubmit** listings until a renewed licence is approved. Drafts are saved; existing listings stay and are flagged for the supervisor.
  - **Renewal:** any member of the organization submits the renewed licence: number, a **later** expiry date and a copy. It goes through the same queue, routing and decisions. Approval updates the office's licence and verification, which ends the reminders and the block.
- **Lister types** (§19.1, milestone 10b): **direct owner** (incl. developers), **real-estate company** (as above) and **broker** — an unlicensed person listing others' properties (an organization of one, §3.1), who registers **without licence documents**; staff verify identity and reputation by hand and record who, when and what (`identity_checked_by/at`, `identity_check_notes`). Brokers are enabled per country by the `brokers` feature flag at country level (§32; it replaces the planned `countries.brokers_enabled` column, which was never built). Brokers and companies declare, at registration and on each listing, that they **have the owner's consent** and that **their declared commission is their actual one**.
- **Suspend / reactivate** (any user) — super_admin only, with a reason (screen in milestone 7g).
- **Status history** for every registration and account status change: actor, time, reason (§26).
- `agent_applications (id, kind ENUM[registration, renewal], user_id FK, company_id FK nullable (renewal: the office; registration: set on approval), applicant_type ENUM[company, individual], company_name_ar, company_name_en, license_number, license_expires_on, commercial_registration_number, contact_phone_encrypted, contact_phone_hash, office_admin_area_id FK, status ENUM[submitted, under_review, info_requested, approved, rejected], status_reason, requested_fields text[], requested_snapshot jsonb (hashes), assigned_supervisor_id FK nullable, assigned_at, review_started_at, submitted_at, answered_at, decided_by FK, decided_at, created_at, updated_at)` and `agent_application_documents (id, application_id FK, kind ENUM[license, commercial_registration, other, logo], storage_key, content_type ENUM[image/webp, application/pdf], byte_size, sha256, uploaded_by, uploaded_at, removed_at, removed_by)`. `companies` gains `kind`, `commercial_registration_number`, `license_expires_on`, `license_verified_by`, `license_verified_at`, `license_reminded_on` and `office_admin_area_id` (licence number unique, case-insensitive).

### 3.1 Organizations with multiple users (milestone 7h, extends 7c)

**Every agent belongs to an organization:** a real-estate **company** or **office** (licensed, 7c), or a **broker** (unlicensed, §19.1, from milestone 10b), which is an organization of one.

**Flat membership (decided 2026-12-13):** members have **no roles**. There is no owner, no org admin, no assistant, no ownership transfer and no invitation. **Every active member has the same rights**, and only Aqarest staff add or remove members.

**Tables.**
- 7c's `companies` **becomes** `organizations`, keeping its rows, ids and licence columns. `kind` becomes `ENUM[company, office, broker]`: today's `company` stays `company`, `individual` (an agent's own office) becomes `office`, and `broker` comes with 10b.
- `organization_members (id, organization_id FK, user_id FK, joined_at, added_by FK users, removed_at nullable, removed_by FK users nullable, removal_reason)`.
  - No role column.
  - A user has **at most one active membership** (a partial unique index).
- `users.company_id` is replaced by the membership; `agent_applications.company_id` becomes `organization_id`.

**What every member can do, equally:**
- create, submit and manage the **organization's** listings (whoever created them);
- see the organization's commission terms and amounts (§19.2, §19.4, §34);
- submit its licence renewals (§3);
- manage its subscription and seats (§38).

**Adding a member (staff only, never self-service):**
- **Who:** the super_admin, or a supervisor whose scope contains the organization's **office area** (an organization without one: the super_admin only). Out of scope is a 404.
- **Where:** the back-office **Organization members** screen, or **inline while approving an agent registration** whose licence number already belongs to an organization: the reviewer (the assigned supervisor or the super_admin) links the applicant to it as part of the approval. A new organization created at approval gets the applicant as its first member the same way. Both entry points use **one service function** (`addMember`).
- **Who can be added:** an existing, active `owner` or `agent` account with no active membership. Staff accounts can't be members. A member of another organization is removed there first (no "move").
- **Effect:** the user becomes `role = agent` (signed out once, §13). Their earlier private listings stay owner listings (as for an existing owner who applies, §3).
- **Seats:** limited by the `org_seats` entitlement (§38), checked at this action (`409 subscription_limit_reached`); from 9c; **before 9c there is no limit**. A `broker` organization has one member (`broker_single_member`).
- **Audit:** `org_member_added` in `audit_log` (entity `organization`) and the membership's `status_history` (entity `organization_member`, `active`); the user gets an in-app notification.

**Removing a member (staff only):**
- the same staff and scope, with a **required reason**;
- their listings **stay with the organization**: the remover picks the **active member** they move to (the listing's `owner_id` changes, `organization_id` doesn't). Required while other members remain;
- **the last member:** an organization may end up with **no members**. It keeps its listings and licence, dormant; the listings keep their last holder until staff add a member, who **takes them over** (audited). No owner logic is needed;
- the removed user's role goes back to `owner` (signed out once) and they **lose access at once**; they keep their own private listings;
- audited: `org_member_removed` (with the reason and the new holder), `org_listings_reassigned` (the listings moved), and `status_history` (`active` → `removed`, with the reason); the user is told only that they were removed.

**Migration of today's data:**
- each `companies` row becomes an `organizations` row (same ids);
- its agents become its **members**, with no distinction (`joined_at`: their registration approval, else the account's creation; `added_by`: the reviewer who approved it, else null). A company with no agent has no members;
- existing agent listings get their agent's organization; owner listings stay null.

**Listings:**
- `organization_id FK nullable` (null for private owners) next to `owner_id`, the member who created or now holds the listing. **They belong to the listing, not the property:** 7h put them on `properties` (one listing per property today); OR-0a copies them to `listings`, OR-0b switches the readers module by module, and OR-0c drops them from `properties` (§40.1a). The members screen and every rule in this section behave the same throughout;
- the **organization is the lister** for the terms, consent (§19.4), commission (§19.2), invoices (§34), licence checks (§3) and subscriptions (§38);
- a member's draft belongs to the organization from the start; a draft an agent submits gets their organization;
- the **submitting user** is recorded for audit (`listing_consents.user_id`, `status_history.actor`);
- notifications about a listing (approved, returned, price proposal…) go to its holder (`owner_id`), not to every member.

**The licence** stays at organization level (7c); all members inherit its status, and **every active member** gets the reminders.

**Privacy:**
- **members** see their organization's listings and deals;
- the account's Organization tab shows members' **names and joining dates only** (never a phone or an email);
- **supervisors** see the organization and the submitting member on a listing in scope;
- the public listing card shows the organization (name, logo, verified badge), never members' phones (§10);
- removed members lose access at once.

**Screens:**
- **Organization** tab in the account (§11), read-only to every member: members (names, joining dates), the licence, and from 9c the subscription and seats. Nobody adds or removes members here.
- **Organization members** in the back office (§9): find an organization (supervisors: those whose office area is in their scope; the super_admin: all), see its members, former members and licence, add a member, remove one with a reason and the listings' new holder.

---

## 4. Listings

**Property or listing (OR-0, §40.1a).** Today one `properties` row holds both the asset and the offer. From OR-0a the fields below split: **the asset** (type, zoning and apartment style, features, attributes v2 except the rent terms, tenure and service charge, location, building) lives on `properties`; **the offer** (text, listing type and purpose, price, contact, assignment, commission, consent, organization and holder, rent terms, availability, visit and media, risk flags, status and system fields) lives on `listings`. §40.1a lists every column. The status vocabulary (§4.2) is the **listing's**; a property has no status.

### 4.1 Fields
**Basic:** `title_ar`, `title_en`, `description_ar`, `description_en` (**one language required, the other optional**: a title in Arabic or English is required today; from milestone 8 the lister picks the listing's primary language, its title is required and the other language is optional; the missing one falls back to the other on display). From milestone 8, `title_ar_machine_translated`, `title_en_machine_translated`, `description_ar_machine_translated`, `description_en_machine_translated` (bool, default false): set when the listing assistant (§37.3) translated the field, shown publicly as "مترجم آلياً / machine translated" until the lister edits that field, which clears the flag. `property_type` (the taxonomy below; replaces `category`), `listing_type ENUM[sale, rent, exchange]`, `rent_period ENUM[daily, weekly, monthly, yearly]` (rent only; `daily`/`weekly` are short-term rentals, see below), `price numeric(14,3)` (null allowed only for `exchange`), `currency` (copied from country, not user input).

**Property taxonomy** (built before milestone 7d; config in `app/modules/listings/propertyTypes.ts`, one source for the database value lists, the wizard, filters, search and cards). Two levels, group → type; the group is derived from the type, not stored:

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
- **Migration of existing rows:** house, apartment and villa keep their type; land gets zoning `other`; commercial becomes `shop`. Both are flagged (a `type_review` risk flag since 7e-risk, §31; before that `needs_type_review`) for the reviewer, who corrects or confirms them on the review screen ("property type" card; assignee or super_admin; audited `listing_type_corrected`).

**Features:** `area_sqm`, `bedrooms`, `bathrooms`, `floors`, `floor_number`, `age_years`, `parking`, `garden`, `pool`, `elevator`, `furnished ENUM[yes, no, partial]`, `amenities text[]` (from a fixed tag list in i18n), and from milestone 12b the optional `finishing ENUM[super_deluxe, deluxe, standard, unfinished]` (exactly the values of the reference deals, §28.9, so the two data sets match) and `view` (a fixed list in i18n); both feed the value-range factors (§28.2). Which of them a listing has depends on its type (above).

**Listing attributes v2 (milestone 12b, from the 2026-12-15 enhancement proposal; feed OR §40.3 and the behaviour signals §41):** which type has which field lives in `app/modules/listings/propertyTypes.ts`, like the others.
- **Required for residential types** (decision D5): `finishing` (above) and **`condition ENUM[new, renovated, good, needs_work]`** (also on commercial units, optional there). Together with the v7.1 missing-value rule (§40.2) this removes the gain from leaving a weak attribute out. Existing listings keep NULL until their next edit, when the wizard asks for them; a NULL scores as `missing`.
- **Optional:** `view` (stays optional, decision D5 as adopted), `balcony ENUM[none, balcony, terrace]` (residential), `kitchen ENUM[none, open, closed, equipped]`, `cooling_heating text[]` from a fixed list (`ac`, `central_heating`, `floor_heating`, `none`), `natural_light ENUM[low, medium, high]`, `style ENUM[modern, classic, other]`.
- **Rent terms (rent listings only, optional):** `deposit numeric(14,3)`, `payment_frequency ENUM[monthly, quarterly, semi_annual, annual]`, `cheque_count int`, `min_lease_months int`, `utilities_included text[]` (fixed list: water, electricity, internet, heating, service charge), `pets_allowed bool`. Amounts are in the country's currency (CLAUDE.md rule 5) and are descriptions of costs, never part of the price, the indicators or the commission (like `service_charge`).
- **Not added:** tenant restrictions (for example by family status or nationality). They need legal review first (§29.6) and are never a search filter.
- All are public listing fields, text-free, edited in the wizard's details step and by staff (§9, audited).

**Property attributes from the OR logic review (2026-12-17; feed MatchScore and the valuation register, `formulas-v7.md` §1 and §3):** nine new fields, asset fields on `properties` (§40.1a). The migration and the intake Zod schema are built in the first code PR that touches listings, not in the documentation PR.
- **Typed by the lister** (or filled from the survey polygon):
  - `facade_direction ENUM[N, NE, E, SE, S, SW, W, NW]`: houses and apartments, **required for residential buildings**; for an apartment, the main living-room facade. Land and commercial units without a facade do not have it. Scored in the specs term (north and east best).
  - `land_frontage_m` (3 to 500) and `land_depth_m` (3 to 1000): land, **required**; filled automatically when the survey parcel polygon exists.
  - `land_shape ENUM[right_angles, parallelogram, other]`: land, **required**; filled automatically when the survey polygon exists.
  - `corner_plot bool`: land and houses, optional.
- **Derived from the map, never typed** (written by the nightly job, read-only for listers and the API): `market_index` (retail and market points of interest within 300 m, per H3 cell), `in_market` (`market_index` above the country threshold, or commercial zoning from the survey data, per H3 cell), `dist_main_road_m` (distance to the nearest primary or trunk road, per property), `services_index` (mean country percentile of schools, pharmacies, supermarkets and clinics within 800 m, per H3 cell).
- **Already here and only checked:** floor level, elevator, bedrooms, bathrooms, parking spaces, furnished (rent), finishing grade, building age; the first code PR lists any missing from the listing schema and adds it.
- **Schema rules:** the typed fields are columns with CHECK constraints on the allowed values and ranges, and the Zod intake schema rejects values outside them. A listing without a required field is saved as a draft and not published (the same rule as finishing and condition). Existing listings keep the new fields empty, score them with the missing-value rule `min(0.5, m)` (§40.2), and the lister is asked once to complete them.
- **Jordan, land / house / villa:** the DLS parcel data (numbers, administrative price, DLS area) are required before submitting (§2.4).

**Tenure, service charge and availability (market review; tenure and service charge come with 7g, `available_from` with 12e):** all optional, never required, and each type has them only where `app/modules/listings/propertyTypes.ts` says so (like the other detail fields).
- `tenure ENUM[freehold, leasehold, usufruct, other]` and, for `leasehold` / `usufruct`, `lease_years_remaining int nullable` (the wording and which values a country offers are per-country settings with the address fields, §2.3; a country that does not use a value hides it).
- `service_charge numeric(14,3) nullable` with `service_charge_period ENUM[monthly, yearly]` (building maintenance, common areas, parking). **The currency is the listing's country currency** (CLAUDE.md rule 5), never an input; shown with the country's decimal count. It is a **description of a cost, not a price**: it never enters the asking price, the price per m², the indicators (§28) or the commission (§19).
- `available_from date nullable` (milestone 12e, "coming soon", below).
- All three are **public** listing fields (§10), edited by the lister in the wizard's details step, editable by staff like the other fields (§9, audited), and are **text-free** (no contact-masking question arises). They are **not search filters** in phase 1.

**Location:** `point geography(Point,4326)` (true pin), `display_point geography(Point,4326)`, `location_precision` (no longer a user setting: always `approximate`, enforced by a CHECK; the column stays for compatibility), `admin_area_id FK`, `address jsonb` (typed address fields per §2.3; replaces `street_ar/en`), `country_code FK`. Unit identifiers live in `property_identifiers` (§2.4).

**Contact:** `owner_phone_encrypted` (AES-256-GCM, pre-filled from the user's profile phone, editable per listing). The public contact is the **assigned supervisor's work mobile**; `contact_numbers` rows (including `scope = 'property'`, `listing` from OR-0c) are the fallback (§8).

**Assignment:** `assigned_supervisor_id FK users nullable` (set on submission, §4.2; null = the super_admin's queue), `assigned_at`.

**Offers:** the owner-chosen `offers_visibility` setting is **removed** (offer visibility is fixed, §21; the column is dropped when offers are built).

**Commission (§19):** `commission_payer_type ENUM[agent, owner]` (set at submission from the submitter's role), `commission_terms_version`, `commission_terms_accepted_at` (the lister accepts the listing terms at submission — commission, and consent to share property data with licensed financiers when a buyer applies for financing, §25), and `commission_rate numeric(6,4)` — the agreed rate shown to the lister before submission and stored with the accepted terms version (set exactly when the terms are; it changes only through a new recorded agreement, §19).

**Purpose and consent (milestone 10b, §19.4):** `listing_purpose ENUM[sale, annual_lease, investment_lease, short_term_rent, exchange]` (sets `listing_type`; short-term = daily, weekly or monthly under a year), for companies and brokers `declared_commission_kind ENUM[percent, amount]` + `declared_commission_value`, the consent record in `listing_consents` (terms version, the commission rule and its version, the expected amount shown, time, user), and `hidden_reason` (e.g. `subscription_expired`, §19.3). From terms v3 (§19) these replace the single `commission_rate`, which v1 listings keep.

**Building (§4.3):** `location_group_id uuid FK nullable` → `location_groups` (units only; a published unit always has one).

**Organization (milestone 7h, §3.1):** `organization_id FK nullable` (null for private owners): the lister for terms, consent, commission, invoices, licence checks and subscriptions. `owner_id` is the member who created or now holds the listing. Both are listing columns: on `properties` until OR-0c, then only on `listings` (§40.1a).

**Prices:** the asking price is `price`; the accepted offer amount and the final price live on the deal (§23) and are never written back over the asking price. Every asking-price event (publish, price change, close) is also written to `listing_indicator_snapshots` (§28.7).

**Visit and media (milestone 9, §22):** `visited_at` and `visit_id` (the "زارها مندوب Aqarest" badge, §22.4; cleared when it expires), `tour_video_url` (an unlisted YouTube link added by the supervisor with the lister's consent, §22.2).

**Risk flags (milestone 7e-risk):** staff-only checks on a listing live in `listing_risk_flags` (§31); `needs_location_review` and `needs_type_review` move there (§31.2).

**System:** `status`, `status_reason` (rejection or return reason; replaces `rejection_reason`), `view_count`, `slug`, `published_at`, `created_at`, `updated_at`, `close_reason ENUM[via_aqar, elsewhere, unavailable] nullable` and `closed_at` (why and when a published/reserved listing was taken off the market, §4.2).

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
  - **Sold/rented through Aqarest** (`via_aqar`) → opens a **deal** for the supervisor to complete (§23): the listing is `reserved` while the deal is open; the supervisor records the final price and evidence; the listing becomes `sold`/`rented` when the deal completes. Exchange listings carry no commission at launch, so they are archived with the reason only.
  - **Sold/rented elsewhere** (`elsewhere`) / **No longer available** (`unavailable`) → `archived`, no deal.
  - Archived listings that had enquiries are listed for the supervisor's follow-up (§19).
- Overdue reviews (pending > 48 h) trigger reminders (§26).
- **Review decisions** (milestone 7b): only the assigned supervisor or the super_admin decides; another supervisor whose scope contains the listing can open it read-only. Staff never decide on their own listing (the super_admin included). Each decision updates the listing, writes `status_history` and `audit_log` and notifies the lister (in-app; email from milestone 15) in one transaction. Reject and return need a reason (shown to the lister); return also names the fields to change (type, title, description, price, features, amenities, pin, address, identifiers, photos, phone), and the reviewer may add a note for the next reviewer (staff only). Approving a listing flagged for location review needs an explicit "location checked"; approving one with contact details in its text needs an explicit "publish anyway" (they stay masked publicly, §8.1) — otherwise the reviewer returns it. From milestone 7e-risk, approving a listing with an open **danger** risk flag needs an explicit confirmation with a note (§31.3).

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

- **Every public listing shows an approximate area, for all property types**; there is no owner choice. `display_point` = `point` offset by a random bearing/distance of **50–100 m**, **computed once when the pin is saved and stored**. Never recompute per request (averaging repeated random offsets would reveal the true point). The detail page shows a **150 m** circle, never a pin.
- **Buildings (`location_groups`, owned by the listings module).** Units in the same building share one public point, so the map shows **one building** for them ("apartments in one building", §5.2).
  - **Which listings form buildings:** only unit types (`PROPERTY_TYPE_CONFIG[type].unit`: apartment, hotel apartment, shop, office, clinic, showroom). Other types are never grouped.
  - **Same building:** the **same parcel key** in the country's parcel scheme, ignoring the apartment/unit number (§2.4, Jordan `jo_land_parcel`). Otherwise, the nearest existing building in the **same country** whose anchor is within **15 m**. Different countries never merge.
  - **Data:** `location_groups (id uuid, country_code, anchor_point geography (the first unit's true point: internal, never public), display_point geography, created_at)`, with GIST indexes, and `properties.location_group_id`. `properties.display_point` always equals its building's.
  - **Assignment** happens whenever a unit's true point, type or parcel identifier is saved (wizard steps, resubmission, staff edits), in the caller's transaction:
    - join the building and copy its public point; or
    - found a new one, whose public point is computed once (50–100 m, crypto randomness) and **never recomputed**.
  - **Moves and retypes:** a unit that moves to another building changes group. A unit retyped to a non-unit type leaves with a fresh public point of its own. **Groups are never deleted.**
  - **The leak this removes:** with a random offset per unit, averaging the public points of a building's units approached the true point, the same risk as per-request offsets.
  - **Config:** the 15 m threshold, the 50–100 m range and the parcel scheme per country are one constant, `LOCATION_PRIVACY` in `server/modules/listings/services/buildingService.ts`.
  - **Existing rows:** migration `20261210000100_location_groups` built the buildings and recomputed every public point once. There was no production data, so this was acceptable.
- `point` is **never** returned by any public endpoint or loader. Public code reads only `display_point`.
- **Who sees the exact pin:** the listing's owner/agent (in the editing flow of their own listing), the supervisor of the listing's area (in scope), and the super_admin — always `Cache-Control: private, no-store`. Financiers see it for listings in requests addressed to them [P2, §25]. The pin is the **property's** (`properties.point`, §40.1a). A property has one active lister at a time, and staff never join properties of different listers, so a lister only ever sees the exact pin of a property they entered themselves: a listing linked at creation to a property someone else listed before shows nothing of the earlier lister's, and the new lister enters the pin (the one exception: after a staff-approved listing transfer the new lister sees the property's pin and data, and the identifying data stays fixed); a matching published property of another lister is shown only as the public sees it (§40.1a).
- **Sharing with a client:** the supervisor shares the exact location (pin and map link) and the `exact_only` address fields with a client **when a viewing is confirmed** (§22). The share is recorded on the appointment (who, when) and in the audit trail; the client sees it on their own viewing page only.
- **Address details can reveal the location as precisely as `point`.** Only `public` address fields are shown publicly; `exact_only` fields are shared as above; `admin_only` fields and property identifiers (§2.4) are never public. Public serializers use the allow-list of fields this rule permits.

### 4.4 Images
Up to 20 per listing; **at least 1 photo is required to submit, except for land** (optional, with a warning when there are none); first = cover; drag-and-drop reorder; jpg/png/webp, max 10 MB each; client-side resize before upload; server converts to WebP + thumbnail.
`property_images (id, listing_id FK, url, thumbnail_url, width, height, order_index, uploaded_at)` — cover = `order_index = 0`. Photos are the **lister's** media, reviewed and checked for contact details per listing, so they reference the listing (`property_id` until OR-0c, §40.1a); a sale and a rent of the same property each have their own photos, and after an approved listing transfer the new lister sees the moved listing's photos and may keep or replace them (§40.1a).
**Floor plans (UI-3):** a lister may add up to **3 floor-plan images** per listing (same formats, size limit and pipeline as photos). They are stored in the same table with `kind ENUM[photo, floor_plan] DEFAULT 'photo'`, are **not counted in the 20-photo limit**, never become the cover and are **not** part of "at least 1 photo to submit". Staff review them with the photos; a plan that shows contact details is handled like any listing content (§8.1). Public output never includes a floor plan's original file name or metadata (images are re-encoded to WebP).
**Room tags (milestone 12b, §41.2):** `property_images.room_tag ENUM[living, kitchen, bedroom, bathroom, balcony, exterior, view, building, other] nullable`: one optional tap per photo in the wizard (staff may correct it, audited). It lets the listing page group photos and tells the behaviour signals which rooms a visitor looked at (§41.3). No image AI; never required.

---

## 5. Map search (core feature)

### 5.1 Layout
- **Desktop (≥1024px):** split view — map ~60% / results list ~40% (list on the start side: right in Arabic, left in English). Filter bar above both.
- **Mobile:** full-screen map; results in a **bottom sheet** with three snap points (peek showing count, half, full). Bottom nav: Map, Saved, Add, Profile.
- Hovering a result card highlights its pin; clicking a pin scrolls/highlights the card (desktop) or opens a mini card (mobile).

### 5.2 Behaviour
- **Search as I move the map** (toggle, default on): on `moveend`, debounce 300 ms, query by current bbox; when off, a "Search this area" button appears. Points are fetched for the view padded by 25 % on each side and cached in the browser: while the view stays inside that area with the same filters (zooming in, small pans), nothing is refetched; a truncated response is never reused. A 429 shows a gentle message and retries after `Retry-After`. **Pins drawn = what the list counts:** only the pins inside the last executed search's box are drawn (the padded cache is for fetching only), with search-as-I-move on or off; the box is rounded to 5 decimals like the request. **Nothing floats over the map but its own controls:** the governorate / city dropdowns, "ارسم منطقة" / "Draw an area" (with cancel and the hint while drawing, clear and re-center with a drawn area) and the "search as I move" switch sit in a toolbar strip above the map canvas, inside the map card (its own row with a bottom hairline; dropdowns and draw at the inline start, the switch at the inline end, always visible; up to 680 px it wraps, draw is an icon button and the switch reads "بحث تلقائي" / "Auto search"), and the address path is in the results head. The **"ابحث في هذه المنطقة" / "Search this area"** button sits at the map's top centre, just under the strip's bottom edge, never over the lower part of the map, and shows only while "search as I move" is off and the user has moved the view since the last search (not after the search's own fit to its results), until the user searches.
- **Buildings (§4.3).** A building with **2+ matching units** is **one building pin**:
  - **Label:** a building glyph with the count and the "from" price (`min_price`, §5.4), e.g. "3 شقق · من 85K" / "3 apartments · from 85K". The noun is "شقق / apartments" when all are apartments or hotel apartments, the unit type's own noun when there is one other type ("2 مكاتب" / "2 offices"), and "وحدات / units" when mixed. Arabic plurals come from i18n by `Intl.PluralRules("ar")`.
  - **Style:** the listing type's style when all matching units share it, else **neutral**: a square-cornered box (radius 2, against rent's 8) with a card fill and a `foreground` outline (ink in light, light in dark, so it shows on the dark card), its own shape so a mixed building never reads as rent. Shape, glyph and label carry the meaning, not colour, and the touch target is ≥ 44 px.
  - **Preview:** clicking the pin opens the building preview (the bottom sheet's place on mobile): "عمارة في <area> · 3 شقق معروضة" / "Building in <area> · 3 apartments listed". It has one row per unit (floor, "الأرضي" for 0; bedrooms; m²; price in ink, tabular; a type tag with icon + label), each linking to its listing.
  - **Clusters** sum units (`clusterProperties: { units: ["+", ["get", "units"]] }`, a single listing counts 1) and show that count.
  - **Results list (building card rule):** the building is **one building card** with **exactly the size of every other result card**: the same horizontal card as §14.3 (`propertyCardClasses`: 170 px high, 150 px photo of the cheapest matching unit, same padding and rows), one column. Size is a form of prominence, so it never differs (§14.4). It is told apart **by shape only**: a second outline layer behind the card, offset a few pixels toward the inline end (logical, so it mirrors in `/ar` and `/en`), and one footer badge with **only the unit count** ("3 شقق"; the pin's label keeps "· من 85K"). The lowest price stays in the card body ("من 85K", ink, 21 / 700), then "3 شقق في عمارة واحدة", the area and the "show the units" toggle. Theme tokens only.
  - **Collapsed by default**, after a list reload and when the filters or sort change. A click or tap on its toggle opens the unit rows **below the card, in place**; a second click closes them. It never opens by itself; the only other way is a click on that building's pin, which scrolls the list to the card and opens it (a user action). Opening is client state (`expandedGroupId` in the map UI store), reset whenever a new list arrives.
  - **Ranking:** a building is placed **exactly like a single listing, by its best unit under the chosen sort** (under "newest": its most recently published matching unit). The number of units gives no bonus; `search.db.test.ts` guards it next to `neutrality.test.ts`.
  - **Counts and paging:** the count header still counts units; pages hold cards.
  - A building with a single matching unit shows as a normal listing pin and card.
  - UI-2 restyles these (§14.10).
- **Draw to search:** polygon tool (terra-draw). Active polygon replaces bbox filtering; "Clear area" button restores it, and a "Re-center" button re-fits the map to the drawn polygon's bounds without clearing it (useful after panning or zooming away). Both buttons show only while a polygon is active.
- **URL holds state:** `/ar/jo/map?lat=31.95&lng=35.91&z=12&type=sale&cat=apartment&minPrice=50000&maxPrice=150000&beds=2,3&poly=<encoded>`. Any view is shareable and restorable on refresh.
- **Country switcher** in the header lists the **active countries only** (`countries.is_active`). Choosing one opens `/:lang/<country>/map` at that country's **default view from its settings** (`countries.default_center`, `default_zoom`; never a constant in code): the map, the list, the count, the pins, the area outlines and levels and the search's caches all start over for the new country (the map page is one page per country), so there is never a "zoom in" or "nothing here" message from the old country's view. It **keeps the filters that do not depend on the country** (listing type, property group and types, rooms, size, amenities, age, sort, text) and **resets those that do**: the budget (`minPrice`/`maxPrice`, another currency, and the budget brackets are the new currency's), the price per m², the area, the drawn area, "near me" and the map position. The choice is remembered for the entry points (§2.1 "Default country"). "Near me" across countries is in §5.6.
- **Jump to location = area filter, and the search-box jump:** choosing a governorate/city in the jump dropdowns or the "only in" area select of the filters sets the **area filter** (`area=<admin_area id>` in the URL) **and** fits the map to the area's bounds. While an area is set, the list, the count and the pins include only listings whose `admin_area` is that area or a descendant — listings outside it are hidden even inside the viewport; with "search as I move" on, results = area ∩ viewport. The area shows as a removable chip next to the search bar ("الزرقاء ×"); removing it clears `area=` and returns to viewport results. The URL is the single source of truth for the filter: the filters' area select and the chip reflect `area=`. **The dropdowns show the same place as the breadcrumb:** with `area=` set, its governorate and city; otherwise the governorate and city of the **view's address path** (the path at the map centre up to the deepest area the view shows: the view lies inside the area's bounds, or is centred in it and at most 1.5 times its size in one dimension, as when the map is fitted to it; the place the list heading names), and "كل المحافظات" / "All governorates" for a country-wide view. The list heading, the breadcrumb and the dropdowns are computed from that one path, which follows the debounced view, so they change together and never disagree, on every move (a pan or zoom, a keyword search, a drawn area, "near me"), in both languages and at every width. Showing the view's place applies no filter and fetches nothing; only a choice in a dropdown sets `area=`. "All governorates" clears the filter (with no filter set, it zooms out to the country), "All cities" keeps only the governorate. The selected area's outline stays highlighted (primary, 2 px, 8 % fill). A link with `area=` and no map position opens fitted to the area. Clicking an area outline on the map stays zoom-only (no filter), so drill-down browsing still works. No external geocoding API in phase 1.
  - **The search-box jump (§5.6) is not a filter choice.** An area chosen from the search box sets `area=` **and `aj=1`**, fits the map to it, clears the box, and shows the chip as «في عمّان ×» / "In Amman ×" next to the breadcrumb. While the map stays in the area it limits the results like the filter. **It is dropped when the view leaves it:** the view's centre is outside the area's bounds, or it is zoomed out more than two levels below the zoom that fits the area, or below the zoom it landed at when that is lower (a short map fits the area lower; a small pan or zoom inside keeps it). Then `area=` and `aj` are removed and the list, count and pins follow the map (a keyword in the box stays and then searches the view). It is armed only once the map has landed in the area (the first view centred inside it), so the flight to it never drops it. With **"search as I move" off** the area stays when the map moves, with the "Search this area" prompt, and gives way to the view when the user clicks it. Removing the chip, or choosing an area in the dropdowns or the filters ("only in"), makes it a normal filter choice again (no `aj`).
- **Drill-down:** area outlines and labels appear by level as the user zooms in (each level's `map_min_zoom`, §2.3) — cities first, then neighbourhoods. The full address path of the area in view (country › governorate › city › area) is shown and updates while drilling down: it is the path of the deepest area containing the map centre among the levels visible at the current zoom; each part zooms back out to that area. Clicking an area zooms to it. **Breadcrumb loading:** the newest map move wins (older requests are aborted, and a late reply is ignored); a 429 from `/areas/at` retries after `Retry-After`; during that wait and on any other error only the country is shown, never a stale area.
- **Basemap & credit:** OpenFreeMap `positron` (light, default theme) and `dark` — both muted so the pins stand out, with water and green areas softly tinted (§14); switching theme swaps the basemap. "© OpenStreetMap contributors" (linked to the OSM copyright page) is always visible next to OpenFreeMap's own credit, never collapsed.
- **Pins:** price label in short form (`85K`, `1.2M`, `450/mo`) on a callout with a pointer tail, in the listing-type colours and shapes of §14.3 (`type-sale`, `type-rent`, `type-exchange`; labels in the matching `on-*` token) with a 2px outline (`ink` on amber) and a soft shadow; every listing gets the same pin, and only the hovered/selected pin grows slightly and is drawn on top.
- **Clustering:** MapLibre GeoJSON source with `cluster: true`; cluster bubbles in the primary colour with a white count and halo, sized by count, darker on hover; click zooms in.
- **Map first load:** the pins are requested as soon as the map exists (its view and size are known), in parallel with the basemap, and drawn once the style is in, without waiting for the basemap tiles. A loading overlay covers the map until the first pins answer is drawn (not only fetched), then goes. From md the map and list height subtract the staging demo strip (docs/deploy/staging.md), so the map ends on the first screen there too.
- Result count always visible ("124 عقار في هذه المنطقة"). **Stable count:** the same URL never shows one count and then another. The URL holds the view's centre and zoom, not its bounds, so the area a link shows depends on the map's size; the browser remembers its map size in a functional cookie (`map_size=<width>x<height>`, two numbers, nothing personal) and the server-rendered first paint counts the view at that size. Until the browser has told it (a first visit), the server guesses a desktop size and the count shows a placeholder until the browser's own count arrives.

### 5.3 Filters
Listing type, **property group** (chips) and **property types** within the group (multi-select), price range (**for rent, compared per month**: with the listing type "rent" the budget and the price range compare each rent's monthly equivalent — daily × 30, weekly × 52/12, yearly ÷ 12 — and the filter says "per month"; cards keep showing each listing's own period), area range, bedrooms (multi), bathrooms (min), amenities (pool, parking, garden, elevator, furnished), max property age, governorate/city. Added later, each in the shared search schema and behind its feature flag (§32): **"visited"** (listings with a current visit badge, milestone 9, §22.4), **nearby places** (a school, mosque, hospital or supermarket within a chosen distance, milestone 12c, §35; hidden or with a warning where coverage is weak) and the **removable chips** that natural-language search extracts (milestone 4c, §36). Sort (list only): newest, price ↑, price ↓, most viewed, price per m² ↑. **From the market review (UI-2, §5.7):** a **price per m² range** (`ppm2Min`, `ppm2Max`) and a **price change** filter (`pc=reduced`, `pcDays=7|30|90`: listings whose asking price was lowered in the period), both in the shared search schema.

### 5.4 API
- `GET /api/v1/map/points?country=JO&bbox=minLng,minLat,maxLng,maxLat&<filters>` → GeoJSON `FeatureCollection` of `display_point`s with minimal properties `{id, price, currency, listing_type, rent_period, property_type}` (`rent_period` for the "450/mo" label; plus `group_id` for a unit that is the only match in its building), ordered by `published_at` desc then `id` desc. **Buildings (§4.3):** one feature per building with 2+ matching published units, at its public point, with `{group_id, count (matching units), unit_types, listing_types, min_price, currency, rent_period (only when every matching unit is for rent with the same period)}`. `min_price` is the lowest **sale** price when any matching unit is for sale, else the lowest rent when every matching unit is for rent with the same period, else null: a sale price and a monthly rent are never compared and no numeric id. Never `point` or the building's anchor. Cap 3,000 features (a building counts once); if exceeded return `truncated: true` and the client shows "zoom in to see all". **Rate limit: 60/min per IP, separate from (not counted in) the general 100/min.**
- **Default sort of the result list** (the points above keep their own `published_at` order): "newest" today; from milestone OR-1 the default is **Best fit** (§40.3: MatchScore from the current search context, ties by `sha256(property_id || UTC date)`, a banner «مرتّبة حسب الأنسب لطلبك» / "Sorted by best fit for your search" with a one-tap switch to newest, price or price per m²; no qualifying result is hidden; no lister, plan, quality or payment field can enter the order). Until OR-1 ships the default stays "newest".
- **Tolerances where MatchScore orders the results** (from OR-1; OR logic review 2026-12-17, `formulas-v7.md` §1): the best-fit default sort and the "for you" page.
  - **Price range margin:** a from–to price filter accepts listings up to **5 % beyond each bound** there; with only "from" or only "to", the margin applies to the bound given and the open side has no penalty. **A manual sort (cheapest, newest, …) keeps the range strict**, otherwise a 76,000 listing would come first under "cheapest" for a visitor who set "from 80,000". A card outside the range carries a small label with its distance, e.g. "3 % above your range". A single budget number from the profile or the chat is a **soft target with tolerance 15 %, not a filter**.
  - **Area margin:** a requested area or area range scores 0 beyond **5 %** in either direction (area is fixed, price can be negotiated); the same rules for one bound and for manual sorts as the price margin.
  - **Counts stay strict:** `search_result_count` and the unmet-demand counts (§41.3) use the strict range, because they measure what the visitor asked for; a listing inside a margin is shown but does not count as meeting that demand.
  - **Location:** a retail market lowers the location score for residential purposes and raises it for commercial ones (map attribute `in_market`, §4.1); a residential result inside a market shows "inside a retail market" as a weakness.
  - **Amenities:** each chosen category is **near** (wanted close) or, for transit, mosque, school, hospital and main road, **away** (wanted at a distance), set with a switch beside the category, and can be marked "very important" (weight 2). "Away" is a soft, stated preference: it lowers the score and shows a reason such as "school 250 m away", never removes a listing, and is never learned. **"Main road"** (primary or trunk, τ 300 m) is a new amenity category.
- `GET /api/v1/areas/tree?country=JO` → area levels with their `map_min_zoom` and the first two levels' areas with bounds (jump-to dropdowns). `GET /api/v1/areas/outlines?country=JO&level=` → that level's boundaries simplified for display (cached; label point and bounds per area). `GET /api/v1/areas/at?country=JO&lng=&lat=&z=` → address path at a point for a zoom.
- Search state (URL, page loader and API share one Zod schema, `app/modules/search/schemas/mapSearch.ts`): `type, g` (property group), `pt` (property types, list; types outside `g` are dropped; links with the old `cat=` are read and rewritten as `g`/`pt`), `minPrice, maxPrice, minArea, maxArea, beds` (list; `5` = 5+), `baths` (min), `amen` (`pool, parking, garden, elevator, furnished`), `maxAge, area` (governorate/city id, includes everything inside), `sort, page`, and `poly` (encoded polyline, ≤ 100 corners, must not cross itself). **From OR-1 (OR logic review):** a multi-select **facade direction** for houses and apartments (a chosen direction scores 1, one 45° away 0.5), a **"regular shape"** checkbox for land, and per amenity category its near / away choice and "very important" mark (the filter screen shows these with the main-road category); the price and area margins above apply only to the best-fit sort and the "for you" page.
- `POST /api/v1/map/points` with `{ polygon: GeoJSON, ...filters }` for draw-to-search.
- `GET /api/v1/map/groups/:groupId?<the same filters>&lang=` → a building's matching published units, used by the building preview, the building card and the listing page's section:
  - **Response:** `{groupId, areaName, units: [{id, slug, propertyType, listingType, price, currency, rentPeriod, floorNumber, bedrooms, bathrooms, areaSqm, thumbnailUrl}], total, page, pageSize}`.
  - **Order and paging:** by floor (unknown last), then price; 20 per page.
  - **Limits:** the same rate-limit bucket as `/map/points`.
  - **404** when the building has no published unit, or its country is not active.
- `GET /api/v1/listings` cards: a building with 2+ matching units is **one card** (with `building: {groupId, count, unitTypes, minPrice, rentPeriod, thumbnailUrl}`), placed by its best unit under the sort. `total` counts units; `cards` counts cards for the paging.
- `GET /api/v1/listings?country=JO&bbox=...|polygon=...&<filters>&sort=&page=&pageSize=20` → result cards (cover thumb, title, price, type, property type, area name, beds, baths, area_sqm).
- Spatial predicates: the map view `bbox` is a **flat lng/lat rectangle**, `display_point::geometry && ST_MakeEnvelope(..., 4326)`. That is the rectangle the map shows and the client counts pins in; a geography envelope has great-circle edges and disagreed with the pins on wide views. Drawn areas use `ST_Covers(polygon, display_point)`. Only `status = 'published'`.

### 5.5 Indexes
GIST on `properties.display_point` and on `(display_point::geometry)` (the map view bbox); btree on `(country_code, status, listing_type, property_type, price)`; btree on `(status, published_at desc)`.

### 5.6 Text search (milestone 4b)
- **Search bar** on the map page: one bilingual free-text box over listing title, description and area names (the listing's area path). Tolerant of typos and of Arabic spelling variants.
- **Arabic normalization** (`aqar_normalize_ar(text)`, an `IMMUTABLE` SQL function used both when indexing and on the query): remove diacritics (tashkeel U+064B–U+0652, superscript alef U+0670) and tatweel (U+0640); `أ إ آ` → `ا`; `ة` → `ه`; `ى` → `ي`; Arabic-Indic and Persian digits → Western; lower-case Latin.
- **Matching and ranking:** PostgreSQL full-text search (`to_tsvector('arabic', …)` for Arabic text, `'english'` for English, `'simple'` for area names) in a stored `tsvector` column on `properties` with a GIN index, plus `pg_trgm` (GIN `gin_trgm_ops` on the normalized title and area names) for typo tolerance (`word_similarity`). A listing matches on full-text **or** trigram similarity above a threshold; results are ranked by `ts_rank` and similarity. Only `status = 'published'`.
- **Location autocomplete** over `admin_areas` (Arabic and English names, normalized, `pg_trgm` index): suggestions show the area path (e.g. "عبدون، عمان"); choosing one flies the map to the area's bounds (like jump-to, §5.2) rather than filtering by text.
- **Area name or keyword:** text sent with Enter that is **exactly an active area's Arabic or English name** (after the search's own normalization, `aqar_normalize_ar`: hamza and diacritic variants, case) is a **jump**, like choosing that suggestion (§5.2): the map flies there, the box is cleared and the text is not a filter. Any other text — part of a name, a typo, a name plus a word ("عبدون شقق") — is a **keyword** and stays in the box as a filter. When several areas have the name (a city and its governorate), **the area wins** and the first in the suggestion order (higher level first) is taken. The suggestion list always keeps the «بحث عن "كلمة"» option, which is always a keyword, so the user can still search the word as text. `GET /api/v1/areas/suggest` marks each suggestion `exact: true/false` and lists exact matches first.
- **Near me:** a button that asks for the browser's location **only when pressed** (never on page load), then searches within a radius (default 2 km; choices 1/2/5/10 km) of that point with `ST_DWithin` on `display_point`. The location is not stored or logged on the server; in the URL it is rounded to 3 decimals (~100 m).
  - **Across countries:** near me follows the user's real location. Inside the current country (inside one of its `admin_areas`, or within the 5 km fallback used for listing pins) it searches as above; inside another **active** country (`countries.is_active`) it switches to that country's map (`/:lang/<country>/map`) with `near` applied there, keeping the language, the listing type and the country-neutral filters (property types, rooms, size, amenities, age, text) and dropping the area, polygon, map view and prices; inside no active country `near` is not applied and the map says "Aqarest غير متاح في موقعك بعد — المتاح حالياً: …" / "Aqarest isn't available where you are yet — currently in: …", with a button for each active country's map (names from `countries`, not hard-coded). `GET /api/v1/countries/at?lng=&lat=` (own rate limit, `private, no-store`) answers which active country a location is in. `/map/points` and `/listings` answer `400 near_outside_country` (with that country, or null) when `near` is outside the requested country; a shared link with such a `near` is handled the same way (switch, or the message).
- **No results:** when filters narrow the results (near me, area, drawn polygon, text, sale/rent, property type, price, rooms, size, amenities, age), the empty list names each active one with a button to remove it, plus "clear all filters"; "try zooming out" is suggested only when the map view is the only limit.
- **Search state:** new URL/API parameters `q` (free text, ≤ 100 characters), `near=lng,lat&radius=` and `in=view` in the shared schema (`app/modules/search/schemas/mapSearch.ts`); they combine with the filters (§5.3). Scope (milestone 4b decision):
  - `q` alone searches **the whole country** and the map fits to the results (the points response carries the `bbox` of all matches); moving the map does not change the results.
  - **"Search this area"** keeps `q` and limits it to the map view (`in=view`, so the link restores it; "Search all of {country}" goes back).
  - A drawn polygon or "near me" limits `q` to that area. **Near me and a drawn polygon are mutually exclusive**: setting one clears the other (a URL with both keeps the polygon; the API answers 400). **Near me and an area are mutually exclusive too**: choosing an area (jump dropdowns, the "only in" filter, an area suggestion) clears `near`, and turning near on clears `area=`, each with a short notice; a URL with both keeps the area (the API answers 400).
  - Choosing an autocomplete suggestion flies the map there; with a country-wide `q` it switches to `in=view`.
  - Text searches sort by **relevance** (`sort=relevance`, "Best match": `ts_rank` + word similarity) unless another sort is chosen.
- **Type words:** words that name a property type ("شقة", "شقق", "villas", "شقق فندقية"…, in the type config) become a type filter and are removed from the text; an explicit `g`/`pt` filter wins over them. A query that is only a type word still fits the map to its results.
- **Matching details:** every word of the query must match (full-text in any of the three configs, or trigram word similarity ≥ 0.6 for typos); stop words ("في", "in") are skipped. Index columns `listings.search_tsv` / `search_norm` (on `properties` before OR-0c PR 2) are kept by triggers (titles, descriptions, area path; refreshed when an area on the path is renamed or moved); `admin_areas.search_norm` is a generated column. **Contact details** written into listing text (§8.1) are removed before indexing (`aqar_strip_contacts`), so they are never searchable.
- **API:** `q` / `near` on `GET /api/v1/listings` and `/api/v1/map/points`; `GET /api/v1/areas/suggest?country=JO&q=` → up to 8 areas with path and bounds. Points and listings keep their limits (§13); **`/areas/suggest` has its own limit, 120/min per IP**, not counted in the general one, so typing does not use it up. Request logs redact `near`, `lat` and `lng`.
- **Constraint:** PostgreSQL only (built-in full-text search + `pg_trgm`); no Elasticsearch or other search server, and no paid search API.

---

### 5.7 Additions from the market review (milestone UI-2 unless stated)
Each item below keeps the neutrality rule (§14.4, §38.5): **results are ordered only by the user's chosen sort**, and none of these features reads a package, subscription or entitlement. Items that need data or code from a later milestone are **designed in UI-2 and hidden until that milestone ships** (no dead buttons, §32).
- **Save search:** a "Save this search" button in the filter bar saves the current map state (the shared schema, §5.4) as a saved search (§33.1). A visitor who is not logged in is sent to login and returns to the same state. **Built in UI-2 as the entry point; hidden until milestone 8** provides saved searches (the `alerts` flag, §32.4).
- **"How we order" page** (public content module, both languages): explains that the list is ordered **only by the sort the user chose** (newest, price, most viewed, price per m², best match), that no payment, package or subscription changes the order, pin size or visibility, and how "best match" is computed (§5.6). Linked from the calm "No paid ranking" line of the map (§14.10) and from the footer. Static text in i18n; no data.
- **Day headers:** when the sort is **newest**, the list groups cards under day headers ("اليوم" / "أمس" / the date; "Today" / "Yesterday" / the date) from `published_at`, in the user's time zone setting or the country's. No header for other sorts. Western digits.
- **Price per m² and price-change filters:** the two filters added in §5.3.
  - Price per m² is `price / area_sqm` for listings that have both; listings without an area are excluded only while the filter is set. A land or exchange listing follows the same rule as the existing price-per-m² sort.
  - **Price change** reads `price_history` (written from phase 1, §12), **not** the staff-only indicator snapshots (§28.7). A card shows "السعر انخفض" / "Price reduced" with the date and the percentage **only when the drop is 2 % or more** (the same threshold as the alert, §33.1) and only for a listing on the market. It never changes the order.
- **Expand-map button (desktop):** collapses the list pane so the map fills the width and restores it. The choice is remembered in the browser (a UI preference, not in the URL and not sent to the server); it never changes the search.
- **Layers control:** one control for what is drawn over the basemap: **area outlines and names** (on by default, §5.2 drill-down) and, from milestone 12d, the **heat-map layers** (§28.10). Milestone 12d adds its layers to this control; until then it holds only the outlines toggle and is hidden if it would have one entry. **No satellite layer in phase 1:** there is no free tile source that fits §0.
- **Zoom-dependent dots:** at every zoom the map shows **clusters, dots or price pins by what fits**, with the same rule for every listing: clusters while a cluster is needed, then **dots** (same size and shape for all listings of a type, no price label) until zoom 13, and from zoom 13 (neighbourhood view) **price pins for about 40 listings at most, the rest dots**; while the map still clusters (up to zoom 14) only a point drawn on its own, not inside a cluster, can take a price pin. Dots grow slightly with zoom. Which listings get a label is decided by position in the view (nearest the centre first), never by any attribute of the listing or lister. Dots keep the type's shape and colour cue (§14.3), the touch target stays ≥ 44 px, and the pin count and the list count still agree (§5.2).
- **Closed-prices tab (list pane; flag `closed_prices`, hidden until milestone 12b):** next to "Available", a tab showing **aggregated closed prices** for the area in view: the count, the median price per m² and the period, from **verified final prices of completed deals** (§23) and **approved reference deals** (§28.9) only.
  - **Aggregates only:** never an individual deal, price, address or point. A figure appears only with **at least 5 deals from at least 2 offices (or 5 verified final prices) in the last 12 months** for that area and type (§28.2); otherwise the tab shows "insufficient data" (no number).
  - Labelled "based on N completed deals — updated <date>" and "reference estimate, not an official valuation" (§28.2); never called "market price".

## 6. SEO pages

Google cannot read a map, so the site also generates server-rendered landing pages that link into the map:

- **Area pages:** `/ar/jo/amman/abdoun/apartments-for-sale` (country / city / area / `{type}-for-{sale|rent}`, with a plural slug per property type from the type config, e.g. `apartments`, `hotel-apartments`, `land`, and per group, e.g. `commercial`), with H1 like "شقق للبيع في عبدون", a server-rendered list of listings, a static-position map preview, and a "عرض على الخريطة" button opening the map at that area's bounds with filters applied.
- **Listing detail:** `/ar/property/{id}-{slug}` — SSR, `<title>`, meta description, Open Graph image (cover), JSON-LD (`schema.org` `RealEstateListing` / `Offer`), canonical URL.
- `hreflang` alternates for ar/en on every page; `sitemap.xml` generated from published listings and area pages; `robots.txt`.
- Only render area pages that have ≥1 published listing (avoid thin pages).

### 6.1 Market hub: area pages, calculators and guides (milestone 13)

The `{type}-for-{sale|rent}` landing pages above stay as they are. Each area also gets **one hub page**, linked from its landing pages and from the map's address path.

- **Area page** `/:lang/:country/areas/<slug>` (the area's slug path, e.g. `amman/abdoun`), server-rendered:
  - the **asking-price index** per property type, with its confidence level, basis line and date (§28.2);
  - the **12-month trend** (from `area_indicator_snapshots`, §28.7), the **supply count** and the **time on market**;
  - a **nearby places** summary for the area (§35), the **latest listings**, a **"follow this area"** button (a saved search on the area, §33) and a link to the methodology (§28.8).
  - **Minimums:** a public number needs **at least 5 listings for that area and type**; below that the figure is not shown ("insufficient data"). An area page with no figures and no listings is rendered with `noindex` and is left out of the sitemap.
- **Calculators:**
  - **mortgage** (the §25 calculator);
  - **rental yield**, with editable assumptions (rent, vacancy, costs);
  - **ownership cost** (registration fees, taxes) — **only after the official figures are verified**; the values are per-country settings with their source and date.
  - All in the browser, labelled as estimates, nothing stored.
- **Buying guides** (local buyer, buyer living abroad, Gulf or foreign investor): drafted from official sources, **published only after the lawyer's review** (§29.6), each showing its review date. No guide is published without a review date.
- The public monthly **"Aqar Index"** report (§28.6) stays [P2].

---

## 7. Listing submission (multi-step form)

**What the wizard writes (OR-0, §40.1a):** a new listing creates a **new property** with it, unless the location step finds an **exact match** (the same parcel key, or the same building and unit): then the listing is linked to that existing property (§40.1a, "Creating"). The type, location (pin, address, identifiers) and details steps edit the property, everything else edits the listing (text, price, purpose, intake ownership and price facts, payment plan, finishes, photos, contact, consent). A lister never picks or searches another lister's property or listing, and never sees the other lister's identity (name, organization, contact numbers), internal status, exact pin, identifiers or anything not already public. The exact-match link is made by the server from what the lister typed. One match check runs at create, submit, every edit of location / type / area / identifiers and approval (§40.1a): an exact match with another lister's **published** listing shows the lister that property **only as the public sees it** (its public card) with a "request listing transfer" button; an exact match with a non-published one shows only a fixed neutral text; an approximate match shows only "held for detailed review"; the listing is set aside for staff. The duplicate-match screen joins only properties of the **same** lister. A property has one active lister at a time, so its fields are always edited by that lister in the wizard (and by staff, §9).


**The listing's country (owner decisions 2026-12-18):** every listing is created in a country, never in a default one.
- **An office member** (company, real-estate office, broker; §3.1) is **not asked**: the listing takes the **organization's countries** — its office area's country plus the extra countries the super_admin approved (`organization_countries`, added or withdrawn on the organization's back-office page with a reason, audited; supervisors see them). With **one** country the location step shows no country field; with **several** the member picks one of them for each listing (the first field of the location step, pre-filled with the header's country when it is one of them, else the office's). An organization with **no country** (no office area and none approved) cannot start a listing: the new-listing page says so and the API answers `409 organization_country_missing`; it is never given Jordan.
- **An individual** (owner, or an agent with no organization) **chooses**: the **first field of the location step is the country** (active countries only; required), pre-filled from the header's current country (the remembered choice, else the visitor's region, SPEC §2.1) and confirmed by the lister. The governorate/city lists, the map and the address fields, identifiers and currency below follow it; changing it clears the pin, the address, the identifiers and the tenure (and a price with more decimals than the new currency). `POST /api/v1/my/listings` takes `country`; without it an individual gets `400 country_required`.
- **The pin must be in the chosen country**, checked on the server at every pin save (offices included) with the country lookup of "near me" (`findCountryAt`: inside a country's areas or within 5 km of one, over the active countries and the listing's own): a pin in another country is refused with the field error "الموقع على الخريطة خارج الدولة المختارة" and the previous pin is kept; submit checks it again.
- **Fixed once submitted:** only a draft's country can change; from submission on (`pending`, `returned`, …) the field is not shown and a change is refused (`fixed`). Moving a listing to another country = a new listing.
- Supervisors and the super_admin do not create listings (only owners and agents list), so no country rule applies to them.
- `npm run listings:country-report` (read-only) lists listings whose country does not match their pin, by status.

1. **Type:** property group, then type (§4.1), listing type (and rent period); the listing types and rent periods offered follow the type.
2. **Location:** the country first where it is a question (above), then pick governorate/city to fly the map, then **drop/drag a pin**. Show the detected area path live (server lookup). Fill the country's typed address fields and property identifiers (§2.3–2.4; required ones as configured by the super_admin), with a note on which are never shown publicly. The lister sees their exact pin and a preview of what the public will see: the approximate area (~300 m circle) around the stored public point. There is no exact/approximate choice (§4.3).
3. **Details:** price, area, the type's fields (§4.1: zoning for land, apartment style, land area for types on their own plot), amenities, titles/descriptions (ar/en tabs; from milestone 8 the lister picks the primary language, whose title is required, and the other language is optional, §4.1).
4. **Photos:** upload, reorder, choose cover.
5. **Contact & review:** confirm phone (shown with note "لن يظهر رقمك للعامة"), summary, from milestone 10b the **commission box** (the matching commission rule as it applies to this listing and the expected Aqarest commission; for companies and brokers their declared commission and the rule's share of it with its minimum; for short-term rentals the package and how many listings it has left; link to the terms; shown to every member of an organization, §3.1) and the **consent checkbox**, unticked by default, without which submit stays disabled and the server refuses (`terms_consent_required`, §19.4), **accept the listing terms** (required checkbox, link to the terms page in Arabic and English: commission §19, and data sharing with financiers §25), submit → `pending` and assigned to the area's supervisor (§4.2). (The offers-visibility setting is removed, §21.) The listing stores `commission_payer_type`, `commission_terms_version` and `commission_terms_accepted_at`.

**Intake facts (phase 1, approved 2026-12-12 ahead of the §18 order; flag `listing_intake` (an env switch until 7f-flags registered it), on in development, off elsewhere):** with the flag on the wizard has eight steps: type → location & parcel (the 7d DLS parcel key and its auto-fill, unchanged) → details (with each area's basis and the construction status) → **ownership & price** (full / shared with the fraction, e.g. 2/15, and the number of owners; who is listing: developer / owner / broker; the price; the price terms fixed / negotiable / slightly negotiable / reduced; registration-fee exemption) → **payment plan** (sale only: down payment, monthly instalment, months, optional share due at delivery) → **finishes** (fixtures brand, mixer taps local / imported, front door standard / reinforced Turkish / other, furnishing — the existing `furnished` field, not a second one — furniture brand and warranty, one 1–5 home-systems score, free-text notes) → photos → review. Every fact is optional ("not stated"); what is stated must be complete and consistent, checked with Zod before the lister moves on and again at submit (`app/modules/listings/schemas/intake.ts`). Each area keeps its own basis (`area_basis` for `area_sqm`, `land_area_basis` for `land_area_sqm`: title deed or measured/estimated); building, land and title-deed areas are never merged into one number. **`reduced`** is accepted only when the asking price is below an earlier one in the listing's own `price_history` (§28.2); there is no stored "old price". The fit-out notes and brands are checked for contact details at submit like the title and description (§8.1). The facts are private (owner, staff in scope; the supervisor's review shows them) and are not on public pages yet. Data: `properties` columns plus `listing_payment_plans` and `listing_finishes` (1:1). From OR-0a the area facts (`area_basis`, `land_area_basis`, `construction_status`) are property columns; the ownership share, number of owners, who is listing, price terms and fee exemption are listing columns; the payment plan and the finishes are the lister's statements and reference the listing (§40.1a). No price weight yet (§37.3a).

**Listing assistant (intake phase 2, built 2026-12-13 ahead of the §18 order; flag `listing_assistant` (registered in 7f-flags; an AI flag, so `ai.master_kill_switch` turns it off), on in development, off elsewhere, and off anyway without `LLM_API_KEY`; needs the intake steps):** the details step takes a pasted informal ad (§37.3). The assistant returns **suggestions** for the catalog of fields in `app/modules/listings/schemas/assistant.ts` (the existing details fields except title, description and amenities, plus the intake facts except the 1–5 home-systems score and the free-text notes, which would be judgements, §40.1). Each suggestion carries the words of the ad it was read from; the server drops any whose words are not in the ad, whose field the listing's type does not have, or whose value fails the field's manual-entry Zod schema or the currency's decimals. Suggestions appear on the step that shows each field; **nothing is filled until the lister confirms it**, a confirmed value is saved through the ordinary autosave with the same checks as typing it, and the lister cannot move on from a step while its suggestions are open. The review step lists the fields the assistant filled ("assistant filled" marks, stored as `properties.assistant_filled` with the confirmed value, shown only while the field still holds it). Daily limit per lister and the monthly cost cap are counted in `listing_assistant_runs` (no text or values stored). The manual-entry path is unchanged.

**From milestone 8 (prepared for the listing assistant, §37.3):** the review step marks the fields the assistant filled or translated, and the `*_machine_translated` flags are kept (§4.1). The assistant itself comes after launch.

**From milestone 12b:** the details step shows the lister the listing's indicators (§28.2), with the friendly notice above +25 %.

**From milestone 10b (§19.4):** step 1 asks the **purpose** (sale / annual lease / investment lease / short-term rental / exchange), which sets the listing type, and companies and brokers enter **their commission** (percentage or amount).

Drafts autosave (`status = draft`; at most 10 drafts per user). No limit on active listings; each user may submit at most `SUBMISSIONS_PER_DAY` listings per rolling 24 h (default 10; counted from the database at submit, 429 with `Retry-After`). The phone in step 5 is shown masked (e.g. `+962 •••••••67`) with "use a different number"; a new number goes only into the submit request and is never sent back to the page (§8). Commission terms: version `2026-12-v1` (the reviewed text in `docs/legal/commission-terms.md`; it replaced the placeholder `2026-11-draft`); **terms v3** replaces it in milestone 10b, together with `COMMISSION_TERMS_VERSION` (§19; the committed `2026-12-v2` never goes live). The review step shows the commission rate the listing will be submitted with (from 10b, the amount from the matching rule, §19.2). Submitting in an inactive country is refused (`409 country_inactive`, §2.1). From milestone 15, submitting requires a **verified email** (§20); until then, submission is allowed without it. Agents can submit only once their registration is approved (§3). Drafts can be saved either way.

---

## 8. Contact privacy & proxy numbers (critical)

- **All communication with interested users goes through the listing's supervisor.** Listers (agents and owners) **never receive buyers' contact details**; buyers never receive the lister's.
- **Public contact number** on a listing (server-side `resolveContactNumber(listing)`):
  1. the **assigned supervisor's work mobile** (`supervisor_profiles.work_phone_e164`, an Aqarest number, with WhatsApp if enabled);
  2. if no supervisor is assigned (or the profile is inactive), the `contact_numbers` fallback in order: listing-level number → the listing's `admin_area`, then each ancestor (area → city → governorate) → country → global default.
- Public page shows the resolved number with **call** and **WhatsApp** buttons.
- Lister's real phone stored **AES-256-GCM encrypted** (`ENCRYPTION_KEY` from env; IV + auth tag with the ciphertext), plus `owner_phone_hash` (HMAC-SHA256, indexed) for search without decrypting.
- **Phones from every country.** Registration, profile phones, a listing's contact number, enquiry callers (milestone 9, §22.1; the profile phone in milestone 8), office contact mobiles and supervisors' work mobiles accept a valid **mobile number from any country**. The **phone country** is separate from the markets: it only tells how a number typed without `+` is read; listing submission, the map and every market feature stay limited to the active countries (`countries.is_active`), and a user with a Kuwaiti, British or any other foreign phone can register, enquire, buy and list in Jordan (a draft or a submit in an inactive market is refused: `409 country_inactive`).
  - **Validation** with libphonenumber-js (MIT; its mobile metadata) in `normalizePhone(input, phoneCountry)` (`app/kernel/shared/phone.ts`), normalized to **E.164** before encrypting and hashing; only the normalized form is hashed. **Jordan keeps its stricter rules on top:** any `+962` number, however it is typed, must be a 077/078/079 mobile or a 02/03/05/06 landline (local input: mobile `07[789]XXXXXXX` with or without the `0`, landline `0[2356]XXXXXXX`). Outside Jordan only mobiles are accepted. Spaces, dashes, dots, brackets, bidi marks, Arabic-Indic/Persian digits, `00` for `+` and a trunk `0` after the country code are tolerated; letters and extensions are refused. A phone is optional at registration and required when submitting a listing.
  - **The form:** a searchable **"رمز دولة الهاتف" / "Phone country"** selector (every country, the markets first; never labelled "country") next to the number, defaulting to the active market (the listing's country on submit). Forms send `phoneCountry`; a number typed with `+`/`00` may be from any country whatever is picked. `countries.phone_prefix` is the market's dialling code (a test checks it against the library).
  - **Masking** shows the dialling code and the last two digits (`+962 •••••••67`, `+44 ••••••••56`).
  - **Staging** accepts only the demo range `079 000 XXXX`, from any phone country.
- **Who may see the lister's real phone:** the super_admin (any listing) and the **supervisor for listings in their scope**, only through `GET /api/v1/backoffice/listings/:id/contact`; every view is written to the audit trail. Financiers never see it [P2].
- **It must never appear in:** any public API response, **any React Router loader return value** outside that back-office view (loader data is serialized into the HTML), client state, localStorage, logs, or error messages. Public serializers use an explicit allow-list of fields — never spread DB rows into responses.
- **Buyers' contact details** (enquiries, viewings, offers) are visible to the supervisor in scope and the super_admin only — encrypted at rest like phones, never shown to listers.
- **The one exception — the introduction notice** (§22.3): when an introduction is recorded, the lister is told the **reference number, the date and the buyer's first name plus the initial of the family name** (e.g. "محمد ع."). Nothing else: never the phone, the full name, an email or any other detail. The buyer's readiness profile, enquiry quality band and viewing feedback names are never shown to the lister either (§22.1, §22.2).
- `contact_numbers (id, phone_number, whatsapp bool, label, scope ENUM[global, country, admin_area, property], country_code, admin_area_id FK, property_id FK, is_active, created_by FK, created_at)` — fallback numbers, managed by the super_admin. In OR-0c the scope value `property` becomes `listing` with `listing_id` (§40.1a): a fallback number is for an offer.

### 8.1 Contact details in listing text

All contact goes through the supervisor, so **listers must not put their own contact details in listing text** (titles and descriptions, Arabic and English).

- **Detection** (shared detector `app/modules/listings/contactDetails.ts`, unit-tested): phone numbers in any form and from any country (Western or Arabic-Indic/Persian digits; spaces, dashes, dots or brackets between digits; `+962` / `00962` / `07…` prefixes; 9+ digits, or `+` and 8+ — Gulf, UK and US formats included; plus the Gulf's 8-digit local mobiles starting with 3–9 with only single spaces between digits, e.g. `9876 5432`, so dates and price ranges such as `4500-5000` stay readable), email addresses, links/URLs (with or without `http://`/`www.`, e.g. `wa.me/…`, `t.me/…`, `name.com`), `@handles`, and WhatsApp/Telegram/Instagram/Facebook mentions (Arabic spellings with `ال`/`بال`/`و`… prefixes, and Latin), incl. a handle after a colon.
- **On submit and on every edit** (milestone 7): the listing is **flagged to its supervisor** in the moderation queue with the detected text highlighted; the supervisor removes it (edit) or **returns the listing for changes** before publishing. Each detection is recorded in the audit trail (`audit_log`, §9: action `contact_details_detected`, the kinds and positions found — not the values).
- **Safety net (from milestone 4b):** in all public output (pages, API, search results: card titles, listing title and description, meta tags), detected contact details are **masked** as `•••`, even if a listing was published with them. The owner's own editing flow shows the text as written.
- **Search index:** detected contact details are never indexed (`aqar_strip_contacts`, §5.6).
- [P2] Contact details written inside photos (OCR).

---

## 9. Back office (`/ar/backoffice`) — super_admin and supervisors

One back office for both roles; **supervisors see only their scope**, the super_admin sees everything (§3). Every list shows items **overdue** per §26.

- **Home (`/:lang/backoffice`):** each staff member's assigned work; the super_admin also sees the totals, the unassigned queues and a read-only **System status** card (super_admin only, never a supervisor or a lister; `private, no-store`; no audit entry for a view): the deployed commit (short hash) and deploy time, baked into the release by `deploy.sh` (`.deploy-info.json`; a release from an older `deploy.sh`: `.deployed-sha` and its file time), the latest migration (name and time) read from `knex_migrations` (the runtime role has SELECT on it only), and the last parity / contract check (§40.1a: OK, problems found or did not run, with the counts and time) from the status file `parity.sh` writes. Missing data shows "unknown" / "not reported yet". Only those fields: no paths, environment values, secrets or log lines. An admin diagnostic, not a feature: no feature flag.

- **Supervisors (super_admin):** create supervisor accounts (never self-registered), set work mobile, scopes (area tree, several countries allowed), activate/deactivate; a supervisor's open work is reassigned when deactivated.
- **Agent registrations** (§3): queue per scope; approve / reject (reason) / request more information; documents viewer (private). Built in 7c: `/:lang/backoffice/agents` (queues and the offices' licences) and `/:lang/backoffice/agents/:id` (review, decisions, reassign, "show phone", documents through the audited API), with registrations and licence renewals in one queue. **Users screen** (milestone 7g): find users, suspend/reactivate with a reason — super_admin only.
- **Moderation queue:** pending listings assigned to me (super_admin: all, plus the unassigned queue); thumbnail, title, price, submitter, area, submitted at, waiting time, location-review flag, **contact-details flag** (detected text highlighted, §8.1); detail view with the **true pin** and identifiers (duplicate / same-building warnings, verify action, §2.4); **approve, reject (reason), return for changes (reason)**, edit any field; bulk approve. Reassign (super_admin). Built in 7b: the queues, the detail view, the decisions and reassignment. **Built in 7d:**
  - **Edit any field** (`/:lang/backoffice/listings/:id/edit`, `PATCH /api/v1/backoffice/listings/:id`): the assigned supervisor or the super_admin, never on their own listing, on a **pending or published** listing, with the wizard's steps; one save = one transaction, one audit entry (`listing_edited_by_staff`, changed fields; text, location, address and identifiers as "[changed]") and one notification to the lister; the status does not change; photos can be removed or reordered, not added; a stale version is refused (409 `edit_conflict`).
  - **Price:** staff change the price of a **pending** listing directly (price history written). A **published** listing's price is the commission base (§19), so staff **cannot change it**: they send a **price proposal** (`listing_price_proposals`, one open per listing, a newer one supersedes it) and the lister **accepts or declines in-app** (`/:lang/account/price-proposals/:id`); price history is written only when accepted; all audited.
  - **Bulk approve** (queue checkboxes, at most 50): each listing through the normal approval; listings that need a confirmation (location, contact details, licence) or show a warning (type review, duplicate identifier, DLS check, missing DLS numbers) are skipped with the reason. From milestone 7e-risk these warnings are risk flags (§31): bulk approve skips any listing with an open `warning` or `danger` flag, behind the `bulk_approve` feature flag (§32).
  - **Identifier warnings and the verify action** (§2.4).
- **Risk flags** (milestone 7e-risk, §31): open flags on the queue and the review screen, with resolve (reason) / dismiss; staff only.
- **Price review for outliers** (a general rule of the site, OR logic review 2026-12-17; built with the valuation, `formulas-v7.md` §3): a price that deviates strongly is shown **once** to the responsible supervisor after the listing's first approval, for every price (sale, rent and land). A price the supervisor confirms is a **genuine outlier, not an error**.
  - **Trigger:** any one of `|z| > 3` against the valuation (`z = (ln V − ĝ − ln P)/σ_eff`), `|ln(P/A) − m| > 3·1.4826·MAD` against the area and type, or ρ outside its median ± 3·1.4826·MAD against the verified administrative prices (only where that anchor is reliable, §28.2).
  - The item appears after the first approval; the listing stays published and the item never blocks approval or publishing. One item per listing and price, recording which test held and by how much. It goes to the supervisor responsible for the listing's scope, or the super_admin, never on their own listing.
  - **Decisions:** "price is correct" makes the listing a **confirmed outlier**; "price needs correction" returns the listing to the lister with the message "the price needs review" through the normal return flow. Every decision is audited with the supervisor, the time and an optional note.
  - A confirmed outlier: no flag stays open, the lister is not notified, no user sees the word outlier, ranking is unaffected, it stays visible and its OpportunityScore is computed as usual; it enters the valuation model with weight 0.25. While the item is pending: weight 0, Opportunity NULL.
  - Raised again only when the price changes (a new item) or a supervisor reverses a decision, never by a change in the market. `price_below_admin_value` (§2.4, §31.2) and the compliance review of a large gap on closed deals (§29.3) are unchanged. The 3 and the 0.25 are `intelligence_params` (`or`).
- **Lister contact:** "show phone" on a listing in scope (audited, §8).
- **Enquiries & viewings** (§22), **offers** (§21), **deals** (§23): queues and detail screens per scope; introduction records (§22.3), viewing feedback (§22.2), visit requests and the visit checklist (§22.4), deal stages with checklists and stalled-deal reminders (§23.1).
- **Reference deals** (milestone 12a, §28.9): partner offices, the printable form, batch entry, scan and Excel upload, two-step approval.
- **Nearby places** (milestone 12c, §35): coverage report per area; supervisors add a missing place (marked manual).
- **Listing reports** (UI-3, §10): the reports of a published listing appear on its review screen and in a "Reported listings" queue of the assigned supervisor (scope-filtered like every queue); each has a reason, an optional note and the reporter's account (or "visitor"). The supervisor marks it **handled** (with a note) or **dismissed**, and may edit the listing, return it or archive it as for any listing. The reporter's identity is **staff only**; the lister sees only that "a user reported a problem" with the reason category, never who (CLAUDE.md rule 1).
- **Commissions & collections** (§19): due / overdue / partially paid / paid / waived; record payments with proof (supervisor); confirm payments, approve waivers, downward corrections, refunds and cancellations (super_admin); printable invoice; supervisor earnings. Invoices and online payments (milestone 9b, §34): the unified invoice list, payment notifications and the daily reconciliation report.
- **Follow-up list:** archived listings that had enquiries (archive reason, enquiry count, last status), so the supervisor can check whether a deal went through Aqarest and open one (§23).
- **Settings (super_admin):** per country — address fields (§2.3), contact numbers (§8), minimum offer %, cancellation fee %, payment due period, display currencies (§24); social channels (§30); deal-stage checklists and stalled-deal delays (§23.1); alert limits (§33); WhatsApp message templates (§33.3); remote-viewing fee (§22.2); visit cap and badge validity (§22.4); intelligence thresholds (§28.2); ownership-cost figures (§6.1). Feature flags have their own screen (§32), and brokers are switched by the `brokers` flag (§19.1). All audited.
- **Countries** (super_admin, milestone 7g, §2.1): every country with its status and readiness checklist; activate / deactivate with a reason; the country's **legal settings** with their history, edited with a reason.
- **Organization members** (milestone 7h, §3.1): find an organization, its members, former members and licence; add an existing user as a member, or remove one with a required reason and the member who takes over their listings. Supervisors: organizations whose office area is in their scope; the super_admin: all. Members have no roles.
- **Commission rules** (super_admin, milestone 10b, §19.2): the platform-commission and supervisor-share rules per country — create, edit (a new version once used), retire, the version history and the **simulator**. Replaces the fixed per-country rates and shares.
- **Packages and subscriptions** (super_admin, milestone 9c, §38): design packages (versions, features and limits, availability, trial), the subscriptions list (active / trial / grace / expired, by user or organization), complimentary subscriptions with a reason. Replaces the short-term subscription tiers.
- **Free periods and promotions** (super_admin, milestone 9c, §38.7): create, schedule, extend or end a free period or discount with a reason; overlap check; the simulator shows what a given user would pay on a date. All audited.
- **Message templates** (super_admin, milestone OR-6, §41.8a): the visitor-facing texts of the next-best-action per country, language and dialect, with preview, approval, activation dates and rollback.
- **Engine parameters** (super_admin, milestone OR-0e, §40): the `intelligence_params` registry by namespace (`or`, `behavior`, `copy_caps`), new versions with a reason; read-only history.
- **Data coverage** (milestone OR-5, §40.18): coverage of listings, reference deals, platform deals and official series by area, type, source tier and period, against the data gates; supervisors see their scope.
- **Unmet demand and investor interest** (milestones OR-6 and OR-3, §41.9, §41.12): aggregates only, with the minimum counts of §41.
- **Boundaries viewer** (milestone 7g): map of `admin_areas` per country/level, read-only in phase 1; highlights `source = generated` boundaries and English names with `name_en_reviewed = false`.
- **Country settings built in 7d** (`/:lang/backoffice/settings`, super_admin, audited `country_settings_changed`): review deadline (hours), licence grace period (days), default workload cap for new supervisors, DLS area tolerance (%) and pin distance (m). Address fields and contact numbers come with 7g; money settings with 10b.
- **Analytics (basic in phase 1, milestone 7g):** counts by status; per-supervisor workload and overdue items; top viewed listings; verified final prices only for price figures (§23). Charts **[P2]**.
- **Audit trail:** every back-office action is written to an **append-only** `audit_log`: approve, reject, return, reassign, edit (before/after values of the changed fields), registration decisions, suspend/reactivate, scope and role changes, contact-number changes, **viewing a real phone or a buyer's contact details**, sharing an exact location (§22), offer, deal and payment actions, approvals (§19) — and, from listers, closing a listing. Failed logins are recorded there too (email as a keyed hash, IP hash). Personal data (phones, names, emails) is never copied into `before`/`after`; the entry records that the field changed. Append-only is enforced in the database (a trigger rejects `UPDATE` and `DELETE`). Screen to browse and filter it (super_admin; supervisors see entries for their scope) — milestone 7g; until then each listing's review screen shows its own history.
  `audit_log (id bigserial, actor_user_id FK nullable, action, entity_type, entity_id, before jsonb, after jsonb, reason, ip_hash, created_at)`

---

## 10. Property detail page

Gallery (thumbnail strip + lightbox), title, price (+ price per m²; optional **≈ conversion** into the visitor's display currency, §24), property type and listing type badges, breadcrumb from the admin area hierarchy (country › governorate › city › area) plus the `public` address fields (§4.3), features grid, amenity chips, description, map (approximate circle — never a pin), **contact: the supervisor's work mobile** (call / WhatsApp, §8), favorite toggle, share (copy link + WhatsApp share), view count, owner/agent card (first name only for individual owners; name, company + verified badge for agents — **no phone**), similar listings (same property type and listing type, nearest 4 within 5 km via `ST_DWithin`, else same city).

**Other units in this building** (§4.3): "شقق أخرى معروضة في نفس العمارة" / "Other apartments listed in this building" ("وحدات أخرى…" / "Other units…" when the types are mixed). At most 6 rows (this listing excluded), each with floor, bedrooms, m², price and type tag, linking to its page, plus "show all on the map" with the total. The approximate-area circle is 150 m.

Added by the business model v2:
- **Send an enquiry** and **request a viewing** (logged-in users; §22).
- **Offers** (sale and rent listings, logged-in users): make an offer; the public summary shows only the **number of approved offers and the highest approved amount**, never names (§21).
- **Financing calculator** (estimate only), later the entry point for financing requests (§25).

Added by the later milestones (each behind its feature flag, §32):
- **Request a remote viewing** (milestone 9, §22.2) and the optional **tour video** (an unlisted YouTube link).
- The **"زارها مندوب Aqarest" badge** with the visit date and its wording (milestone 9, §22.4).
- **Indicators** (milestone 12b, §28.2): the estimated value range with its confidence badge (linking to the methodology), the basis line and, at high or medium confidence, the neutral classification "ضمن النطاق / أقل من النطاق / أعلى من النطاق".
- **Nearby places** (milestone 12c, §35): rounded straight-line distances per category, with no map markers.
- **Follow this listing** (milestone 8, §33).
- **From the market review (UI-3):**
  - **Photo counter** on the gallery ("3 / 12", Western digits), counting photos only (not floor plans).
  - **Floor-plan tab** next to the photos when the listing has plans (§4.4): the same viewer, the plan's own counter.
  - **Report an error** ("أبلغ عن خطأ" / "Report a problem with this listing"): reasons **wrong price, wrong details, no longer available, wrong location, other** with an optional note (max 500 characters, masked like listing text where it is shown to staff, §8.1). A logged-in user or a visitor may report; visitors are rate-limited by IP hash and one report per user per listing per day. Table `listing_reports (id, property_id FK (`listing_id` from OR-0, §40.1a), reason, note, reporter_user_id FK nullable, reporter_ip_hash, status ENUM[open, handled, dismissed], handled_by FK, handled_at, handled_note, created_at)`; a report **never changes the listing by itself**. It notifies the assigned supervisor (§9), is audited when handled, and its reporter is never shown to the lister. Flag `listing_reports` (§32.4).
  - **Area links:** each part of the breadcrumb and each `public` address area links to the map on that area (`area=`, §5.2) and, from milestone 13, to the area page (§6.1).
  - **Tenure and service charge** (7g, §4.1) in the features grid when the listing has them, with the service charge's period and "≈ conversion" rules of §24.
  - **Watch listing:** the button of the **followed listing** (§33.1): **one feature**, one table (`saved_properties` with price alerts on), named "watch" in the interface. Designed in UI-3, **hidden until milestone 8**.

View counting: at most once per visitor per listing per 24 h (cookie/IP hash).

---

## 11. Accounts & profile (phase 1 subset)

Tabs:
- **My Listings** (listers): status badges with the reason for `rejected`/`returned`; edit and resubmit `returned` listings; edit published listings (price/pin/photos → re-review); archive with a reason (§4.2); offers received on my listings, as forwarded by the supervisor, with accept / reject / counter (§21); enquiry and viewing **counts** (never buyers' details).
- **My enquiries, viewings and offers** (buyers): status of each; confirmed viewings show the exact location once the supervisor shares it (§22); my own offers and counter-offers.
- **Saved** (favorites, unlimited; from milestone 8 a saved listing can have **price alerts on**, up to 50 listings — the "followed listings") and **saved searches** (up to 10) with their alert frequency (milestone 8, §33).
- **Notifications and channels** (milestone 8, §33): in-app list; per-channel opt-in (email from 15, WhatsApp when enabled) with the time and source recorded; opt-out.
- **Readiness profile** (buyers, optional, milestone 9, §22.1).
- **Introductions** (milestone 9, §22.3): the buyer sees the reference numbers of their introductions; the lister sees the introduction notices on their listings (reference, date, buyer's first name and family initial).
- **My commissions** (listers; for an organization, its commissions, seen by every member, §3.1): amount, status, due date, payments, invoices (§19).
- **My subscription** (milestone 9c, §38; short-term rentals §19.3): the package (mine, or my organization's), its features and limits used (e.g. short-term listings posted this year), trial, expiry, renewal and upgrade, invoices.
- **Organization** (members of an organization, milestone 7h, §3.1): read-only to every member: the organization's profile, its members (names and joining dates only), the licence, and from 9c the subscription and seats. Members are added and removed only by staff (§9).
- **Registration status** (agents): the approval steps and any request for more information (§3).
- **Settings:** name, email, phone, password, language, theme, display currency (§24), time zone (for viewing times and reminders, §22.2); data export and account deletion from milestone 15 (§20).
- **Privacy choices** (from OR-0d, §41.4): one switch per consent purpose (behaviour analytics, personalisation, AI chat), each withdrawable on its own; "my learned preferences" with view and reset (§40.4); saved "where to live" places with delete (§40.10). Visitors without an account get the same switches from the consent notice.
- **Decision workspace** (from OR-4, §40.17): saved comparisons per purpose, with "changed since" markers, and the reports I shared, with revoke.
- **Listing quality** (listers, from OR-3, §40.16): the quality score of each listing with what to add; never shown to buyers.

- **Agent dashboard:** portfolio summary; status pipeline (pending / returned / published / reserved / sold / rented counts); views over time per listing (from `property_views`, per day); enquiry, viewing and offer counts per listing.
- **Owner statistics:** views, enquiry and offer counts per listing over time; **from milestone 12e** the fuller **lister statistics** (§18, 12e).
- **Both (listers):** the aggregated number of saved searches that match each listing (milestone 8, §33), and from milestone 9 the **aggregated viewing-feedback report** per listing (counts per answer; no names and no free text, §22.2).
- Agents: the organization's profile page with logo, listings map, verified badge (§3.1).

`saved_properties (id, user_id FK, property_id FK, saved_at, UNIQUE(user_id, property_id))` (`listing_id` from OR-0, §40.1a)

---

## 12. Phase 2 features [P2]

Offers moved into phase 1 (§21). Larger later-phase items are in §27 (and financing providers in §25).

- **Compare:** up to 3 listings (4 under consideration — decide later), floating compare tray, side-by-side table, best price per m² highlighted with a recommendation line. **Moved into phase 1 as part of the decision workspace (OR-4, §40.17).**
- **Comments:** threaded, likes (`comment_likes` table), delete own; supervisors (in scope) and the super_admin delete any.
- **Interest:** "أبدي اهتمامك" once per user per listing (`property_interests` table); owner sees count.
- **Real-time notifications:** live updates over socket.io (room `user:{id}`) and new comment/reply triggers. Phase 1 already has the in-app bell and history (milestone 7b), the channel layer, saved searches and alerts (milestone 8, §33) and email (milestone 15).
- **Price history** (`price_history` table, written from phase 1 on so history exists). Its **public display** (the listing's asking-price history and the price-reduced label) is phase 1: the label in UI-2 (§5.7) and the history chart in milestone 12b (§28.2).
- **Analytics charts**, boundary editor (super_admin), Gulf country activation. (Nearby places are phase 1, milestone 12c, §35, with no place markers on the map; price insights are the §28.2 indicators, milestone 12b; heat maps are milestone 12d, §28.10.)
- **Home / discovery page:** recently published listings (newest first, the same rules for everyone), category shortcuts, recently viewed and nearby listings, all linking into the map.
- **Bulk upload for agents:** CSV import with a validation report; listings are created as `pending`.
- **Follow agents/companies:** followers are notified of new listings.
- **Broadcasts** by the super_admin, targeted by role, country/city and category.
- **Interest notifications** to listers, aggregated per day.
- **Push notifications** (email is milestone 15, WhatsApp is prepared in milestone 8, §33).
- **Ownership documents:** the lister uploads a title deed or contract (private: the listing's supervisor and the super_admin only) to support identifier verification (§2.4).
- **"Get directions"** button (opens the user's maps app; to the approximate area, since the exact address is shared at viewing time).
- **Card gateway** next to eFAWATEERcom (§34); collecting commission in another currency (§24). (Online payment itself is milestone 9b.)
- **Installable web app (PWA)** with push notifications; native iOS/Android apps are [P3] (§27).
- **SMS OTP** (verification/login codes) as a later option; SMS is always paid.
- **Contact details in photos:** OCR of listing photos for phone numbers and handles, flagged like text (§8.1).

---

## 13. Security

- **Sessions:** access JWT (HS256, `JWT_SECRET`) 15 min + opaque refresh token, both in **httpOnly, SameSite=Lax, Path=/ cookies** (`aqar_at` / `aqar_rt`; `Secure` and the `__Host-` prefix when `PUBLIC_BASE_URL` is https), so SSR loaders can read auth. The access token holds only user id, role and session (family) id; every request re-reads the user (role, status) and checks the session is still active, so suspension, role changes and logout take effect immediately. The server refuses to start without `JWT_SECRET` and `REFRESH_TOKEN_SECRET`.
- **Refresh tokens:** stored only as HMAC-SHA256 (`REFRESH_TOKEN_SECRET`) in `refresh_tokens`; one-time use, rotated by the server whenever a request arrives with an expired access token (pages and API) or on `POST /api/v1/auth/refresh`. All tokens of one login form a family. A rotated token presented again within **30 s** is treated as a concurrent request (served, no new tokens); later, as theft: the whole family is revoked. **Lifetime:** sliding expiry after **30 days** of inactivity, never more than **90 days** from login (`family_started_at`); **super_admin and supervisors: 1 day / 7 days** (financiers too, [P2]). The cap uses the user's current role.
- **Login:** an unknown email is checked against a dummy scrypt hash, so timing does not reveal which emails exist; the same error (`invalid_credentials`) for a wrong email or password; "suspended" only after the right password; hashes with old scrypt parameters are re-hashed on login (`needsRehash`). At most 2 scrypt runs at once (~128 MiB each); others queue. Registration creates `owner` accounts, or agent registrations pending approval (§3); supervisors are created only by the super_admin. Email verification, password reset and new-device login notices arrive in milestone 15 (§20).
- **CSRF:** SameSite=Lax cookies + origin check on every POST/PUT/PATCH/DELETE (API and page actions): `Origin`, else `Sec-Fetch-Site: same-origin`, else `Referer` must match `PUBLIC_BASE_URL` (plus `localhost`/`127.0.0.1` in development); requests with none of them are refused (403). Logout is POST only. `?next=` redirects accept only same-site paths.
- Role middleware on every protected API route (`requireAuth`, `requireRole`); equivalent checks in loaders/actions (`requireUser`, `requireRole` in `app/kernel/utils/auth.server.ts`). Pages receive only `{ id, name, role }` of the signed-in user.
- **Scope checks:** every supervisor query is filtered server-side to their scope (`supervisor_scopes`, descendants included); an out-of-scope id is a 404. Scope filtering lives in services, never only in the UI.
- Zod validation on every endpoint, loader input, and action.
- Rate limits (in memory, one process): 100 req/min general (`/api/v1`, including listings and area calls), 5 req/min auth (login + register, API and page forms combined), 60 req/min on `/api/v1/map/points` per IP (its own limit, not counted in the general one; milestone 4 decision); 120 req/min on `/api/v1/areas/suggest` per IP (location autocomplete; its own limit, milestone 4b); 120 req/min on `/api/v1/areas/at` per IP (the map's address path, once per move; its own limit); plus 10 failed logins per email per 15 min; photo uploads 30/min per user; listing submissions `SUBMISSIONS_PER_DAY` per user per rolling 24 h (default 10, counted in the database so restarts do not reset it). 429 with `Retry-After`. Behind Caddy, Express trusts the loopback proxy for the client IP.
- Parameterized SQL only. Uploads: MIME sniffing (not extension), images only, 10 MB max, re-encoded by sharp (strips EXIF incl. GPS).
- AES-256-GCM for phones and buyers' contact details (owner, user, supervisor-recorded caller and enquiry phones); private files (agent documents, payment proofs, deal evidence, financing documents [P2]) are never served from public `/uploads`; key only from env; never logged.
- **Private files (milestone 7c):** stored under `PRIVATE_UPLOAD_DIR` (outside `UPLOAD_DIR`, checked at startup), **encrypted at rest** with AES-256-GCM (`ENCRYPTION_KEY`), with server-generated keys (never the uploaded name). They are never served by a URL: an authorized, audited endpoint reads them (`private, no-store`, `nosniff`, a sandboxing CSP; PDFs as downloads only).
- Back-office actions, real-phone and contact views, exact-location shares and failed logins go to the append-only `audit_log` (§9).
- Seed credentials are **development only**; seed script refuses to run when `NODE_ENV=production`.
- **Feature flags never control security** (§32): `DEV_QUICK_LOGIN` and any similar switch stay environment-only, with their startup guards.
- **Incoming provider callbacks** (payments §34, WhatsApp §33.3, Meta §30.2) are accepted only with a verified signature, are idempotent (unique provider event id) and are outside `/api/v1`, its CSRF check and its rate limits; each has its own limit.
- **Fair-use limits** (in the database where they must survive restarts): natural-language search 30 a day per visitor on queries that reach the LLM layer (§36), the listing assistant per lister per day (§37.3), the AI advisor per subscription (§37.2), alerts and WhatsApp messages per user (§33).
- **One-time passwords (milestone 7a):** supervisor accounts are created (and their passwords reset) by the super_admin with a server-generated one-time password, shown once in that response and never stored in plain text, logged or audited (the audit entry is `password_issued`). It sets `users.must_change_password`: until the user picks their own password, pages redirect to `/:lang/account/password`, other page form submissions and every API route except `/auth/password`, `/auth/me`, `/auth/refresh`, `/auth/logout` and `/health` return 403 `password_change_required`. A reset revokes the user's sessions.
- **Session revocation (milestone 7a):** any change to a user's role or status, or to a supervisor profile's `is_active`, revokes all of that user's refresh-token families in the same transaction (database triggers, so every code path is covered).
- **Append-only tables:** `audit_log` and `status_history` triggers reject UPDATE, DELETE and TRUNCATE; there is no bypass in the schema. The dev seed and database tests clean them with `session_replication_role = replica` (superuser only, `server/kernel/db/devTruncate.ts`); the **production application role must not be a superuser** (milestone 16).

---

## 14. UI / design

**Source of truth:** the approved redesign in `docs/design/2026-12-redesign/` (approved 2026-12-06): the **Aqarest** logo, and every screen design (`screens/*.html`; the design-system text and the logo rules are in its `README.md`). UI-0 applied the tokens, the logo and the name. The layouts come with UI-1 to UI-4 (§14.10), after M-arch.
**Palette and discovery page (2026-12-15):** the **warm direction** replaces Direction B "Petrol & Mist" site-wide: a milky white canvas, deep Aqarest blue, a restrained clay accent, a white header and the discovery map page (hero, quick filters, map and results together, §14.12). The token names and roles are unchanged; their values are in §14.2.

### 14.1 Name and brand
- **The platform is "Aqarest".** It is written in Latin letters in both the Arabic and the English UI and is never transliterated (no عقارست). Always "Aqarest": never "AQAREST", "AqarEst" or the old "AQAR" / "عقار" as the name.
- **In Arabic text the word is isolated:** `<Brand />` (or `<bdi>`) in React, and U+2068 … U+2069 in i18n strings. In plain-text channels (email, WhatsApp, SMS-like) the isolates are used only where they render safely; otherwise the plain word.
- **`BRAND_NAME = "Aqarest"`** (`app/kernel/shared/brand.ts`) is used instead of literals wherever practical. Page titles and the web manifest use it (i18n `app.name`).
- **What does not change:**
  - the legal operator **"شركة الذكاء العقاري – Aqar Intelligence"** (i18n `brand.company`, the legal settings §2.1). Where the terms name the operator, the company stays, e.g. «منصة Aqarest المملوكة لشركة الذكاء العقاري»;
  - internal identifiers (the `--aqar-*` CSS prefix, module, table and column names, env vars, package and repository names, cookies, API paths);
  - the domain `aqarest.com`.
- **The generic Arabic word عقار / عقارات ("property")** stays in normal text.
- **The check:** `app/kernel/i18n/brandName.test.ts` fails on the old name, the wrong spellings, a transliteration or a missing isolate in the locale files. Its allowlist is documented there.

### 14.2 Themes and tokens
- **Light theme by default**, dark mode via the header toggle (cookie `theme`); mobile-first, 360–1440 px.
- **Tokens:** `app/app.css`, prefix `--aqar-*`, `:root, .light` and `.dark`, exposed to Tailwind through `@theme inline`. The design file uses unprefixed names and `[data-theme="dark"]` and is mapped, not copied. Components use the Tailwind tokens, never hex values.

  | Token | Light | Dark | Use |
  |---|---|---|---|
  | `background` | `#F7F6F2` | `#171C1F` | page |
  | `surface` | `#FFFFFF` | `#22292C` | panels, bars |
  | `card` | `#FFFFFF` | `#293235` | cards, inputs on surfaces |
  | `border` | `#E2DED6` | `#3A4548` | decorative dividers and card edges only |
  | `foreground` | `#202326` | `#F3F1EC` | text, **prices** |
  | `muted` | `#62676A` | `#B6BEBD` | secondary text |
  | `primary` / `primary-hover` | `#174F70` / `#103C57` | `#6FA7BF` / `#8BBBD0` | primary actions, sale |
  | `on-primary` | `#FFFFFF` | `#171C1F` | text on primary, success, error |
  | `primary-text` | = `primary` | = `primary` | brand colour as text and links |
  | `secondary` / `secondary-hover` | `#3556C7` / `#2644A3` | `#8FA6F2` / `#AABBF6` | rent |
  | `on-secondary` | `#FFFFFF` | `#0B1233` | text on secondary |
  | `accent` / `accent-hover` | `#F2A93B` / `#E39A28` | `#F2A93B` / `#F6BB5C` | exchange, the logo dot, the unread count |
  | `on-accent` | `#1B1300` | `#1B1300` | ink on amber |
  | `header` / `on-header` | `#FFFFFF` / `#202326` | `#22292C` / `#F3F1EC` | the top bar (white, with a bottom border) |
  | `success` | `#26735B` | `#77B79B` | status |
  | `error` = `error-text` | `#B3261E` | `#FF8A80` | errors (fill and text) |
  | `warning` | `#8A5A00` | `#F2B24A` | warning text and icons (on `accent-tint`) |
  | `input-border` | `#66737E` | `#7D8B96` | input, select and checkbox borders |
  | `ring` | `#B96543` | `#D49573` | focus rings (clay) |
  | `primary-tint`, `secondary-tint`, `accent-tint`, `success-tint` | `#EEF3F3`, `#E7ECFB`, `#FCEFD4`, `#E5F0EA` | `#29383B`, `#1C2447`, `#33260C`, `#12301F` | selected chips, badges, notes |
  | `ink` | `#202326` | `#171C1F` | outlines on amber (exchange pins) |
  | `cluster` / `on-cluster` | `#174F70` / `#FFFFFF` | `#DCE8EE` / `#171C1F` | map clusters (neutral) |
  | `map-land`, `map-road`, `map-casing`, `map-label` | `#F0EEE8`, `#FFFFFF`, `#D9D5CB`, `#70766F` | `#121B21`, `#1D2A33`, `#0C1317`, `#A9B6BF` | the custom basemap (UI-2) |
  | `map-water` / `map-green` | `#CCE2EC` / `#DDEADB` | `#14283A` / `#172A21` | basemap tints |
  | `sk1` / `sk2` | `#EEEAE4` / `#F8F6F2` | `#1F2B33` / `#27353F` | skeleton shimmer stops |
  | `type-sale` / `type-rent` / `type-exchange` | aliases of `primary` / `secondary` / `accent` | | listing types (`--color-sale/rent/exchange` use them) |
  | `pin-outline` | `#FFFFFF` | `#FFFFFF` | the 2 px edge of sale and rent pins |
  | `surface-sunken` | `#F2F0EB` | `#293235` | the segmented control's track |
  | `clay` | `#B96543` | `#D49573` | the warm accent: the hero eyebrow dot, focus; never body text |
  | `hero` / `on-hero` | `#253840` / `#FFFFFF` | same | the discovery hero (its photo is dark in both themes) |

- **Shadows:** `shadow-sm` `0 1px 2px rgba(16,32,43,.07)` (resting cards, the favourite button), `shadow-md` `0 4px 14px rgba(16,32,43,.10)` (hover, map controls, the preview card) and `shadow-lg` `0 14px 34px rgba(16,32,43,.18)` (modals, popovers, the bottom sheet). Dark: `.4` / `.45` / `.6` black.
- **Type scale** (IBM Plex Sans Arabic and IBM Plex Sans, 400–700, self-hosted via `@fontsource`, OFL):

  | Token | Size / line | Weight | Use |
  |---|---|---|---|
  | display | 32 / 40 | 700 | hero headings, empty states |
  | h1 | 28 / 38 (Arabic 28 / 40) | 700 | page title |
  | h2 | 20 / 28 | 600 | section titles |
  | h3 | 17 / 26 | 600 | card and panel titles |
  | price-lg | 36 / 44 | 700 | listing price |
  | price | 21 / 28 | 700 | card price |
  | body | 15 / 24 (Arabic long text 16 / 28) | 400 | default text |
  | small | 13 / 20 | 400–500 | meta, helper text, table cells |
  | caption | 12 / 16 | 500–600 | badges, pin labels; never below 12 |

  Western digits everywhere, `tabular-nums` on prices, counts and tables. Arabic: about 8 % more line height, no letter-spacing, italics or uppercase. Section titles 600, so weight is kept for prices.
- **Spacing:** 4 px base: `2, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64`. Component padding 12–16, card gap 10–12, section gap 20–24, page gutters 24 (16 on mobile).
- **Radii:** xs 6 (tags, checkbox), sm 10 (small buttons and inputs), md 12 (buttons, inputs, images), lg 16 (cards, panels, the preview card), xl 22 (bottom sheet, modals), full (chips, pills, sale pins).

### 14.3 Components
- **Buttons:** heights 36 / 44 / 52; on mobile never below 44. **One primary per view**; the header's "أضف عقارك / List your property" is a primary (blue) button. Amber (`accent`) is no longer a page button (only the kit page shows the variant). Hover darkens to `*-hover`; active presses 1 px; focus shows `ring`; loading replaces the label with a 16 px spinner and keeps the width.
- **Chips and the segmented control:** a selected chip shows a **check and a tint**, so it never relies on colour. The chip border is decorative, because the text identifies the chip. A filter chip with a value shows it ("3+ beds") and opens a popover.
- **Inputs:** 46 px, radius 12, 1.5 px `input-border`. Focus: `ring` border plus a 3 px halo at 28 %. Error: `error` border, an icon and a text message. Numeric fields: unit suffix, tabular figures, LTR digits inside RTL.
- **Badges and status:** a type tag always has an icon and a label. The price indicator always has an icon, text and the 3-bar confidence glyph. Status is a dot plus text, never colour alone.
- **Property card** (built in UI-1c): horizontal, 150 px image, 10 px padding, radius 16, **one fixed size (170 px high) for every listing**. It shows:
  - the price (21 / 700, `foreground`);
  - a one-line title;
  - the location;
  - three facts;
  - one footer row with at most two badges.

  On hover the border goes to `input-border` with `shadow-md`, and the matching pin pulses. When selected, a 1 px primary border.
- **Skeletons:** the card layout with a 1.4 s linear shimmer between `sk1` and `sk2`; off under `prefers-reduced-motion`.
- **Menu** (phone header): one icon button opening a panel of 44 px rows (links and actions); a disclosure, not an ARIA `menu` (Tab moves through it); closes on Escape (focus back to the button), outside click, focus leaving and navigation. An action that submits a form (log out, theme) does not close it itself.
- **Bottom sheet** (mobile map):
  - radius 22 at the top, with a grab handle;
  - three snap points: **peek 96 px** (count and sort), **half 352 px** (two cards) and **full** (list only, map hidden);
  - a 280 ms spring with at most 4 % overshoot;
  - the content scrolls only at full; at peek and half, dragging moves the sheet.
  - **UI-2b (built):** `app/modules/search/components/BottomSheet.tsx` (`SHEET_PEEK_PX`, `SHEET_HALF_PX`, `snapAfterDrag`: a drag of 40 px or more moves one snap point; tapping the handle cycles them). At full only the handle drags, so the list can scroll. `prefers-reduced-motion` turns the spring off.
- **Pins:**
  - **sale** = a solid pill in `type-sale` with a house glyph;
  - **rent** = an outlined box (card fill, 2 px `type-rent` outline, radius 8) with a key glyph;
  - **exchange** = an amber hexagon with an **`ink` outline** and a swap glyph.
  - **building with mixed listing types** (§5.2) = a square-cornered box (card fill, 2 px `foreground` outline, radius 2) with a building glyph; buildings of one type take that type's shape with a building glyph.
  - **Pin labels:** the compact price ("119K"). The selected pin is 1.15× with a 4 px `ring` halo, always on top. Visited pins fade to 72 %.
  - **Prices are always ink (`foreground`)**, never coloured.
  - **UI-0** applied only the token parts: the type colours, the ink outline on amber and the label colours. The shapes and glyphs come with UI-2.
  - **UI-2a (built):** the shapes and glyphs (`app/kernel/components/map/pins.ts`, an image per direction with the glyph at the inline start), the selected pin 1.15× with the halo, visited pins at 72 % (listings opened on the map, kept in localStorage only), dots per type below zoom 13 and about 40 labelled pins from zoom 13 (a point inside a cluster never takes a slot), chosen by distance from the centre only (`app/modules/search/components/pinLabels.ts`). The rent pin's label is ink, not the rent colour of the design mock-up.
- **Clusters:** **neutral** `cluster` discs with an `on-cluster` count and a two-step halo; never a type colour. Sizes 36 / 44 / 58 px (< 10, < 50, 50+). From zoom 15 nothing is clustered; from zoom 13 the points drawn on their own take price pins, about 40 at most, and the rest collapse to dots.
- **Icons:** `lucide-react` (ISC) only:
  - 1.75 px stroke; 16 px inline, 18 px on buttons, 24 px in navigation;
  - always paired with text, except map controls and close;
  - fixed listing-type glyphs: house, key, swap arrows;
  - only directional icons mirror in RTL; phone, heart and search do not;
  - no emoji and no filled-colour icons.
- **Motion:**
  - hover card → pin lifts 8 % with a halo, and the reverse, 120 ms ease-out;
  - pin select → the card scrolls into view and the pin scales over 160 ms;
  - a 2 px progress line under the filter bar while the map loads;
  - the price-indicator marker animates once (400 ms);
  - nothing loops;
  - **all motion is off under `prefers-reduced-motion`** (a global CSS rule; MapLibre skips its animations itself).
- **Densities:** comfortable (public: 10 px card padding, 12 px gaps) and compact (back office: 52 px rows, 40 px as an option).
- **Footer** (all pages except the full-screen map): the operating company and links; the legal details come from the page country's legal settings (§2.1, from milestone 7g).
- **Loading skeletons, empty states and error states** as designed (`State-Empty-AR`, `State-Error-AR`).

### 14.4 Neutrality
- **No ribbons, stars, gold, glows or larger cards for any listing.** No "featured" styling and no paid ranking: no package, subscription or entitlement changes search ranking, pin prominence or visibility (§38.5).
- **The verified badge is identical for every reviewed listing**, so it can never read as a paid upgrade.
- **Listing types are told apart by shape, icon and label**, with colour as a third cue.
- **Featured listings: removed (neutrality PR).** The `is_featured` flag, its ordering of the map points, the pins drawn on top, the amber pin ring and the "مميّز / Featured" badge are gone (migration `20261209000100_drop_featured`).

### 14.5 Accessibility
- WCAG AA:
  - text ≥ 4.5:1 on `background`, `surface` and `card`, and every `on-*` on its fill;
  - **input borders and focus rings ≥ 3:1**;
  - **type is never shown by colour alone**;
  - **amber is never text**, and map pins that use amber carry an `ink` outline.
- `app/theme.contrast.test.ts` checks every pair in both themes:
  - foreground, muted, primary-text, error-text and warning on the three surfaces;
  - each `on-*` on its fill (primary, secondary, accent, header, cluster, success, error, the type aliases);
  - foreground on the tints;
  - `input-border` and `ring` on card and background.
- Full RTL by logical properties (`inline-start` / `inline-end`, the ESLint rule `aqar/no-physical-direction`). Map geometry is never mirrored, and digits stay Western. Every screen is checked in `/ar` and `/en`.

### 14.6 Logo (Aqarest)
- **The mark** is a map pin, a roof chevron (also the letter A) and an amber data point (`public/brand/aqarest-*.svg`, from the design package):
  - `aqarest-mark.svg` (on light);
  - `aqarest-mark-on-navy.svg` (on the navy header, both themes);
  - `aqarest-mark-dark-theme.svg` (on dark);
  - `aqarest-mark-mono-ink.svg` / `-mono-white.svg` (one colour: stamps, contracts, single-colour print; the dot takes the roof background);
  - `aqarest-favicon-16.svg` (16 px: no dot, roof stroke 5).
- **Wordmark:** "Aqar" (700) + "est" (400), IBM Plex Sans, letter-spacing −0.015em, `dir="ltr"` (`Wordmark` in `app/kernel/components/layout/Brand.tsx`). Beneath it "شركة الذكاء العقاري" (IBM Plex Sans Arabic 500), and "Real Estate Intelligence" in the stacked and full lockups.
- **Header lockup** (`HeaderLockup`): the mark on navy, the wordmark and the Arabic company name below, **no English descriptor line**. The mark alone below 28 px mark height; the phone header (360 px and up) is wide enough for the full lockup, so it always shows the wordmark.
- **Stacked lockup** (`StackedLockup`): centred; used on login, splash, print and social.
- **Colours:** navy `#154E75` (the pin on light; the header), amber `#F2A93B` (only ever the dot), white (the roof on navy), ink `#15202B` (the wordmark on light).
- **Clearspace and size:**
  - clearspace on every side: the height of the "A" (about 0.4 × mark height);
  - minimum mark 24 px;
  - minimum full lockup 140 px wide on screen, 28 mm in print.
- **Don't:**
  - recolour the pin (burgundy, red or gold) or the dot;
  - add gradients, shadows, glows or a gold edge;
  - stretch, rotate or outline the wordmark, or set it in another typeface;
  - put the Arabic company line above or beside the wordmark (it sits below, right-aligned when used alone in RTL);
  - place the navy pin on mid-blue or teal (use the white version).
- **Icons:**
  - `favicon.ico` (16 from the 16 px variant, 32 and 48 from the mark), `apple-touch-icon.png` (180, on `background`), `icon-192.png` and `icon-512.png`, and `site.webmanifest` (name "Aqarest", theme colour `#154E75`);
  - all generated by `npm run icons` (`scripts/generate-icons.ts`, sharp) and committed;
  - `<meta name="theme-color">` follows the header per theme: `#154E75` light, `#0D2434` dark.

### 14.7 Header
**The warm direction (2026-12-15):** a white bar (`header`, `on-header`) with a bottom border, 60 px on mobile and 74 px from `md`, gutters 16 / 24, `z-40` (its menu panel must stay above the map's overlays).
- **From md:** the lockup (the blue mark, the wordmark in `primary-text`, the Arabic company name below in `muted`), the selected country, the navigation ("اكتشاف العقارات / Explore homes" — only live pages are listed), then sign in, the theme switch, the **globe language switch** (an icon only; its label names the other language) and **"أضف عقارك / List your property"** (primary).
- **The country:** on pages that load the live markets (the map page's `activeCountries`, read by `useActiveCountries()`), a select that opens the chosen country's map; elsewhere the current country as a label.
- **Below md (phones, 360 px and up):** the full lockup and the country together at the start; at the far end the notifications bell (signed in only) and **one menu button** (`HeaderMenu`, the `Menu` primitive, an `onHeader` icon button, 44 px). **The menu** holds, in order: who is signed in; Explore homes; "List your property" (listers and visitors); the back office (staff); the office / become-an-agent link (owners and agents); the globe language switch and the theme switch; log in or log out. It is a disclosure (`aria-expanded`, `aria-controls`); Escape, a click outside, focus leaving it and any navigation close it, and Escape returns focus to the button.
- The phone bottom nav is gone: the map page is a scrolling page with the footer.
- **The staging strip** (staging only, docs/deploy/staging.md): 24 px, full width, in the normal flow **above** the header, never over it. The body sets `--aqar-banner-h: 1.5rem` on staging, and the layouts that fill the viewport (the page shell, the error page) subtract it.

### 14.8 Map
- **Today:** the OpenFreeMap basemap follows the theme (`positron` light, `dark` dark), with water tinted `map-water` and parks `map-green`. Pins are callouts in the type colour with a white 2 px outline (exchange: `ink`) and a soft shadow. Clusters are neutral (`cluster`, `on-cluster`). Selected, hovered and drawn areas use a 2 px `primary` outline with an 8 % fill.
- **UI-2** replaces this with a custom MapLibre style built from the `map-*` tokens on OpenFreeMap tiles, and the pin shapes of §14.3. **Built in UI-2a:** `transformStyle(locale, basemapPalette())` redraws the basemap layers in the tokens by source layer (all maps).

### 14.9 Listing cards
- **Before UI-1c:** cards were vertical, in two columns:
  - `card` surface, `rounded-xl`, `shadow-card` (= `shadow-sm`), lifting on hover;
  - the image on top (4:3; without a photo, a gradient in the type's colour with the type's icon);
  - **the price bold in `foreground`**;
  - a type badge and key facts as icons with numbers;
  - highlighted together with their pin.
- **UI-1c (built)** replaced this with the horizontal card of §14.3: one column in the list, the same card in the mobile sheet, the pin's mini card and the listing page's similar listings. The old vertical card is gone.

### 14.10 Redesign phases UI-1 … UI-4 (after M-arch, before 7g)
Implemented **after M-arch, before 7g**, one PR per phase. Each PR has before/after screenshots and the usual checks.
- **UI-1 Shell and primitives:**
  - the header;
  - buttons 36 / 44 / 52 (one primary per view; accent only for "Add listing");
  - chips with check + tint, and the segmented control;
  - inputs (46 px, radius 12, 1.5 px `input-border`, `ring` + 3 px halo, error with icon + text);
  - badges and status (dot + text);
  - the horizontal property card (150 px image, radius 16, price 21/700 in ink, at most 2 footer badges);
  - skeletons (1.4 s shimmer);
  - spacing, radii and shadows;
  - the comfortable (public) and compact (back office) densities;
  - lucide 1.75, mirroring only directional icons in RTL;
  - logical properties and reduced motion;
  - **the white-space rule** (§14.11).
- **UI-2 Map, desktop and mobile:**
  - **Filters and list:** a one-row filter bar (type, price, beds, category + "More filters"); the list pane at 468 px with horizontal cards.
  - **Pins and clusters:** the new pin shapes with a compact price label (119K); the selected pin 1.15× with a ring halo and always on top; visited pins at 72 %; neutral clusters at 36 / 44 / 58 px; price pins from zoom 13; about 40 labelled pins at most, the rest dots.
  - **Map interactions:** one preview card instead of popups; card ↔ pin hover sync (120 ms); draw-area and "search as I move" in one centred pill; the legend collapsed; the province as a breadcrumb; "No paid ranking" as one calm line; a 2 px progress line.
  - **Mobile:** the bottom sheet (peek 96, half 352, full; 280 ms spring).
  - **States and basemap:** empty and error states as designed; a custom MapLibre style from the `map-*` tokens on OpenFreeMap tiles.
  - **Buildings** (§4.3, §5.2): restyle the building pin, the building preview and the building card to the design (built functionally with the buildings change).
  - **From the market review** (§5.7): **save search** (entry point; hidden until milestone 8); the **"How we order" page**; **day headers** under the newest sort; **price-per-m² and price-change filters**; the **expand-map button**; the **layers control**; **zoom-dependent dots**; the **closed-prices tab** (hidden until milestone 12b).
  - **UI-2 is split into three PRs:** **2a (built)** pins, clusters, dots and the custom basemap; **2b (built)** the filter bar (search, a type control, price / bedrooms / category panels, "More filters" with a count), the preview card at every width, "Search as I move" as a switch in one pill with Draw area, the legend, the mobile sheet, the states (a progress line while loading, the empty-map card with "Expand the map", the list's error card with Retry, the empty list with one Remove per filter, a notice when the basemap tiles fail) and the building preview restyle; **2c (built)** the market-review items: the price-per-m² (`ppm2Min`/`ppm2Max`) and price-change (`pc=reduced`, `pcDays`) filters with the "Price reduced" line on cards (from `price_history` through the listings read builder `latestPriceChangeSql`), day headers under "newest" (the country's time zone), the "How we order" page (`/:lang/how-we-order`, linked from the map's note and the footer) and the expand-map button (a browser preference). Save search, the closed-prices tab and the layers control are built and hidden: the first two behind their flags `alerts` and `closed_prices` (`app/modules/search/notYet.ts` names them; off everywhere until milestones 8 and 12b mark them built, §32.4), the layers control while `MAP_LAYERS` has one entry (12d adds the heat maps). The zoom-dependent dots came with 2a.
- **UI-3 Listing, wizard and login:**
  - the price indicator (icon + text + 3-bar confidence; the marker animates once);
  - the "زارها مندوب Aqarest / Visited by an Aqarest supervisor" badge (§22.4);
  - the test quick-login list styled as designed. It stays impossible in production: the gates and `check:client` remain.
  - **From the market review** (§10, §4.1, §4.4): the **photo counter**, the **floor-plan tab** (with the optional floor-plan upload in the wizard), **report an error** (with its table and the supervisor's queue), **area links**, and the slot for **tenure and service charge** (the fields themselves come with 7g) and the **watch listing** button (hidden until milestone 8).
  - **UI-3 (built):** the listing page on the design's cards (price card at price-lg, icon tiles, gallery full width); the photo counter; floor plans in `property_images` (`kind`, own order 0–2) with the Photos / Floor plans switch and the optional upload on the wizard's photos step (part of the listing-intake wizard, flag `listing_intake`); `listing_reports` with `POST /api/v1/listings/:id/reports`, the queue `/:lang/backoffice/reports` and handling with status history and audit, behind the `listing_reports` flag (on in development only); breadcrumb parts link to the map with `area=`; the price indicator, the visit badge and Watch listing built but hidden behind their flags `price_indicator`, `visited_badge` and `alerts` (`app/modules/listings/notYet.ts`; off until 12b, 9 and 8 mark them built) (shown with sample values on `/:lang/dev/listing-ui`, outside production builds); the tenure and service-charge slot in the features grid; the quick-login list styled as designed.
- **UI-4 Back-office queue:** compact density (52 px rows, 40 px as an option) and calm status styling.
  - **UI-4 (built):** the review queues, My open listings and the reports queue are tables (sticky muted header, hairline rows, surface hover) with 52 px rows by default and 40 px with "Compact rows" — a browser preference in the `bo_density` cookie read by the back-office shell, never in the URL (`app/kernel/components/backoffice/density.tsx`). The review screen's history uses the same rows. `StatusBadge` keeps its words but is a calm outline pill whose dot alone carries the tone (`StatusDot pill`, `LISTING_STATUS_TONE`); no solid status fills. A row's first review flag shows its text, the rest show as icons with the text as tooltip and for screen readers. No query, filter, scope or payload changed.
- **Constraints for every phase:**
  - no `.env` or secrets committed;
  - free products only;
  - no paid ranking and no "featured", "promoted", "boosted" or "sponsored" state or styling;
  - Western digits;
  - full RTL / LTR;
  - the light theme by default.

- **UI-1 is split into four PRs:** 1a primitives, 1b shell (header, footer, nav), 1c the horizontal property card (with the building card at the same size and a badge with the unit count only, and the desktop list pane at about 468 px), 1d the screens move onto the primitives and the compact density.
  - **UI-1a (built):** the primitives live in `app/kernel/components/ui/` (`Button`, `Chip` / `Segmented`, `Badge` / `StatusDot`, `Skeleton`, `TextField`; their classes in `classes.ts`) and are exported from `~/kernel`. A `sm` button is 44 px on mobile and 36 px from `md`. The radii of §14.2 are the new utilities `rounded-aq-xs/sm/md/lg/xl` (the existing `rounded-*` sizes are unchanged). The shimmer is `.aqar-skeleton` in `app.css` (reversed in RTL, off under reduced motion).
  - **UI-1b (built):** the shell is restyled on the primitives and tokens only (contents and links unchanged). Header 56 px on mobile, 64 px from `md`; gutters 16 px (`px-4`), 24 px from `md`; header controls are 44 px on mobile and 36 px from `md` (`HEADER_TEXT_CONTROL` / `HEADER_ICON_CONTROL`); the Add-listing link is the only amber control in the shell. The bottom nav uses lucide icons (`navItemClasses`), 56 px, `aria-current` on the active item. `useOnMap()` (`~/kernel`) is the one way to ask whether the map page is showing; it matches the real route id (`modules/search/routes/map`) — the earlier `routes/map` check never matched, so the footer showed on the map and the phone header kept its Add/login controls there. The map page stays full height.
  - **UI-1c (built):** `propertyCardClasses` and the `CARD_*` parts in `app/kernel/components/ui/classes.ts` are the only source of the card's size and text styles; `ListingCard`, `BuildingCard` and `PropertyCardSkeleton` (`~/kernel`) all use them, so every card is 170 px high with a 150 px image, radius 16, price `text-price` (21 px / 700, ink). Footer: at most two badges (listing type with its icon; property type). Hover: `input-border` border + `shadow-md`; selected (its pin hovered or selected): a 1 px `primary` border; no scale-up, ribbon, gold or glow (guard test `propertyCard.test.ts`). The building card is the same card with the stack layer and a footer badge of the unit count only. The desktop list pane is 468 px (`lg:grid-cols-[29.25rem_minmax(0,1fr)]`), one column. A page stays 20 cards (about 3.6 screens at 182 px a card with the gap; the mobile sheet at half shows one and a half). While the first list loads, four `PropertyCardSkeleton`s show.
  - **UI-1d is three PRs (by area).** **UI-1d-i (built): the public screens** — the filter panel, search bar, "Near me", map controls, results list, building card, the listing page (save, share, call, gallery arrows) — now use the primitives: `Chip` for every filter choice, `Button` (new `pill` shape; new `success` variant for WhatsApp only), `IconButton` (44 px on mobile / 36 px from md; `xs` 24 px only inside a chip or pill; tones `default`, `onPrimary`, `onImage`), `TextButton` (text-link look), and the compact field classes `selectClasses` / `inputClasses(…, "sm" | "pill")` (44 px on mobile, 36 / 40 px from md). The mobile type chips are `Chip`s too, so a selected chip shows its check there as well. Lint: `aqar/no-raw-button` is an **error** in `app/modules/search`, `app/modules/listings/components/listing`, `app/modules/listings/routes/listing.tsx` and `app/modules/content` — a `<button>` with `className`/`style` is rejected; the two documented exceptions (the bottom sheet's drag handle and the gallery's photo-thumbnail tabs) carry an `eslint-disable-next-line … -- reason`. **UI-1d-ii:** the listing wizard and the account pages (the rule extends to them). **UI-1d-iii:** the back office (compact density, size only; the queue redesign is UI-4) and `aqar/spacing-scale` from a warning to an error.
  - **UI-1d-ii (built): the listing wizard and the account area** (all steps, photo upload, location, review/submit, the draft list, the price-proposal page, notifications, the agent forms, login/register/password) use the primitives. The wizard's text inputs, selects and textareas are `inputClasses` (`field`, `selectField`, `textareaField`, `fieldClasses(invalid)` in `form/types.ts`; textareas grow with their rows); Back / Next / Continue / Submit / Add photos / Accept / Decline are `Button`; photo move arrows are `IconButton`; Delete draft, Delete photo and "Fix — step" are `TextButton` (tone `danger` is new); the amenity and language choices are chip-styled (`chipClasses` / `Chip`, selected = tint + check) and the type step's radio cards are `optionCardClasses` (new: min 44 px, selected = tint + check + border, no solid-primary fill). Radio/checkbox inputs, field ids, names, validation messages, error codes and the draft autosave are unchanged. `aqar/no-raw-button` is now an error for all of `app/modules/listings`, `identity`, `search`, `content`, the organizations components and account routes, the moderation account routes and the account notifications page. Documented exceptions (each with a reason in an `eslint-disable-next-line`): the bottom sheet's drag handle, the gallery's photo-thumbnail tabs, the wizard's step tiles, and the development-only quick-login cards. **Still to come in UI-1d-iii:** the back office and `aqar/spacing-scale` as an error.
  - **UI-1d-iii (built): the back office** (queues, review, agent review, supervisors, availability, settings, staff edit) uses the primitives in the compact density: `Button` / `buttonClasses` `sm` (44 px on mobile, 36 px from md), `Chip` for tabs, `TextButton`, `TextField compact`, `selectClasses` / `inputClasses`. `aqar/no-raw-button` is an error there too.
  - **UI kit page:** `/:lang/dev/ui` shows every primitive in light and dark, RTL and LTR. It exists only outside production builds (`app/routes.ts`); `npm run check:client` fails if it is in the production build.
  - **Spacing lint:** `aqar/spacing-scale` (`eslint-rules/spacing-scale.ts`) warns on arbitrary pixel values in spacing utilities (`p-[13px]`); it is an error since UI-1d-iii (no violations were left).

### 14.11 The white-space rule (UI-1)
- **Space is part of the design, not leftover.** Every gap comes from the spacing scale of §14.2 (4 px base: 2, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64); no ad-hoc pixel values.
- **Cards and rows breathe:** the §14.2 values are the minimum (card gap 10–12, component padding 12–16, section gap 20–24, page gutters 24 / 16 on mobile), never tightened to fit more on screen; a filter bar or toolbar never packs more than one row of controls on desktop.
- **One primary thing per view:** one primary button, one selected state, one emphasised figure per card (the price). Secondary information is lighter, never louder.
- **Dense screens are the exception, by role:** the back office uses the compact density of §14.10 deliberately; the public map and pages use the comfortable one.
- **Same space in both directions:** spacing uses logical properties only (CLAUDE.md rule 7), so `/ar` and `/en` have the same rhythm.

---

### 14.12 The discovery map page (the warm direction, 2026-12-15)
The map route (`/:lang/:country/map`) is a scrolling page; every search state stays in the URL (`useMapUrlState`); the server and the API only gained the bedrooms sort.
- **Hero:** from `md` the photograph (`/images/hero-aqarest.webp`) fills the width (`object-fit: cover`, no blurred fill) under a scrim from the text side; 320–350 px tall on tablets, 330–390 px on desktops. Below `md` there is no photograph: the heading, search and filters sit on the page background. The eyebrow and the sentence name the **selected country** (i18n `discover.*` with `countries.<slug>`), so the header's country switch changes them.
- **Discovery bar** (`DiscoveryBar`): the transaction (All / Buy / Rent / Exchange → `type`), the budget (quick ranges per currency, rent ranges when the type is rent → `minPrice` / `maxPrice`; a range set elsewhere shows as "custom"), the property group (`g`), "N or more" bedrooms (`beds`), and "More filters" (the full filter panel in a dialog: bathrooms, size, amenities incl. furnished, age, area, the exact price range). Helpers and tests: `app/modules/search/discoveryFilters.ts`.
- **Active filters:** every narrowing filter as a removable chip, with "Reset all" (`clearAllFilters`).
- **Map and results together:** from `md` side by side in a grid laid out left to right in both languages (the map on the left, columns `2fr 1fr`); the map and the results panel are the same height, `calc(100vh − header − 32 px)`, at least 640 px, extending below the hero, and the list scrolls inside its panel (the page does not grow with it); below `md` the map first (45 vh, 272–384 px) and the list below it, with nothing over the map but its own controls.
- **Map controls:** one **control rail** on the map's left edge in both languages (top left, laid out left to right), icon-only 40 × 40 buttons with accessible names, in two groups: **[zoom in, zoom out]** (our own buttons, not MapLibre's) then **[near me, layers, full screen, map guide]**. "Near me" is an icon (pressed while on, with the radius and clear in a small pill beside it); the **layers control** (`LayersControl`: area outlines and names, and **prices on the pins** — off, every listing is a dot) and the **map guide** (the legend, "دليل الخريطة") open as popovers beside the rail; full screen is the **expand / collapse** preference from `md` (`ExpandMapToggle`: full width at the same height, the list below; `listCollapsed`) and the browser's full screen of the map card below `md` where it is offered. Up to 680 px: no zoom buttons (pinch), 44 × 44 targets, and the guide sits inside the layers popover. The toolbar strip above the map holds the area dropdowns, the draw, re-centre and "search as I move" tools at every width (§5.2; the address path heads the list); "Search this area" (and, for a text search limited to the view, "Search all of {country}") sits at the top centre just under the strip (§5.2). **Fits keep clear of the controls** (`overlayInsets.ts`): every fit (area, cluster, results, near me) pads the left by the rail's width plus its margin and the top by the "Search this area" pill's height even while it is hidden, so no pin or cluster lands under a control. Hovering or selecting a card highlights its pin and the reverse; a selected pin's card scrolls into view inside the panel only, and the pin's preview card shows at the map's bottom centre.
- **What it supersedes from UI-2 (§14.10):** the mobile bottom sheet (`BottomSheet`, the peek / half / full snaps) and the phone bottom nav are removed; the one-row filter bar (`FilterPanel layout="bar"`) gives way to the discovery bar, and the full panel (`layout="sheet"`, with the UI-2c price-per-m² and price-change filters) opens from "More filters" at every width; the list-head expand button and "Show list" give way to the map's expand / collapse. Kept from UI-2: the pins, dots and basemap, the preview cards, the progress line, the empty-map card, the legend, the calm neutrality line, day headers, and the hidden save-search and closed-prices items (`NOT_YET`).
- **Results header:** one row with the address path (country › governorate › city › area) at the inline start and the sort at the inline end (newest, price low → high, price high → low, **bedrooms** (`beds_desc`, most first), most viewed, price per m², best match with a text query), and the live count pill directly under it. There is no visible "Properties in <place>" heading (it repeated the path; screen readers still get it). The neutrality line ("every listing reviewed…, no paid ranking", with its "How we order" link) is the panel's fixed footer: one muted 12 px line with the shield icon, outside the scrolling list, so it never scrolls away or covers a card.

## 15. Folder structure and modules (milestone M-arch)

**Modular monolith:** one server and one database, split into modules with strict boundaries. The full plan, with today's dependency graph, the violations and the move order, is in **`docs/architecture/modules.md`** (M-arch, approved; the kernel is in place and the modules move one PR at a time).

- **Modules:**
  - identity;
  - geo (areas, boundaries, nearby places);
  - listings (taxonomy, wizard, images, identifiers/DLS);
  - search & map;
  - moderation & supervisors;
  - organizations & licences (agent registration, licences, organizations and their members, §3.1);
  - risk & compliance;
  - enquiries & viewings;
  - payments (invoices, the payment providers, packages and subscriptions, §34, §38);
  - deals & commission (offers, deals, commission rules, collections);
  - intelligence;
  - messaging & social;
  - public content (area pages, calculators, guides, terms).
- **Shared kernel:** db, auth/sessions, i18n, config/settings (incl. country activation and its readiness-check registry, §2.1), audit/status_history, area scope, feature flags, the entitlement service and feature catalog (§38), notification channels, files and crypto, design tokens/UI kit (including the map kit). The kernel imports no module.
- **Composition root:** server startup, API mounting, load context, domain-event wiring, `app/root.tsx`, `app/routes.ts`. It is the only code that imports every module.
- **Rules:**
  - Each module has one public entry: `server/modules/<name>/index.ts`; `app/modules/<name>/index.ts` (UI) and `shared.ts` (isomorphic; the only part the server may import from `app/`).
  - Other modules import only those entries.
  - A module reads and writes only its own tables (owner map `server/kernel/db/tableOwners.ts`). Other data goes through the owner's functions or read-only query builders. Writes always go through the owner.
  - Cycles are broken with ports (injected by the composition root) or in-process, same-transaction domain events.
  - The existing client/server guards apply per module.
- **Layout:**
  ```
  app/      root.tsx, routes.ts, kernel/, modules/<name>/{index.ts, shared.ts, routes/, components/, *.server.ts}
  server/   app/ (composition), kernel/ (incl. db/migrations — one Knex folder), modules/<name>/{index.ts, api.ts, services/, jobs/, tests}
  scripts/  e2e/ (Playwright core journeys)  data/  docs/
  ```
- **Enforcement:**
  - dependency-cruiser rules and the ESLint rule `aqar/table-ownership` in CI;
  - warnings until the last move, then errors;
  - the warning count may only go down.
- **Tests:**
  - 5–6 Playwright core journeys in CI (map search with pins/list agreement, listing page, submit wizard to pending, supervisor approve, login and the dev quick login, back-office queue);
  - each module's unit and DB tests runnable alone (`npm test -- --project <module>`, `npm run test:db -- --project <module>`).
- **Moves:** one module per PR, after the tooling PR and the kernel/composition PR: intelligence → organizations & licences (today's agents & licences) → geo → moderation & supervisors → listings (+ the deals skeleton) → search & map → identity → public content → enforcement as errors. No behaviour change in a move; all existing tests and the journeys pass unchanged.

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
# Company legal details: since milestone 7g in the database per country (`country_legal_settings`, §2.1), not env variables.
# Milestone 9b (§34): eFAWATEERcom biller credentials; names follow the provider's contract. Empty = mock provider (dev/tests).
PAYMENT_PROVIDER=mock    # mock | efawateercom
EFAWATEERCOM_BILLER_CODE=
EFAWATEERCOM_API_KEY=
EFAWATEERCOM_WEBHOOK_SECRET=
# Milestone 8 (§33.3): WhatsApp Business (Meta Cloud API); empty = mock provider. Off until the `whatsapp` flag is on.
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_ACCESS_TOKEN=
WHATSAPP_APP_SECRET=
# After launch (§37): optional LLM provider; empty = LLM features off whatever the flags say.
LLM_API_KEY=
```
The variables above for milestones 8, 9b and after launch are added to `.env.example` by the milestone that uses them.

---

## 17. Seed data (Jordan)

- Users: 1 super_admin; 2 supervisors with work mobiles (one scoped to Amman city, one to the other Jordanian governorates); 2 agents (1 company, verified) and 1 agent registration under review; 3 owners — dev passwords only.
- Boundaries: Jordan governorates; cities Amman, Irbid, Zarqa, Aqaba; all Amman neighbourhoods from OSM (§2.2), including Abdoun, Khalda, Sweifieh, Jubeiha, Dabouq, Tla' Al-Ali.
- Address settings: the address field catalog and Jordan's country settings (§2.3); a few listings with land-registry identifiers: one verified, two with the same full key written with different digits (duplicate warning), and two apartments in the same parcel (same-building hint).
- **Scenario listings** (kept for the tests and the demo cases): 40 published spread across those areas with realistic coordinates, mixed property type/listing type/price (JOD); 3 pending (one with an open `location_review` risk flag, §31); 2 sold; all approximate (public point 150–300 m from the pin).
- **Fixture listings** (`server/db/seeds/data/jo-listings.json`, built by `npm run seed:fixture -- <csv>` from a CSV kept outside the repo): about 106 listings in real areas (mostly west Amman) and about 84 synthetic ones in the other 11 governorates, roughly by population (Irbid, Zarqa, Balqa first; Tafilah last), around real towns with a realistic type mix (apartments in city centres, land and houses outside them, shops/offices, chalets and farms in the Jordan Valley, Dead Sea and Ajloun, apartments and chalets in Aqaba). A short list in code (`EXTRA_LISTINGS`) adds the property types the CSV has no rows for (townhouses, buildings, hotel apartments, rooms, clinics, showrooms, warehouses, hotels, factories), so the dev map shows every type of §4.1; penthouses and studios are apartments with style `roof` / `studio`, land gets a zoning by area tier, and types on their own plot get a land area. The fixture keeps only a kind, our admin-area path and image keywords — never source ids, URLs or ad text. Area names are matched with `aqar_normalize_ar` plus an alias table for transliteration variants and a few landmarks (the circles, Sports City); unmatched rows are skipped. Prices, sizes, rooms, floors, sale/rent/exchange mix and short Arabic/English titles and descriptions are generated deterministically, priced by area tier (west Amman > middle > east Amman > other cities > rural). Points are realistic: inside the neighbourhood cell when the area is one; for a governorate or a large city/district, around its main town (or the listing's town) — within ~2.5 km for apartments, studios, villas, houses, offices and shops, ~5 km for land, farms and chalets — clipped to the polygon (which excludes the Gulf of Aqaba and the Dead Sea); every listing goes through the normal pipeline (area from the pin, stored approximate point, encrypted phone, terms version and rate, supervisor assignment).
- **Photos (dev only):** downloaded at seed time, never committed or hotlinked — Pixabay API (`PIXABAY_API_KEY`, Pixabay Content License), else Openverse (CC0 / public domain only), else the local placeholders (offline, CI and tests: `SEED_PHOTOS=placeholder`). 3–6 photos for **every** listing (scenario listings included) by type and room — broader searches on Pixabay then Openverse when a listing has fewer than 3, placeholders only when offline — people and off-topic scenes filtered out by tags, no reuse on nearby listings while other photos remain, every photo through the normal upload pipeline (WebP, resized, EXIF stripped). Searches and downloads are cached in `.seed-cache/` (gitignored, with a credits file), so re-seeding does not download again; downloads run 4 at a time and API searches respect the rate limits. First seed with downloads: about 5 minutes; from the cache: about 10–30 s.
- **Test markets (opt-in, `SEED_MARKETS=KW,EG,DE`, off by default):** imports the placeholder boundaries of Kuwait, Egypt and/or Germany (§2.1) and adds **1,000 synthetic published listings per country** (`server/db/seeds/support/marketListings.ts`): the same text generator as the fixture listings, towns weighted by size (`data/boundaries/{country}/towns.json`), chalets only in resort towns, asking prices in the local currency per town tier (prime / mid / value, a Munich factor), monthly rents, no exchange listings in Germany, German homes smaller; photos reused from the Jordan seed listings of the same type; owners are the seeded `@aqar.test` accounts. The seed then switches those countries on **in the seeded database only**, without the readiness checklist (development and staging data; the seed refuses production), and switches off the test markets it was not asked for. Never set on staging without the owner's go-ahead.
- Contact numbers (fallback): 1 global, 1 country (JO), 1 for Amman city, 1 for Abdoun area, 1 property-specific. Published listings are assigned to the supervisor of their area.
- From the milestones that add them: sample enquiries, viewings, offers, a completed deal with a confirmed payment, and a cancellation request.

---

## 18. Phase 1 build order (one milestone per Claude Code session)

Done: 1–6, 4b, 7a (supervisor model), 7b (moderation), 7b-2 (supervisor availability), 7c (agent registration and office licences), the property taxonomy (§4.1), 7d (review tools and the DLS parcel), the staging server (below), **M-arch** (every module move and the CI architecture check; the remaining allow-listed violations come down per `docs/architecture/modules.md` §5.1), **UI-1 to UI-4** (the approved redesign, §14.10) and the warm discovery redesign (§14.12), **7g** (administration and country activation), **7h** (organizations, flat membership), **7e-risk** (listing risk flags), **12a** (reference deals from partner offices), **7f-flags** (the feature-flag registry `app/kernel/shared/featureFlags.ts` and its back-office screen, §32), the **listing intake wizard phases 1 and 2** (intake facts and the listing assistant, §7, §37.3), the **official statistics** tables, importer, approval screen and fetchers (§40.15), the **asking-price snapshots** (`listing_indicator_snapshots` with what exists today, §28.7) the test markets for Kuwait, Egypt and Germany (`SEED_MARKETS`, §17) and **OR-0a** (the `listings` table with the same ids, `listing_id` on the listing-level tables, the double write and its agreement check, §40.1a). See `docs/CHANGELOG.md` and `docs/changelog/unreleased/`. **OR-0b** comes as one PR per module (listings, search & map, moderation, risk and intelligence; organizations and the deals skeleton needed no change); **next: OR-0c**. The order from milestone 7 on follows the business model v2: the supervisor model, assignment and contact come with the back office (7); offers, enquiries/viewings, deals, commission and collections are phase 1 milestones (9–11).

**Staging server** (done before STEP 7, `docs/deploy/staging.md`): `APP_ENV`, the staging build mode, the Cloudflare Access gate, the staging quick login, the tester safety rules (§0) and the `deploy/` scripts. It is not a milestone: it is the test copy every later milestone deploys to on merge.

**Build order** (everything up to and including OR-0a, and 7e-risk and 12a, is built: see Done above): M-arch (the module moves) → **UI-2 → UI-3 → UI-4** (the approved redesign, §14.10; UI-1 is done, the last part UI-1d-iii merged in #72) → 7g (incl. country activation) → 7h → **7f-flags** (registers every engine flag and every AI flag plus `ai.master_kill_switch`, all OFF in production) → **OR-0a** property/listing split, expand → **OR-0b** switch reads module by module → **OR-0c** contract (one active lister per property, sale + rent by the same lister, duplicate-match staff screen, listing transfer / dispute, instant match check; the column and table map, the move of `organization_id` / `owner_id` to the listing and the rules for listings on one property are in §40.1a) → **OR-0d** `user_events` + `impression_events` (daily partitions, raw events kept 60 days, §41.4; `counted_as_seen` at ≥ 1500 ms) + `user_consents` (PDPL 24/2023, **one record per purpose**, §41.4) + anonymous sessions merged on login + the **§41 event catalog, ingestion and 60-day retention** (flag `behavior_events`; collection, not use) → **OR-0e** `analytical_results`, `model_versions`, `intelligence_params` (**one registry with namespaces** `or` / `behavior` / `copy_caps`, §40), `backtest_records`, insight events in the kernel, the `aqar_ranker` DB role and the `rank_inputs_v` / `badge_inputs_v` views → 7e-risk → 12a (reference deals link to properties; the office form keeps "first asking price" and "final price", because the asking → closed gap has no open source in Jordan) → 8 → 9 → 9b → 9c (every entitlement key of §38.1) → 10b → 10 → 11 → 11b → 12 → **12b extended** (hierarchical hedonic valuation, asking → closed gap, adjusted comparables, conformal interval, reliability, area index, official statistics feeding priors, §40.15; every estimate stored; **listing attributes v2 and photo room tags**, §4.1, §4.4) → **12c extended** (nearby places + self-hosted routing + travel-time matrix; Overture places to fill OSM gaps; WorldPop density per H3) → **OR-1 matching** (MatchScore, reasons and weaknesses, the best-fit default sort with its banner, a "for you" page, BPR learning with consent, profile view / reset, three-layer neutrality) → **OR-1b** where to live → 4c → 12d (heat maps on the hedonic area index) → **OR-2 investment** (financial engine, rent model, scenarios, six risk indicators, OpportunityScore, rent vs buy) → 12e + **OR-3 advertiser intelligence** (statistics, demand index, competitiveness, recommended price ranges, the price–time curve behind its data gate, rejection reasons, **the listing quality score** §40.16, **the investor-interest roll-up** §41.12) → **OR-4 reports** (property, market, investment, customer, advertiser, admin; the 14-item standard structure; versions; PDF; **the decision workspace and shareable reports**, §40.17) → **OR-5** backtesting and model governance (**the data coverage dashboard**, §40.18) → **OR-6 engagement manager** (insight events, relevance and frequency rules, the 10-rule next-best-action; extends milestone 8 alerts; **with §41:** visitor features, the rule-based actions incl. "what's missing?", `nudge_log`, message templates per country and dialect, unmet demand; supervisor signals behind their own flag, §41.8–41.9) → **AI-1** provider interface + read-only OR / report tools + the AI usage ledger (§38.8) → **AI-2 the conversational AI** (the agent chat, §41.14, entitlement `ai_advisor`; **before launch**, §37.0) → **OR-7 multi-party exchange** (after legal review) → **OR-8 viewing tours** (exact dynamic programming in the worker process, no Python service, §40.1) → 13 → 13b → 14 → 15 → 16. **After launch:** AI-3 NL search layer 2 / listing assistant translation and cleaning / AI explanations, and the other AI features of the tiers (§37, §38.1). **Data-gated** (§40.13): price–time β (≥ 200 closed or expired outcomes per country), offer optimizer (≥ 200 verified offer outcomes), portfolio CVaR (candidates with reliability ≥ medium), Monte Carlo (≥ 24 months of area history), learned next-best-action (≥ 10,000 outcomes), gradient-boosting valuation (must beat ridge on the held-out period). The Gulf sources (Dubai DLD, Saudi REGA / MOJ, Kuwait MOJ, Qatar MOJ) are registered but inactive until the country is activated in 7g. The numbers are names, not the order. A feature a milestone depends on but that comes later in the order is added by that later milestone (e.g. offers start an introduction in 10, §22.3). **The OR milestones are specified in §40; the official-statistics tables and importer (§40.15) are a small production PR before 12b and need no milestone name.**

**Milestones after OR-0 are specified against the split model (§40.1a).** Every table of 8, 9, 9b, 9c, 10b, 10, 11 and 12b–12e that is about an offer references `listing_id`; tables about the asset reference `property_id`. Where §19–§35 name a `properties.*` column that §40.1a moves, it means the listing's column.

**Where this order meets a later milestone** (each handled by the later one, as above):
- **7g → 10b:** the readiness item "commission rules" (§2.1) can't be met before 10b, so no new country is activated before 10b. Jordan stays active, and deactivation works from 7g.
- **7h → 9c:** seats are limited by the `org_seats` entitlement from 9c, checked when staff add a member; before 9c an organization has no seat limit.
- **7g, 7h → 7f-flags:** they come before the flag registry. Country activation and organizations are administration and the data model, not switchable features, so no flag is planned for them. 7f-flags adds one if any part of them should be switchable.
- **8 → 9c:** milestone 8 builds instant alerts for everyone. From 9c, instant needs the `instant_alerts` entitlement (§33.1).
- **9c → 10b:** until 10b adds the listing purpose, the `short_term_listings` limit counts daily and weekly rentals (§4.1). From 10b it counts the `short_term_rent` purpose (monthly under a year too).

1. **Scaffold:** RR v7 + Express + TS + Tailwind, Docker PostGIS, Knex, `.env.example`, ar/en routing with RTL/LTR, theme toggle, layout shell.
2. **Database:** all phase 1 migrations (+ P2 tables that phase 1 writes to, e.g. `price_history`), address field catalog and country settings, property identifiers, boundary import script, seeds.
3. **Auth:** register/login/logout, cookies, refresh rotation, roles, CSRF, rate limiting.
4. **Map search:** map page, points endpoint, clustering, price pins, filters, URL state, list panel/bottom sheet, draw-to-search.
5. **Listing detail page** incl. contact resolution, similar listings, view counting.
6. **Submit wizard** incl. pin → area lookup, approximate public point, image pipeline, drafts, submission rate limit, listing terms checkbox (§19).

**4b. Text search** (scheduled right after milestone 6): search bar with bilingual free-text search, Arabic normalization, typo tolerance, location autocomplete, "near me" (§5.6). PostgreSQL only.

7. **Back office & supervisor model:** roles `super_admin` (replaces `admin`), `supervisor` (and the reserved `financier` value); supervisor accounts, work mobiles and scopes; scope filtering; **agent registration approval** with status history; **listing assignment** on submission (deepest scope match, super_admin queue fallback, reassignment); moderation (approve / reject / **return for changes**); **public contact = supervisor's work mobile** with the `contact_numbers` fallback; lister-phone view (audited); **contact details in listing text** flagged in the moderation queue on submit and every edit, with the detection audited (§8.1); `status_history` and `audit_log`; overdue reminders (§26); address settings, contact numbers, users, boundary viewer, basic counts (§3, §4.2, §8, §9). **Split:** 7a supervisor model, 7b moderation, 7b-2 availability, 7c agent registration and office licences, **7d review tools and the DLS parcel** (edit any field with price proposals, bulk approve, identifier warnings and DLS checks, country settings), **7e-risk** and **7f-flags** (below), **7g administration** (below).

**M-arch. Modular monolith** (first, before any new feature, §15, `docs/architecture/modules.md`): one server and one database split into modules with strict boundaries — the module map, today's dependency graph, the target rules (one public entry per module, each module reads and writes only its own tables, a shared kernel that imports no module), enforcement in CI (a warning first, an error after the last move), **5–6 Playwright core journeys in CI** (map search with pins/list agreement, listing page, submit wizard to pending, supervisor approve, login and the dev quick login, back-office queue) and each module's tests runnable alone. The plan is a docs PR; then one module per PR, least coupled first, with no behaviour change.

**7f-flags. Feature flags** (§32; **built**): `feature_flags` with global / country / environment / user group / user levels and a kill switch, super_admin changes with a reason (audited), read from memory and refreshed every minute; the first flags (§32.4), including `brokers` and `bulk_approve`; a test per flag that the platform works with it off.

**7e-risk. Listing risk flags** (§31): `listing_risk_flags`; the existing checks moved into it (area, pin distance, duplicate identifier, licence, location review, type review); the new **danger** flag "price below the DLS administrative value" with the supervisor's confirmation and note before approval; bulk approve skips open warning and danger flags; staff only.

**12a. Reference deals from real-estate offices** (§28.9): `market_transactions` and partner offices; the printable Word form generated from the platform's config; batch entry, the signed scan (private, encrypted) and the Excel upload with per-row validation, area matching, duplicate check and outlier flags; two-step approval (supervisor submits, super_admin approves / approves some / returns; no self-approval), batch rollback, reminders; staff only. Only approved deals feed indicators (from 12b).

**7g. Administration** (§9): the users screen (find, suspend/reactivate with a reason), the audit-log browser, the contact-numbers and address-field settings screens, the boundaries viewer and the basic counts. **Legal settings per country** (§2.1): `country_legal_settings` with its history, edited by the super_admin with a reason (audited); a migration copies Jordan's `COMPANY_*` env values once, then the variables are removed from `.env.example` and the docs; the launch guard, the footer and invoices read the database record per country. **Country activation** (§2.1): the countries screen, activate/deactivate with a required reason (audited, status history), the readiness checklist enforced by the server (each module registers its checks; the commission-rules item is unmet until 10b), deactivation hiding the country's listings from every public output and refusing new submissions while keeping the data and the back-office work, market switching by `is_active` only.

- **7g (built):** `/:lang/backoffice/users` (find by name, email or phone; suspend / reactivate with a reason, status history and audit; never yourself or a super_admin; a supervisor with an active profile is deactivated on the supervisors screen first), `/audit` (read-only, 50 a page; a supervisor sees their own actions and entries for listings, reports and agent applications in their scope, through a per-module audit-scope registry; IP hashes never shown), `/countries` and `/countries/:code` (checklist, activation, the sales-tax rate on `countries.sales_tax_rate`, legal settings with history; entity id for countries in the logs: `countries.iso_numeric`), `/address-fields/:code` (with the tenure values, `countries.tenure_options`), `/contact-numbers/:code`, `/boundaries/:code` (super_admin) and `/analytics` (scope-filtered counts, no price figures). The readiness checks are registered by each module (`registerReadinessCheck`, wired in `server/app/wiring.ts`); commission rules stay unmet until 10b. An inactive country's listings return 404 to the public (owner and staff can still preview). Tenure, lease years and service charge are on `properties`, edited on the details step (§4.1).

**7h. Organizations with multiple users** (§3.1, extends 7c; before 8; flat model decided 2026-12-13): 7c's companies become `organizations` (kinds company / office / broker) and `organization_members` (no roles, no invitations, no owner); the data migration (each company with its agents as members, agent listings get their organization); every member has the same rights; staff (the super_admin, or the supervisor in scope of the office area) add members on the back-office "Organization members" screen or inline while approving a registration, and remove them with a reason, the listings moving to a member they pick (or waiting for the next member when the last one leaves); `properties.organization_id`, with the organization as the lister for terms, consent, commission, invoices, licence checks and subscriptions; licence at organization level; the read-only organization tab (§11) and the back-office screen (§9); all audited.

8. **Profile, saved searches and alerts:** the profile phone uses the same phone validation as registration (any country's valid mobile, normalised to E.164, Jordan's rules on top, the "Phone country" selector, §8). My Listings (returned/rejected reasons, edit and resubmit, re-review on price/pin/photo edits, archive with reason), Saved, Settings (incl. display currency and time zone), registration status; agent company page; agent dashboard; owner statistics (§11). **Saved searches and followed listings** with alerts (new match, price drop ≥ 2 %; instant / daily / weekly), the **notification channel layer** (in-app now; email in 15; WhatsApp prepared, mock provider, off), the aggregated saved-search count on the lister's dashboard (§33). **Prepares the listing assistant:** primary language with the other optional, the `*_machine_translated` flags and the "assistant filled" marks on the review step (§4.1, §7).
9. **Enquiries & viewings:** enquiry form and supervisor-logged calls (the caller's phone uses the same phone validation as registration: any country's valid mobile, normalised to E.164 with its phone country, Jordan's rules on top, §8, §22.1), enquiry pipeline, viewing appointments (request, propose, confirm, reschedule, cancel, outcome), exact-location sharing on confirmation (audited) (§22). Also: the **introduction record** (§22.3), **viewing feedback** (§22.2), **remote viewings** (fee off until 9b) and the user's time zone (§22.2), the **buyer readiness profile** and the **enquiry quality band** (§22.1), and the **visited badge** with the visit checklist (§22.4).
**9b. Payments** (§34): the provider-agnostic payment layer with eFAWATEERcom first, the unified `invoices` table, unlocking on payment, signed and idempotent payment notifications, daily reconciliation, JoFotara preparation, a mock provider; the real channel stays off (`payments_live`) until the contract is signed; the manual path stays as a fallback.
**9c. Packages and subscriptions** (§38, after 9b; replaces the fixed short-term tiers of §19.3): the feature catalog in code with **every key of §38.1** (`short_term_listings`, `org_seats`, `ai_advisor`, `instant_alerts`, `market_reports`, `partner_api`, `ai_decision`, `ai_investor`, `ai_pro`, `report_credits`, `monitored_properties`; §38.1 is the one list, and a key the OR milestones need later is added there first); the package designer (versions, country, audience, features and limits, availability dates, trial); subscriptions for a user or an organization, bought through an invoice (9b) or granted as complimentary by the super_admin with a reason; entitlements on when a subscription becomes active and off after the reminder, the 7-day grace and expiry (over-limit items hidden, not deleted); the kernel's entitlement service (`can` / `limit`, organization membership included) as the only way modules check entitlements; **free periods and promotions** (§38.7) and the AI packages seeded as drafts (§38.2); the short-term tiers seeded as packages; the neutrality test (no entitlement key in search ranking code); My subscription (§11) and the back-office screens (§9).

**10b. Lister types & commission at listing** (§19.1, §19.4): the **commission rules designer** (§19.2): rules per country matched on **organization** (negotiated agreements), area, property type or group, deal nature and lister type, with validity dates, calculation methods (percent of the final price, of the first-year rent, of the lister's declared commission, or a fixed amount, each with an optional minimum and cap; zero rules allowed), precedence by specificity then priority, the overlap check, versions once used, the simulator, all audited; the current model seeded as rules; the supervisor-share rules (§19.5) in the same engine; the broker lister type (registration without licence documents, manual identity/reputation verification recorded, enabled per country by the `brokers` flag), the owner-consent and true-commission declarations, listing purpose and declared commission in the wizard, the commission box and the consent checkbox with the server check (`terms_consent_required`, consent reset on changed inputs, fresh consent on resubmission or a new terms version), `listing_consents` with the rule, its version and the amount shown (audited), **terms v3** live with `COMMISSION_TERMS_VERSION` set to the v3 version (v3 replaces `2026-12-v2` before 10b goes live and refers to "the rate shown and accepted at submission"; §19), `supervisor_profiles.supervisor_type`; the lister type from the organization (§3.1).
10. **Offers:** submission with the per-country minimum, supervisor review, forwarding, accept / reject / counter, reservation, public summary (§21); passing an offer on to the lister starts an introduction (§22.3).
11. **Deals, commission & collections:** deal recording with evidence and confirmations, completion → commission due with the rule stored at consent, applied to the final price (never re-matched, §19.2), payable by the organization or the private owner; payments through the invoices of 9b or with proof and super_admin confirmation; supervisor share from the share rules (§19.5); approvals (waivers, downward corrections, refunds, cancellations) and refunds with the administrative fee; My commissions; follow-up list (§19, §23). **Deal tracker:** the stages with per-country checklists (empty until verified), stalled-deal reminders and the fixed lost reasons, the deal linked to its introduction record (§23.1–23.2). **AML/CFT at the deal stage:** customer due diligence for buyer and seller (encrypted; compliance officer and super_admin only), the rule-based risk flags including sanctions screening, and the completion hold (§29.2–29.3); open listing risk flags are copied to the deal file (§31.4).

**11b. Compliance officer:** the `compliance_officer` role (appointed by the super_admin); screens for CDD records, flags and confidential cases (decision, date reported to AMLU, reference) with no tipping off; record retention setting; staff training acknowledgement (§29.1, §29.4–29.5).

12. **Listing page extras:** display currency conversion with stored rates (§24) and the financing calculator (§25).

**12b. Aqar Intelligence baseline & phase-1 indicators** (after 12 and 12a): `market_baselines` and its versioned CSV import (area matching, governorate aliases, the parent mapping in §28.1, report of rows still unmatched), super_admin editing (audited); optional **`finishing`** (the four values of §4.1) and **`view`** fields on the listing form (wizard step and edit, both languages; used by the value-range factors); `market_series` seeded from its CSV and updated monthly; per-listing indicators (the asking-price index, estimated value range v0, confidence levels with the basis line, the neutral classification, estimated monthly mortgage payment) on the listing page, result cards and in the submit wizard, with the "reference estimate" label and the friendly notice above +25 %; the rules version stored with each indicator; the approved reference deals as final prices (§28.1–28.3, §28.9); the full **indicator history** (the remaining snapshot columns, `area_indicator_snapshots`, the monthly job, §28.7); the published **methodology** page (§28.8); the later risk flags (§31.2); the monthly summary for followed areas (§33). **From the market review:** the **price history and trend** (§28.2): the listing's asking-price history chart (from `price_history`) and the area's asking-price trend (from `area_indicator_snapshots`), with the public minimums and labels of §28.2, flag `price_trend`; and it turns on the **closed-prices tab** (§5.7, flag `closed_prices`) once the data thresholds are met.

**12c. Nearby places** (§35): the OpenStreetMap places import for Jordan, counts and nearest place per listing and category (on publish, pin move and monthly, from the exact point), rounded public distances with no direction and no markers, coverage report per area, places added by supervisors, the search filter for schools, mosques, hospitals and supermarkets. **From the market review:** **distances and travel time** (§35.1): rounded travel-time bands to the nearest places and from a visitor's chosen destination, with **self-hosted routing** (OpenStreetMap data on the same VPS, no external routing service), flag `travel_times`.

**4c. Natural-language search** (after 12c, §36): the rule-based parser in the existing search box (prices, rooms, purpose and rent period, areas, types, nearby places, features, dialect words), removable chips, the 200-sentence test set with measured accuracy, the fair-use limit.

**12d. Heat maps** (after 12a and 12b, §28.10): optional map layers (price per m², supply, time on market) coloured by our area polygons, "insufficient data" in grey, confidence, count and date shown; they are added to the map's layers control (§5.7).

**12e. Listing and buyer extras from the market review** (after 12d, before 13; each behind its own flag, §32):
- **Similar listings, improved:** replaces the milestone 5 rule (nearest same type and listing type within 5 km, then same city) with a transparent score on **public fields only**: same type and listing type, price within ±25 %, area within ±30 %, same bedrooms ±1, nearest first. Excludes the listing and the other units of its building (§10 shows those separately). The order is by that score, then newest; **it never uses a package, a visit badge or any paid signal** (a test guards it, like the search code).
- **Cost calculator** (flag `cost_calculator`; extends the §25 calculator on the listing page): for a sale, the buyer's one-off costs: **registration / transfer fee, stamp duty or tax where the country has one, the valuation or survey fee if set, and the agent's fee if the country's setting says the buyer pays it**; for an annual rental, the deposit and the usual one-off charges. Every rate is a **per-country setting with an effective date** edited by the super_admin with a reason (audited), **never a constant in code**; Aqarest's own commission rules (§19.2) are not part of it. The result is labelled "estimate, not legal or tax advice" with the setting's date, and runs in the browser, nothing stored.
- **Coming soon** (flag `coming_soon`): a lister may set **`available_from`** (§4.1) on a listing that **has been approved like any other**. While the date is in the future the card and page carry a plain "متاح من <date>" / "Available from <date>" label. **It is not a status** (the status vocabulary of §4.2 and CLAUDE.md rule 4 is unchanged) and not a pre-publication teaser: the listing is published, reviewed and contactable as usual. **No early access, no priority and no ordering effect**; a past date shows nothing.
- **Lister statistics** (extends §11's owner statistics; free): per listing, over time, **views, saves/follows (aggregated count only), enquiries, viewings and offers (counts only)**, the days since publication, and the asking-price change history; for an organization, the roll-up for its members (§3.1). **Never a buyer's name or contact** (CLAUDE.md rule 1) and never the staff-only signals (risk flags, enquiry quality band, §31). Any later paid extension goes through the entitlement service (§38) and never changes ranking.

13. **SEO and market hub:** area pages, meta/JSON-LD, hreflang, sitemap, robots (§6); the area hub pages, calculators and buying guides (§6.1).

**13b. Social publishing and social inbox** (after 13, §30): per-country Facebook Page and Instagram channels; an async post queue with retries on approval, never blocking it; post ids per listing and channel; updates and deletions when sold, let, withdrawn or rejected; allow-listed content with UTM links; Meta webhooks for comments, Messenger and Instagram DMs → enquiries for the assigned supervisor (unmatched → super_admin queue); replies from the back office with the 24-hour window countdown, standard public replies; encrypted, staff-only, audited. Needs Meta business verification and app review first. Behind the `social_publishing` flag.
14. **Hardening:** tests for contact privacy (real phone, buyers' details, true point never in public responses or rendered HTML; scope isolation between supervisors), more Playwright flows on top of the M-arch core journeys, performance check with 10k seeded listings; image-fingerprint duplicates as a risk flag (§31.2). **First map load:** after a dev server restart the first map page load sometimes showed no pins or no map; check first-load behaviour (SSR first paint, client hydration, MapLibre init) and fix it if it is real (and not only the dev server's first-request bundling). **Dev first-load reload:** done early (dev hydration fix, 2026-11-30): `lucide-react`, `zod` and `zustand` are pre-bundled at dev startup (`OPTIMIZE_DEPS_INCLUDE`), checked by `npm run check:dev-hydration` in CI.
15. **Launch readiness:** the server refuses to start in production while the active terms version is a draft or `DEV_QUICK_LOGIN` is true (§20); **remove or confirm disabled: dev quick login** (§20.1, §20.2); email sending (free-tier provider) as a notification channel (§33), password reset, email verification (required before submitting listings), new-device login notice, personal-data export and account deletion (§20). **Account deletion anonymises the user** instead of deleting the `users` row (personal fields cleared or replaced, sessions and refresh tokens revoked, listings handled per §20), because `audit_log` and `status_history` reference users with `ON DELETE RESTRICT`.
16. **Deployment:** reuse the staging scripts (`deploy/setup-server.sh`, `deploy.sh`, `backup.sh`) with `deploy/config/production.env` (`APP_ENV=production`, `npm run build`, no seed, no quick login, the legal settings of every active country in the database (§2.1), off-server backups); **`NODE_ENV=production` is set** for the app process; **remove or confirm disabled: dev quick login** (`DEV_QUICK_LOGIN` absent or `false` in the server's `.env`, §20.2); the VPS setup from §0 — Node 24 LTS app, PostgreSQL 16 + PostGIS on localhost (with `postgresql-contrib` for `pg_trgm`), Caddy with automatic HTTPS (behind Cloudflare: Caddy trusts Cloudflare's IP ranges and forwards the real client IP, so rate limits see visitors, not Cloudflare), `/uploads` served by Caddy, private files outside it, nightly `pg_dump` + file backups off the VPS; **two database roles:** a migration/owner role that owns the schema and runs migrations, and a runtime app role with only the privileges it needs — on `audit_log`, `status_history` and the other append-only tables (introductions, snapshots, §22.3, §28.7) only `INSERT` and `SELECT` (no `UPDATE`, `DELETE` or `TRUNCATE`, and not the table owner), so the append-only rule holds even if the app is compromised (the triggers stay as a second line).

**After launch** (§25, §27, §28, §37): [P2] financing providers, disputes, paid market intelligence, the Partner API, the public "Aqar Index" and the valuation tool, the other §12 items; the LLM features (natural-language search layer 2, the AI advisor, the listing assistant, §37), WhatsApp going live after Meta's approval (§33.3); [P3] the regulatory reference dashboard, property catalog, configurable workflow/SLA/permission engines, native mobile apps.

Each milestone ends with: typecheck and lint clean, tests passing, and a changelog fragment in `docs/changelog/unreleased/<branch-name>.md` (never `docs/CHANGELOG.md`, which changes only through `npm run changelog:collect`). **Each milestone also registers its feature flags in the same PR:** every new flag goes into `app/kernel/shared/featureFlags.ts` with a row in §32.4 (level, production default) and a test that the platform works with that flag off; a flag registered earlier as not built gets `built: true` in the PR that builds it. **Features whose access is decided by packages use entitlements (§38), not flags.**

---

## 19. Revenue model: commission, short-term packages, supervisor share and collections

**Decision:** Aqarest earns a **commission on deals** (sale, annual lease, investment lease), computed by the **commission rules** the super_admin designs (§19.2), and **packages** for short-term rentals and paid features (§19.3, §38). **Legal:** brokerage licensing must be confirmed per country with a lawyer before charging (§29.6).

**Terms versions.**
- **Live:** `docs/legal/commission-terms.md`, version **`2026-12-v1`**, rendered on `/:lang/terms/commission`. It is what listers accept today (`COMMISSION_TERMS_VERSION`).
- **Drafted, never live:** `docs/legal/commission-terms-2026-12-v2.md`, version **`2026-12-v2`** (Arabic authoritative, English translation), committed but not shown. It is kept as the base for v3 and **does not go live**.
- **Next: terms v3** replaces v2 **before milestone 10b goes live** (the text is provided by Aqarest after the lawyer's review, §29.6; its version string comes with it). In **milestone 10b** v3 replaces the live file and `COMMISSION_TERMS_VERSION` becomes the v3 version in the same change, so the page and the recorded consent always match. v3 changes two clauses of v2 and how rates are stated:
  - **5(5):** the client never pays a **commission**; optional paid services for the client, such as the remote-viewing fee (§19.8), are allowed.
  - **5(6):** the protection starts at the **first introduction** as defined in §22.3 (a confirmed viewing, an exact-location share or a forwarded offer), not at the first enquiry.
  - **Rates:** the terms state no fixed rates. They refer to **"the rate shown and accepted at submission"**: the commission rule and amount in the commission box, stored with the consent (§19.2, §19.4). Packages and complimentary subscriptions are covered too (§38).
- **Earlier listings** stay on the version they accepted (v1 listings keep their stored single rate, §19.2) unless the lister accepts the new version.

### 19.1 Lister types (§3)
- **Direct owner:** an owner listing their own property. **Property developers** listing their own projects are treated as direct owners.
- **Real-estate company:** a licensed real-estate company or office (DLS licence), registered and approved as in milestone 7c; an organization (§3.1) whose members inherit its licence.
- **Broker:** an **unlicensed person listing others' properties**.
  - Registers without licence documents, through the same queue as agent registrations (§3).
  - Staff **verify identity and reputation manually** and record **who verified, when and what was checked** (like the licence check).
  - The type is **enabled or disabled per country** by the `brokers` feature flag at country level (§32); when disabled, the option is hidden and new broker registrations are refused (no code change needed).
- **Declarations:** brokers and companies tick, at registration and on every listing, that they **have the owner's consent** to list the property and that **their declared commission is their actual one** (terms clauses 4.1 and 4.6).
- **Stored as:** the lister type of a listing is `owner` when it has no organization, else from `organizations.kind` (`company` and `office` → `company`, `broker` → `broker`, §3.1); it replaces the planned `users.lister_type`. `agent_applications.applicant_type` gains `broker` (approval creates a `broker` organization of one), and the broker's verification record is `agent_applications.identity_checked_by`, `identity_checked_at`, `identity_check_notes` (what was checked; staff only, audited).

### 19.2 Commission on deals: the commission rules designer (milestone 10b)

**What Aqarest charges is decided by rules the super_admin designs**, not by fixed rates in code or settings.
- **Payer:** the **lister only**: the organization (§3.1) or the private owner. **The client never pays a commission**; the client may pay a separate **service fee** for a remote viewing (§19.8), which is not a commission.
- **Sales tax:** a per-country setting (`countries.sales_tax_rate`, Jordan **16 %**), added on top when the company is registered (§19.6). It is not part of a rule.

**A rule** (`commission_rules`, owned by deals & commission) has:
- **kind:** `platform_commission` (what the lister pays Aqarest) or `supervisor_share` (§19.5);
- **what it matches:**
  - **country** (required);
  - **organization** (optional, §3.1): a **negotiated agreement** with one company, office or broker, recorded with the signed document (private file) and a reason;
  - **area** (optional, any level; it covers every area under it, §2.2);
  - **property type or group** (optional, §4.1);
  - **deal nature** (optional): `sale`, `annual_lease` (one year or more; its first year), `investment_lease` (its first year), `short_term`, `exchange`, `renewal` (an annual or investment lease after its first year);
  - **lister type** (optional): `owner` (incl. developers), `company` (company or office), `broker` (§19.1);
  - for `supervisor_share`, the **supervisor type** (`employee` / `collaborator`) instead of the lister type;
  - **validity:** `valid_from` (empty = from now) and `valid_until` (empty = open-ended);
  - empty means "any";
- **how it calculates:**
  - **method:** `percent_of_final_price`, `percent_of_first_year_rent` (the first year's value of an annual or investment lease), `percent_of_declared_commission` (the lister's commission as declared on the listing, §19.4), `fixed_amount`, and for `supervisor_share` only `percent_of_aqar_commission`;
  - **value**, plus an optional **minimum** (an amount, or a percent of the price: the final price of a sale, the first year's value of a lease) and an optional **cap** (an amount);
  - a **zero rule** is allowed (renewals, exchanges, short-term rentals);
  - amounts in the country's currency with its decimals (§24);
- **priority** (an integer, default 0) and **status** (`draft`, `active`, `retired`).

**Which rule applies:**
- **Inputs** come from the listing and its property (§40.1a): the area and property type from the **property**; the organization, lister type, deal nature (the purpose), price and declared commission from the **listing**.
- Among the active rules valid on the date, **the most specific match wins**, compared in this order:
  0. organization set over none (a negotiated agreement beats every general rule; its other match values then compare as below);
  1. area depth (a deeper area beats a shallower one, which beats no area);
  2. property type over property group over none;
  3. lister type (or supervisor type) set over none;
  4. deal nature set over none.
- Then the **higher priority** wins.
- **Conflicts are refused on save:** two active rules of the same kind and country with the same match values and the same priority, whose validity dates overlap (`409 commission_rule_conflict`, naming the other rule). So there is never a tie.
- **No match** for a listing that needs one: submission is refused (`commission_rule_missing`) and the super_admin is notified. The readiness checklist (§2.1) makes this rare.

**The simulator:**
- Inputs: a hypothetical listing (country, area, property type, deal nature, lister type, price, first-year rent or declared commission, date).
- Output: the matching rule, the **runner-up** (the rule that would apply without it), and the amount with tax and the total.
- Super_admin only. It writes nothing.

**Versions and audit:**
- A rule is **immutable once used**: a consent or a deal refers to it.
- Editing a used rule **creates a new version** (`rule_group_id`, `version`). The old version is retired from the new one's `valid_from` and stays readable with its history.
- An unused draft can be edited in place.
- Every create, edit, version, activation and retirement is audited (`commission_rule_changed`, before/after) with a required reason.

**No retroactive effect:**
- The rule (id and version), its values and the **amount shown at consent** are stored on the listing's consent record (`listing_consents`, §19.4).
- When the deal completes, the commission is computed with **that stored rule** on the final price and stored on the commission (§19.6). It is never re-matched.
- Later rule changes never change either.
- A listing moving to a new terms version, or a consent reset (§19.4), records the rule matching at that new consent.

**Seeded rules (the current model, Jordan):**

| Lister type | Deal nature | Method | Value | Minimum |
|---|---|---|---|---|
| owner (incl. developers) | sale | percent of the final price | 1 % | — |
| owner | annual lease (first year) | percent of the first-year rent | 3 % | — |
| owner | investment lease (تضمين, first year) | percent of the first-year rent | 1 % | — |
| company, broker | sale, annual lease, investment lease | percent of the declared commission | 25 % | 0.5 % of the price |
| any | renewal, exchange, short-term | zero rule | 0 | — |

Short-term rentals pay through their package instead (§19.3). The supervisor shares are seeded as `supervisor_share` rules (§19.5).

**Free periods for commission.** Commission is set **per listing**: the rule matching at consent and the amount shown are stored on `listing_consents` (above). A commission-free period (for example the launch period, §0) is therefore **a zero rule with `valid_from` / `valid_until`** that the super_admin creates, extends or ends like any rule, with a reason. A listing consented during the period keeps its zero amount for its deal; a listing consented after it gets the rule then valid. It is **not** a promotion (§38.7), which covers packages, paid features and service fees only. The simulator shows the amount on any date.

**Rules that still hold:**
- **Concealed deals or under-declared commission** (terms clause 5.11): commission is due in full on the documented final price and the documented lister's commission, or on the listed price if they can't be established.
- **v1 listings** (`2026-12-v1`) keep their stored single `commission_rate`. The rules replace the single agreed rate (`countries.commission_rate` / `commission_rate_max`), the planned `commission_agreements` and the planned `country_commission_rules`.
- **A different commission for one listing** is possible only by **written agreement**, recorded by the super_admin on the listing with the document (private file), audited and approved (terms clause 5.3, §19.7). It overrides the matched rule for that listing only.

### 19.3 Short-term rentals: packages (milestone 9c)
- **Short-term rentals:** daily, weekly and monthly rentals of **less than one year** (purpose `short_term_rent`, §7). They carry **no commission** (a zero rule, §19.2).
- **The lister needs an active package** that includes the `short_term_listings` entitlement (§38): bought by the private owner, or by the organization for all its members (§3.1).
- **Limit:** the number of short-term listings posted during the subscription year.
- **Seeded packages** (Jordan, yearly, audience owner and organization), from the former fixed tiers:

  | Package | `short_term_listings` | Price (Jordan) |
  |---|---|---|
  | Short-term 9 | up to 9 | JOD 5 |
  | Short-term 19 | up to 19 | JOD 10 |
  | Short-term 49 | up to 49 | JOD 20 |
  | Short-term unlimited | no limit | JOD 50 |

  The super_admin edits them as packages (versions, prices, limits; §38).
- **Payment:** in advance, plus sales tax, with an invoice (§34; paying it activates the subscription and unhides the lister's short-term listings), or collected and confirmed manually (§19.6).
- **At the limit:**
  - the lister **upgrades** to a larger package before posting more short-term listings (submission refused with `subscription_limit_reached` until then);
  - the upgrade costs the price difference and keeps the end date.
- **Expiry:**
  - a reminder **one week** before;
  - then a **7-day grace period**;
  - then the lister's short-term listings are **hidden from the public, not deleted** (status unchanged; `listings.hidden_reason = subscription_expired`, §40.1a) until renewal.
- **Over the limit** (e.g. a renewal into a smaller package): the listings over it are hidden the same way, newest first, until the lister upgrades or closes others.
- **Refunds:** none once the first listing under the subscription is published.
- Replaces `short_term_subscription_tiers`, `short_term_subscriptions` and `short_term_subscription_upgrades` (never built) with `packages`, `package_features` and `subscriptions` (§38).

### 19.4 Listing purpose and explicit consent at submission (§7)
- **Purpose:** the wizard asks the purpose: `sale`, `annual_lease`, `investment_lease`, `short_term_rent` (and `exchange`, no commission). It sets the listing type (`sale` → sale; the others → rent) and, as the deal nature, which commission rule matches (§19.2) or that a package is needed (§19.3). Stored as `listings.listing_purpose` (§40.1a).
- **Declared commission:** for companies and brokers, their commission on the deal, as a percentage or an amount (`listings.declared_commission_kind ENUM[percent, amount]`, `declared_commission_value numeric(14,4)`).
- **The commission box** on the review step states, clearly:
  - the **matching rule** as it applies to this listing (method, rate or amount, minimum, cap) and the **expected Aqarest commission** with tax;
  - for companies and brokers: their declared commission and the rule's share of it, with its minimum;
  - for short-term rentals: the package, its status and how many short-term listings it has left;
  - a link to the full terms.
- **Consent checkbox**, unticked by default: "I have read and accept the Listing & Commission Terms (version <v3 version>) and the platform's commission stated above". **Submit stays disabled until it is ticked**, and the **server refuses any submission without current consent** (`terms_consent_required`), so the API cannot bypass it.
- **Stored per listing**, append-only: `listing_consents (id, listing_id FK, user_id FK (the submitting member), organization_id FK nullable (the lister, §3.1), terms_version, purpose, lister_type, commission_rule_id FK, commission_rule_version, rule jsonb (method, value, minimum, cap as shown), declared_commission, expected_amount numeric(14,3), currency, subscription_id FK nullable (short-term), inputs_hash, consented_at, ip_hash)`. Audited (`listing_terms_consented`).
- **Consent resets** when a commission input changes after it (price, purpose, declared commission): `inputs_hash` no longer matches. A resubmission of a returned listing, and a listing moving to a new terms version, need **fresh consent**.

### 19.5 Supervisor share (internal; not in the lister terms)
- **Who earns it:** supervisors earn a share of **Aqarest's** commission on the deals they handle.
  - **Employees** are paid through payroll on top of their salary; tax and social security are handled outside the system.
  - **Collaborators** (non-employees) are paid on their invoice, outside the system.
- **The share comes from `supervisor_share` rules** in the same engine as the commission (§19.2): matched on country, area, deal nature and supervisor type, with the method `percent_of_aqar_commission`.
  - **Seeded:** employee **0.5 %**, collaborator **5 %** of Aqarest's share.
  - These rules replace the planned `countries.supervisor_share_employee_rate` / `_collaborator_rate`.
- **Stored:** `supervisor_profiles.supervisor_type ENUM[employee, collaborator]`. The share rule (id and version) and its rate are copied when each payment is confirmed.
- **Base:** only **confirmed collections** of commission; refunds reverse the share proportionally. **No share from subscriptions** for now.
- `supervisor_earnings (id, supervisor_id FK, commission_id FK, payment_id FK nullable, refund_id FK nullable, supervisor_type, share_rule_id FK, share_rule_version, amount numeric(14,3) (negative for reversals), currency, rate numeric(6,4), status ENUM[accrued, paid_out], paid_out_at, created_at)`.

### 19.6 Due dates, payment, tax, invoices and collections
- **Protection period:** commission is due on any deal with a client the platform **introduced** to the property, **even if concluded outside the platform**, within **12 months** of that introduction, including the client's **relatives up to the second degree** (recorded by the supervisor on the introduction) or representatives. **An introduction** is the **introduction record** created automatically on the first revealing event — a confirmed viewing (in person or remote), sharing the exact location, or passing on an offer (§22.3). An enquiry, including a contact through the supervisor or the platform's social media pages (§30), is logged as **evidence of interest only** and does not by itself start the protection. (The committed `2026-12-v2` text, clause 5(6), still lists the enquiry and the contact as introductions; terms v3 changes it before 10b, so no listing ever accepts that wording, §19.)
- **Notification:** the lister reports any such deal and its final price **within 7 days**, with evidence.
- **When it is due:** a commission record is created with status `due` when the **deal completes** (§23); due date = completion + `countries.commission_due_days` (Jordan **14**). An invoice is issued for it (§34): paid online through eFAWATEERcom, or by bank transfer or CliQ with proof (the manual fallback below); either one closes the collection.
- **Late payment:** **no interest**; after a reminder the company may **suspend the lister's listings and account** (for an organization, its listings and its members' agent access) until paid, and pursue collection.
- `commissions (id, deal_id FK, listing_id FK, payer_user_id FK nullable, payer_organization_id FK nullable (one of the two: the private owner or the organization, §3.1), lister_type ENUM[owner, company, broker], deal_nature ENUM[sale, annual_lease, investment_lease], basis_amount numeric(14,3) (final price, or the first year's value), currency char(3), commission_rule_id FK, commission_rule_version, rule jsonb (as stored at consent, §19.2), declared_commission numeric(14,3) nullable, commission_amount numeric(14,3) (net), tax_rate numeric(6,4), tax_amount numeric(14,3), total_amount numeric(14,3), collected_amount numeric(14,3) default 0, status ENUM[due, partially_paid, paid, waived, refunded, partially_refunded], due_date, jofotara_invoice_number nullable, jofotara_qr nullable, invoice_recorded_by FK nullable, invoice_recorded_at nullable, notes, created_at, updated_at)`. "Overdue" is derived. Amounts use the country's decimal count; currency from the listing's country.
- **General sales tax:** commission and subscriptions are **net**; tax is added at `countries.sales_tax_rate` (**Jordan 16 %**) **when the company is registered in that country** (`country_legal_settings.sales_tax_registered`, §2.1). Each record stores base, rate, tax and total; not registered → rate 0, and the statement says so. Invoices and statements show the legal details of the invoice's country, **copied onto the invoice** so a later change of the settings never alters an issued invoice.
- **Invoices through JoFotara:** phase 1 — issued manually on the JoFotara portal; the supervisor in scope or the super_admin records the invoice number and QR code (audited). Phase 2 [P2] — API integration (UBL 2.1). Aqarest's printable statement references the JoFotara invoice and shows the company's legal details (§20).
- **Refunds:** a credit note through JoFotara referencing the original invoice. **Cancellation of a completed deal:** refund = collected commission − **10 %** administrative fee (`countries.cancellation_fee_rate`); none for sham cancellations.
- **Retention:** invoice records kept **at least 4 years**; account deletion (§20) keeps them with personal data minimised.
- **Payer identification:** JoFotara may need the payer's national ID or tax number (never used to identify properties, §2.4). Stored AES-256-GCM encrypted, super_admin only, every view audited.
- **Collections — manual fallback** (online payment is milestone 9b, §34): the supervisor records each payment with proof (private file); the super_admin confirms or rejects with a reason; only confirmed payments change `collected_amount`. `commission_payments (id, commission_id FK nullable, subscription_id FK nullable, amount numeric(14,3), currency, method ENUM[bank_transfer, cliq, cash, efawateercom, other] (`efawateercom` rows come from paid invoices, §34), invoice_id FK nullable, reference, proof_file_key nullable, recorded_by FK, recorded_at, status ENUM[recorded, confirmed, rejected], confirmed_by FK nullable, confirmed_at, reason)`. A collection in another currency records the rate used (§24).
- **No contact details** in listing text or photos (§8.1); all client contact goes through the supervisor.

### 19.7 Controls — super_admin approval required
- **Commission waivers** (full or partial), **downward corrections of a final price** (upward ones audited, no approval), **all refunds** (except the two automatic remote-viewing fee refunds of §19.8), **cancelling a completed deal**, and **a written commission agreement on a listing** (§19.2).
- `approval_requests (id, type ENUM[commission_waiver, final_price_decrease, refund, deal_cancellation, commission_agreement], entity_type, entity_id, payload jsonb (amounts), reason, requested_by FK, requested_at, status ENUM[pending, approved, rejected], decided_by FK nullable, decided_at, decision_reason)`.
- `commission_refunds (id, commission_id FK, approval_request_id FK, collected_amount, fee_amount, refund_amount, currency, method, reference, proof_file_key, status ENUM[approved, paid], paid_by FK, paid_at)`.
- **Everything is audited** (§9) and every status change is in the status history (§26).

### 19.8 Service fees (remote viewing)
- **Remote viewing** (§22.2): a **service fee of JOD 5 including tax**, paid by the buyer who books it. It is a fee for the service, **not a commission**, so "the client never pays a commission" (§19.2) still holds.
- **Settings:** the amount is a per-country setting (`countries.remote_viewing_fee`, tax included), switched on by the `remote_viewing_fee` flag (§32). It is **free until online payment is live** (`payments_live`, §34); the fee turns on with it.
- **Payment:** an invoice of kind `viewing_fee` (§34); the appointment is **confirmed only after payment**.
- **Refunds:** full refund if Aqarest cancels, the property is unavailable or the call fails on Aqarest's side; **one free reschedule** up to 24 h before; **no refund for a no-show**.
  - **Approved automatically in two cases only:** **Aqarest cancelled** the viewing, or **the call failed on Aqarest's side** (recorded by the supervisor). Each automatic refund is audited (`viewing_fee_refunded_auto`) and appears on a **daily list for the super_admin**.
  - **Every other refund** (e.g. the property was unavailable) needs the super_admin's approval (§19.7).
- **Legal:** the terms of use need a clause for the fee (§29.6); it is not part of the lister's commission terms.

**Screens:** back office (§9) — commissions due / overdue / paid / waived / refunded, subscriptions (§38: active / trial / grace / expired, package, limits used), filters by country, supervisor, payer, date; payment recording and confirmation; approvals queue; printable statements; supervisor earnings (employee / collaborator); the commission rules designer and simulator (§19.2) and the packages (§38). Listers: **My commissions** and **My subscription** (§11).

**Placement:**
- **Milestone 9c** (§38): packages and subscriptions, including the short-term packages (payment, invoices, upgrades, reminders, grace and hiding).
- **Milestone 10b** (lister types and commission at listing): the commission rules designer with the simulator and the seeded rules (§19.2), the supervisor-share rules (§19.5); the broker type with its verification and the per-country switch; the declarations; purpose and declared commission in the wizard; the commission box and the consent checkbox with the server check (`terms_consent_required`); `listing_consents` with the rule and amount shown; terms v3 go live with `COMMISSION_TERMS_VERSION` set to the v3 version; `supervisor_profiles.supervisor_type`.
- **Milestone 11:** commission on deals with the rule stored at consent (§19.2), collections, supervisor shares, approvals, refunds and the screens above.

**Decided (legal & tax update):** sales tax and invoicing as above (general sales tax when registered; invoices through JoFotara, which also provides the invoice numbering).

---

## 20. Launch readiness (milestone 15)

- **Production launch guard (implemented in the legal & tax update, `server/kernel/launchChecks.ts`):** the server **refuses to start in production** while the active commission terms version is a draft (the active version is `2026-12-v1`, §19) **or any active country's legal settings are incomplete**, **or `DEV_QUICK_LOGIN` is true** (§20.2). **Legal settings** (company name in Arabic and English, commercial registration number, tax number, general sales-tax registration status — it drives the tax on commissions, §19 — the DLS/real-estate licence number, and the country's own required items): until milestone 7g they were env variables for Jordan (`COMPANY_*`, removed in 7g; the 7g migration copied their values into Jordan's record once, so they must still be set on a server when that migration runs there). **Decision (replaces "they stay in environment variables"):** from 7g they are stored **per country in the database** (`country_legal_settings`, §2.1), edited only by the super_admin with a reason, audited, with history; Jordan's env values are copied once by a migration and the env variables are removed; the guard checks the database record of every active country (a change no longer needs a restart). They are shown in the **footer** (per country) and on **invoices/statements** (milestone 11: same component, the invoice's country, copied onto each invoice record so a later change does not alter issued invoices).
- **Email:** sent through a **free-tier** provider (to be chosen; free products only), behind an `emailService` interface so the provider can change. Bilingual templates (the user's language). A sending failure never blocks the user's action, and addresses and tokens are never logged.
- **Email verification at registration:** a one-time code or link (to be chosen at the start of the milestone); tokens stored as HMAC hashes with an expiry, single use. **Unverified accounts cannot submit listings** (they can browse, save and keep drafts); the check applies from milestone 15, and until then submission is allowed without verification.
- **Password reset** by email link: single-use, short-lived token (stored hashed); the same response whether or not the email exists; a reset revokes the user's sessions (refresh-token families, §13).
- **No SMS OTP in phase 1** (SMS is always paid); listed as a later option (§12).
- **New-device login notice:** an email when someone logs in from a device not seen before (device identified by a first-party cookie id stored as a hash, plus a coarse user-agent summary); the email says how to secure the account.
- **Personal data (Jordan Personal Data Protection Law):**
  - **Export:** the user downloads their data (profile, listings, saved listings, enquiries, viewings, offers, deals and commission records) as a file.
  - **Account deletion:** the user deletes their account; their listings are archived; personal data (name, email, phones, profile) is cleared or replaced; sessions and refresh tokens are revoked. The `users` row is **anonymised, not deleted**: `audit_log` and `status_history` reference it with `ON DELETE RESTRICT`. The audit trail, status history, deals and commission records keep only non-personal references (e.g. a user id with no personal data attached) where the law allows. Enquiry, viewing and offer contact data follows the same rules on request; financing data [P2] per the consent records (§25).
  - The exact retention rules need legal review before launch.

### 20.1 Pre-launch checklist (outside the code)

Each item is confirmed and dated before launch; the lawyer's items are in §29.6.
- **Listing authority and disputes:** the "authorised to list" clause and the dispute process for listing transfers (§29.6 items 34–35, §40.1a) are approved by the lawyer and in the terms before OR-0c's listing transfer / dispute action goes live.
- **eFAWATEERcom:** biller registration, the fees, and **whether non-Jordanian cards are accepted**. If they are not, plan a card gateway for Gulf buyers (§34).
- **WhatsApp:** Meta's approval of the Arabic and English message templates (§33.3) before the `whatsapp` flag is turned on.
- **Map tiles:** the production tile source confirmed (OpenFreeMap's terms and capacity for our traffic), with a **fallback style URL in settings** so the map can be switched without a deployment (§1).
- **Meta for social publishing:** business verification and app review (§30.3).
- **`NODE_ENV=production` is set** for the app process on the VPS (§18 milestone 16).
- **Remove or confirm disabled: dev quick login.** `DEV_QUICK_LOGIN` is absent or `false` on the server, and `npm run check:client` passed on the release build (§20.2).

### 20.2 Dev quick login (development only)

A "Dev quick login" panel on `/:lang/login`, labelled **"DEVELOPMENT ONLY"**: it lists every seeded demo account (`@aqar.test`) by role with a one-line description built from its data (scope, leave, company and licence, listings, agent registration), so later seeded roles appear by themselves. One click signs in as that user with the normal session cookies and session policy (§13); no email or password is typed.

- **Enabled only when** `NODE_ENV` is not `production` **and** `DEV_QUICK_LOGIN=true` in `.env` (`.env.example`: `false`, with a warning) **and** `PUBLIC_BASE_URL` is a `localhost` or `127.0.0.1` address. With any other base URL it stays off whatever `NODE_ENV` says: the server logs a warning at startup and does not register the endpoint. It is **never a feature flag** (§32).
- **Production:** the server **refuses to start** when `DEV_QUICK_LOGIN=true` (the launch guard, `server/kernel/launchChecks.ts`), and `createServer` refuses it too.
- **Endpoint** `POST /api/v1/dev/quick-login` (`{ userId }`): **not registered at all** unless enabled (404). It accepts only active seeded `@aqar.test` accounts, is rate limited (20/min per IP) and audited (`dev_quick_login`).
- **Client build:** the panel renders only under `import.meta.env.DEV`, so production builds drop it; `npm run check:client` fails if the build contains the panel marker, the endpoint path or the variable name.
- **Seed accounts** (dev password for all): super_admin `admin@`, supervisors `sup.amman@` (Amman city), `sup.regions@` (other governorates), `sup.leave@` (Zarqa city, on leave today with `sup.regions@` as backup), owners `owner1@` (has a returned listing), `owner2@`, `owner3@`, agents `agent1@` / `agent2@` (approved company), `agent.grace@` (office licence expired 5 days ago, in its grace period), and `new.agent@` (pending agent applicant).

---

## 21. Offers (milestone 10)

- **Who:** logged-in users (not the listing's own lister) on `sale` and `rent` listings that are `published`. Exchange listings take a text **exchange proposal** instead of an amount (no minimum).
- **Minimum:** amount ≥ **X % of the listed price**, X per country (`countries.min_offer_ratio numeric(4,3)`, default `0.800`), set by the super_admin. Validated **server-side** (and in the form), 400 with a clear message: "الحد الأدنى للعرض هو {amount}" / "The minimum offer is {amount}". Rentals: on the listed rent for the listed period.
- **Flow (fixed, §26):** `submitted → under_review` (the listing's supervisor) `→ forwarded` (to the lister) `→ accepted | rejected | countered`; the supervisor can also decline before forwarding (`declined`, reason) and the bidder can `withdraw` an open offer; offers can `expire` (expiry date set by the supervisor). A **counter** is a new linked offer in the other direction (lister → bidder), relayed by the supervisor, with the same states; the chain continues until one side accepts or rejects.
- **Introduction:** forwarding an offer to the lister (`forwarded`) is a revealing event: the first one for the listing and that bidder creates the introduction record (§22.3).
- **Accepted:** the listing becomes `reserved` (§4.2) and a deal is opened (§23); the other open offers on the listing are closed (`superseded`) and their bidders informed through the supervisor. The property's other listings (the same lister's other transaction kind, e.g. its rent next to the sale) are not reserved; they close only when the deal completes (§40.1a).
- **Visibility (replaces `offers_visibility`):**
  - **Visitors and other users:** only the **number of approved offers** (forwarded or later) and the **highest approved amount** — never names, never the bidder's details.
  - **The lister:** all offers forwarded to them (amount, time, conditions; the bidder shown as "a buyer" — no contact details).
  - **The supervisor (in scope) and the super_admin:** all offers with bidder details.
  - **A bidder:** their own offers and counters.
- `offers (id, listing_id FK, bidder_id FK, parent_offer_id FK nullable (counter chain), direction ENUM[to_lister, to_bidder], amount numeric(14,3) nullable, currency, proposal_text nullable (exchange), conditions, status ENUM[submitted, under_review, forwarded, accepted, rejected, countered, declined, withdrawn, expired, superseded], status_reason, supervisor_id FK, expires_at, created_at, updated_at)`. The accepted amount is copied to the deal (§23); the asking price is never changed by an offer.
- Overdue reminders: offers `submitted`/`under_review` for more than 48 h, `forwarded` without a lister answer for more than 48 h (§26).

---

## 22. Enquiries & viewings (milestone 9)

### 22.1 Enquiries, buyer readiness and enquiry quality

**Enquiries**
- **Sources:** the **enquiry form** on the listing page (logged-in users; message, preferred contact time) and **calls/WhatsApp** received on the supervisor's number, logged by the supervisor (caller name and phone encrypted, §8). The caller's phone uses **the same phone validation as registration**: any country's valid mobile with its phone country, normalised to E.164, Jordan's rules on top, with the same keyed hash (§8).
- Assigned to the **listing's supervisor** (else the super_admin queue). Pipeline: `new → contacted → qualified → viewing_requested → offer_submitted → converted | closed | lost` (with a reason from the fixed list of lost reasons, §23.2).
- **Every enquiry is logged** and kept as **evidence of interest only**: it does not start the 12-month protection; an introduction does (§22.3, §19.6).
- Listers see only **counts** per listing, never the enquirer's details.
- `enquiries (id, listing_id FK, user_id FK nullable, source ENUM[web_form, call, whatsapp, other], contact_name_encrypted nullable, contact_phone_encrypted nullable, contact_phone_hash nullable, message, supervisor_id FK nullable, status ENUM[new, contacted, qualified, viewing_requested, offer_submitted, converted, closed, lost], status_reason, lost_reason nullable (§23.2), quality_band ENUM[high, medium, low], quality_reasons jsonb, quality_rules_version, created_at, updated_at)` (replaces the earlier call-only enquiry log).

**Buyer readiness profile** (optional; the enquiry and viewing forms encourage it with a short message)
- **Fields:** purpose; budget (min–max, in the country's currency); preferred areas; timing; financing (`cash`, `loan_approved`, `loan_pending`, `undecided`); **country of residence** (optional, any country; decision C7, replacing "in Jordan or abroad", which does not fit a multi-country platform). The value lists are fixed in config.
- **Nationality is never asked or inferred** (decision D6): not at sign-up, not in this profile, not from language, name, phone prefix, IP or behaviour. Where a country's law needs an early eligibility screen, one optional per-country question on **buyer status** (citizen, resident, non-resident, company) is added, used only for legal guidance and the deal checklist (§23.1). Nationality and identity documents are collected only in customer due diligence at the deal stage (§29.2).
- **No proof of funds** here: that belongs to customer due diligence at the deal stage (§29.2).
- **Visibility:** the user, the supervisor in scope (for that user's enquiries and viewings) and the super_admin. **Never the lister.**
- `buyer_profiles (user_id PK FK, purpose, budget_min numeric(14,3), budget_max numeric(14,3), currency, preferred_area_ids int[], timing, financing, residence_country char(2) nullable, buyer_status nullable, updated_at)` (`residence_country` is an ISO country code; milestone 9 builds it this way, no ENUM).

**Enquiry quality band** (`high` / `medium` / `low`, with the reasons shown to staff)
- **Transparent written rules**, versioned in code (`quality_rules_version` stored on the enquiry): verified contact; profile completeness; budget fit with the listing's price; how specific the request is; engagement (saves, comparisons once they exist, return visits); history: viewings attended raise the band, **no-shows can only lower it**.
- **Rules of use:**
  - Every enquiry gets the **same first response and the same deadline**, whatever its band (§26).
  - The band **never affects listing ranking**.
  - **The user and the lister never see it.**
  - A **periodic bias review** (e.g. are buyers living in another country rated lower for the same outcomes?), done by the super_admin and recorded.
- The privacy policy states that enquiries are rated from these rules (§29.6).

### 22.2 Viewings, remote viewings and viewing feedback

**Viewings**
- Request (by the user, from the listing or an enquiry) → the supervisor **proposes** time(s) → the user **confirms** → it can be **rescheduled** or **cancelled** (by either side, with reason) → after the viewing the supervisor records the **outcome** (`interested`, `not_interested`, `offer_expected`, `no_show`), the feedback (below) and notes.
- **Exact location (in-person viewings):** when a viewing is **confirmed**, the supervisor shares the exact pin, a map link and the `exact_only` address fields with that client (§4.3). The share is recorded on the appointment (`location_shared_at`, `location_shared_by`) and audited; the client sees it on their viewing page only (`private, no-store`).
- **Introduction:** the first confirmed viewing (in person or remote) of a listing by a buyer creates the introduction record (§22.3).
- `viewing_appointments (id, listing_id FK, enquiry_id FK nullable, user_id FK, supervisor_id FK, viewing_type ENUM[in_person, remote], status ENUM[requested, proposed, confirmed, rescheduled, cancelled, completed], proposed_times jsonb, scheduled_at timestamptz, location_shared_at, location_shared_by FK nullable, invoice_id FK nullable (§34), reschedule_count, outcome ENUM[interested, not_interested, offer_expected, no_show] nullable, notes, cancel_reason, created_at, updated_at)`.
- Overdue reminders: requests without a proposal for more than 48 h; feedback not recorded 24 h after the viewing (§26).

**Remote viewings**
- A viewing of type `remote`: a **video call over WhatsApp from the supervisor's work number**. The lister is **never shown or revealed** on the call.
- **Time zones:** `users.time_zone` (IANA name, default `Asia/Amman`, editable in Settings, §11). Times are stored in UTC; the buyer books and sees times in their own zone, the supervisor sees Jordan time, and each one's reminders are in their own zone.
- **No recording** by default. A recording needs the **lister's prior consent** (recorded on the listing) and is **never stored by Aqarest**.
- **No exact-location share** is needed for a remote viewing; the first confirmed remote viewing still starts the introduction protection (§22.3).
- **Fee:** the remote-viewing service fee (§19.8, flag `remote_viewing_fee`). While the fee is on, the appointment is confirmed only after its invoice is paid (§34); free until online payment is live.
- **Tour video** (optional): an **unlisted YouTube link** on the listing (`listings.tour_video_url`), added by the supervisor **with the lister's consent** (recorded), with **no people and no numbers** in it (house numbers, plates, phones). Embedded from `youtube-nocookie.com`.

**Viewing feedback** (extends the outcome; the supervisor fills it **within 24 h**)
- interest level; price opinion; location, condition, size and finishing — each suitable or not; wants to make an offer; a free note.
- `viewing_feedback (viewing_id PK FK, interest ENUM[high, medium, low, none], price_opinion ENUM[high, fair, low], location_ok bool, condition_ok bool, size_ok bool, finishing_ok bool, wants_offer bool, note, recorded_by FK, recorded_at)`; staff only.
- **The lister sees an aggregated report only** (counts per answer for the listing): no names and no free text.

### 22.3 Introduction record

The record that proves Aqarest introduced a buyer to a property (the 12-month protection, §19.6).

- **Enquiry vs introduction:** an enquiry is always logged and is evidence of interest only (§22.1). An **introduction** starts the protection. The system creates it **automatically on the first revealing event** for a listing and a buyer (one per listing and buyer; a buyer introduced through two listings of one property, e.g. its sale and its rent, has two records, §40.1a):
  - a **confirmed viewing**, in person or remote (§22.2);
  - **sharing the exact location** (§4.3);
  - **passing on an offer** to the lister (§21; from milestone 10).
  Later events for the same listing and buyer are linked to it as evidence; the protection runs 12 months from the introduction date.
- **Each introduction has:**
  - a **reference number**, `INT-<country>-<year>-<6-digit sequence per country and year>`, e.g. `INT-JO-2027-000123`;
  - the listing, the lister and the buyer (the buyer's **name and phone encrypted**, as they were at that time);
  - the date, the channel (`viewing_in_person`, `viewing_remote`, `location_share`, `offer`) and the supervisor;
  - **related persons** added by the supervisor: the buyer's relatives up to the second degree (name and relationship encrypted).
- **Integrity:** **append-only** (the same triggers as `audit_log`, §13). A **cancellation** is a new entry with a reason, by the supervisor in scope or the super_admin; adding a related person is also a new entry.
- **Notifications** (through the channel layer, §33):
  - **the lister** gets the reference number, the date and the **buyer's first name plus the initial of the family name** — never the phone or any other detail (the one exception to "listers never receive buyers' details", §8);
  - **the buyer** gets the same reference number.
- **Visibility:** the full record (names, phones, related persons) only to the supervisor in scope and the super_admin; every view of the buyer's details is audited.
- **Use:** linked to the deal and the commission in milestone 11 (`deals.introduction_id`, §23), and checked when an enquiry is lost with the reason "found another property outside Aqarest" (§23.2).
- `introductions (id bigserial, reference unique, kind ENUM[introduction, cancellation, related_person], introduction_id FK nullable (the entry it refers to), country_code, listing_id FK (the listing through which it happened), property_id FK (its property, so introductions to the same asset through other listings are found, §40.1a), lister_user_id FK, lister_organization_id FK nullable (§3.1), buyer_user_id FK, buyer_name_encrypted, buyer_phone_encrypted, buyer_phone_hash, channel, source_entity_type, source_entity_id, supervisor_id FK, introduced_at, related_name_encrypted nullable, related_relationship_encrypted nullable, reason nullable, created_by FK, created_at)`.

### 22.4 Visited badge "زارها مندوب Aqarest" / "Visited by an Aqarest supervisor"

- **When:** a visit by the **supervisor's decision**, or **on the lister's request**, handled **in order** (first come, first served), with a **monthly cap per supervisor** (per-country setting). **Free**, and it gives **no priority** in ranking or review.
- **Mobile checklist** (the back office on a phone):
  - the property exists and the pin is right — the supervisor's location is captured **with their consent** when they press the button, staff only like `point`;
  - the photos match, and **at least 2 photos are taken by the supervisor** (kept **private**, encrypted, never published);
  - size, rooms, floor and condition match;
  - visible defects;
  - a note.
- **Results:**
  - **matches** → the badge with the visit date;
  - **minor differences** → fixed through the existing edit flow (staff edit or return for changes, §9), then the badge;
  - **major differences** → a **risk flag** (§31) and the listing is **returned to the lister**.
- **Expiry:** the badge expires when the **photos, the area or the pin change**, or after **6 months** (per-country setting).
- **Listing or property:** the visit and the badge belong to the **listing** (it checks that listing's photos and claims, §40.1a); the pin and size it checks are the property's, so a staff change to the property's pin or area expires the badge on each of its listings (e.g. its sale and its rent).
- **Wording** (i18n, both languages): it confirms the **visible information on the visit date only** — **not ownership, and not freedom from mortgage or seizure** (§29.6).
- **Search:** an optional "visited" filter (§5.3).
- `listing_visits (id, listing_id FK, supervisor_id FK, requested_by ENUM[supervisor, lister], requested_at, status ENUM[requested, scheduled, completed, cancelled], visited_at, supervisor_point geography(Point,4326) nullable, checklist jsonb, result ENUM[matches, minor_differences, major_differences] nullable, note, expires_at, expired_reason nullable, created_at, updated_at)` and `listing_visit_photos` (private files, §13). Every status change in `status_history`.

---

## 23. Deals (milestone 11)

- A deal opens when an offer is accepted (listing `reserved`), or when the lister reports "sold/rented through Aqarest" (§4.2), or when the supervisor opens one from the follow-up list.
- **Flow:** `reserved → price_recorded` (the supervisor records the **final price** and **evidence**: the contract, or written confirmations — private files) `→ awaiting_confirmation` (buyer and seller confirm in their accounts, or the supervisor records each party's confirmation, with how it was given) `→ completed` (the listing becomes `sold`/`rented`; the **commission is due**, §19). A reserved deal can be `abandoned` (reason; the listing returns to `published`). A completed deal can be **cancelled only with super_admin approval** (§19).
- **Prices are kept separately:** `asking_price` (the listing's price at the time), `accepted_offer_amount` (if any), `final_price`. **Only verified final prices** (completed deals with evidence) feed analytics and price insights; asking prices and negotiated amounts are labelled as such.
- `deals (id, listing_id FK, offer_id FK nullable, buyer_user_id FK nullable, lister_user_id FK, lister_organization_id FK nullable (§3.1), consent_id FK nullable, commission_rule_id FK nullable, commission_rule_version (the rule and amount accepted at consent, copied when the deal opens, never re-matched, §19.2), supervisor_id FK, deal_type ENUM[sale, rent], asking_price, accepted_offer_amount nullable, final_price nullable, rent_period nullable, annual_amount nullable, currency, status ENUM[reserved, price_recorded, awaiting_confirmation, completed, abandoned, cancellation_requested, cancelled], evidence jsonb (private file keys), buyer_confirmed_at, buyer_confirmation_method, seller_confirmed_at, seller_confirmation_method, completed_at, final_price_verified bool, financing_offer_id nullable (§25, [P2]), status_reason, introduction_id FK nullable (§22.3), stage (§23.1), lost_reason nullable (§23.2), created_at, updated_at)`.
- **Open risk flags** on the listing are copied to the deal file for the compliance officer when the deal opens (§31.4, §29.3).
- **Other listings of the property:** a completed deal closes the property's other active listings that it makes unavailable (the same lister's, §40.1a); an abandoned deal changes nothing on them, and cancelling a completed deal does not reopen them (the lister may submit again).

### 23.1 Deal tracker: stages and checklists (milestone 11)

- **Stages**, one path from first contact to payment: `enquiry → introduction → viewing → offer → negotiation → accepted → deposit_reservation → contract → transfer_or_lease_registration → completed → commission_collected`.
  - Up to `offer`, the stage is **derived** from the existing records (enquiry §22.1, introduction §22.3, viewing §22.2, offer §21) and shown on the supervisor's pipeline for each listing and buyer.
  - From `accepted` on, the stage is **recorded on the deal** (`deals.stage`) by the supervisor, with every change in `status_history`. The deal status above stays the fixed workflow: `reserved` covers `accepted` to `transfer_or_lease_registration`, `completed` is `completed`, and `commission_collected` follows the commission's `paid` status (§19.6).
- **Checklists per stage:** configured **per country and deal type** in the settings (`deal_checklist_templates (country_code, deal_type, stage, items jsonb, valid_from)`), ticked per deal (`deal_checklist_items (deal_id, stage, item_key, done_by, done_at, note)`, audited). The templates **start empty** and are filled only **after the steps are verified** with official sources; **official procedures are never invented**.
- **Stalled-deal reminders:** the allowed delay per stage is a per-country setting; the existing reminder job (§26) flags a deal that stays in a stage longer, to its supervisor and the super_admin.

### 23.2 Lost reasons

One **fixed list** (in config, extended only by a code change) for enquiries lost (§22.1) and deals abandoned: `price_too_high`, `location_not_suitable`, `property_not_suitable`, `financing_failed`, `postponed_or_changed_mind`, `found_other_on_aqar`, **`found_other_outside_aqar`** ("found another property outside Aqarest"), `no_response`, `listing_unavailable`, `other` (with a note).

- **`found_other_outside_aqar` is checked against the introduction record:** the supervisor is shown the buyer's introductions still inside their 12-month protection (§22.3); a match is followed up as a possible deal concluded outside the platform (§19.6). Introductions outside the supervisor's scope go to the super_admin.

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
- **One shared function:** the instalment is `monthlyPayment(loan, annualRate, years)` = `L·i / (1 − (1+i)^−n)` with `i = annualRate / 12`, `n = years · 12` and `L / n` when `i = 0` (formula sheet `docs/intelligence/formulas-v7.md` §5), in the isomorphic kernel file `app/kernel/shared/mortgage.ts`. It is the **only** implementation: this calculator (browser), the estimated monthly mortgage payment of the 12b indicators (§28.2, server) and the OR-2 financial engine's PMT and debt service (§40.7; `server/modules/intelligence/reference/financial.ts` imports it instead of its own copy) all call it. Milestone 12 creates the file and moves the reference implementation's function and tests into it; a test checks the formula sheet's cases.
- Later the entry point for financing requests (below).

**Financing providers [P2]** (role `financier`)
- **Who:** licensed financial brokerage companies and licensed banks offering mortgage financing.
- **Onboarding:** an organisation account — name (ar/en), type (`bank`, `financial_broker`), licence number, regulator, countries served, logo — **approved only by the super_admin after licence verification**. The organisation has several staff users (role `financier`) and **sees only requests addressed to it**.
- **Financing request:** a logged-in user applies from the listing page (starting from the calculator): income, employer, existing obligations, down payment, requested tenor, documents (**private, encrypted**). The applicant chooses one or more financiers, or all active financiers in the country, and gives **explicit consent per financier** to share their data (consent record with time and text version — Jordan PDPL).
- **Financier access:** for each request addressed to it, the full property data needed for valuation (exact location, area, features, photos, parcel identifiers) — **never the owner's real phone**. The listing terms include the lister's consent to share property data with licensed financiers when a buyer applies for financing (§4.1, §7).
- **Financier response:** decision (`approved`, `conditionally_approved`, `rejected`, `more_info_needed`) with reason; offer details: financing amount, rate type (**interest or Islamic profit rate, fixed or variable**, labelled correctly), rate, tenor, monthly instalment, fees, conditions, offer expiry date.
- **Applicant:** compares received offers side by side and selects one; the selection is linked to the deal (`deals.financing_offer_id`). Aqarest never presents an offer as guaranteed.
- **Aqarest customer benefit:** Aqarest takes **no fee or commission from financiers**. Each financier's agreement defines an "Aqarest customer benefit" (rate discount, processing-fee waiver, or cashback on funding), stored per financier with validity dates. **Every financier response states this benefit in a separate, clearly labelled field**, shown on the offer and in the comparison. The applicant-facing text says the benefit is provided by the financier under its agreement with Aqarest, and that **Aqarest receives nothing from the financing**.
- **Controls:** every view of applicant data is audited; expected response time per financier (e.g. 3 business days) with overdue reminders; financiers see only their own requests.
- **Data model:** `financiers`, `financier_users`, `financier_benefits (validity dates)`, `financing_requests`, `financing_request_targets` (per financier, with consent), `financing_consents (text version, time)`, `financing_documents` (encrypted, private), `financing_offers`. **Prepared in phase 1** where it avoids later migrations or re-consent: the `financier` role value (milestone 7), `deals.financing_offer_id` (milestone 11, nullable; FK added in P2), and the data-sharing clause in the listing terms (next terms version, before launch). The rest is delivered in phase 2.

---

## 26. Workflows, status history & reminders

- **Workflows are fixed and predefined in code** (listing review, agent registration, enquiries, viewings, offers, deals, payments, approvals). There is **no configurable workflow, SLA or permission engine in phase 1** (§27).
- **Every status change is stored** with actor, time and reason: `status_history (id bigserial, entity_type, entity_id, from_status, to_status, actor_user_id FK nullable, reason, created_at)` — append-only like `audit_log`, so an engine can be added later without losing history.
- **Overdue reminders (simple):** a scheduled job in the app process (every 15 minutes) flags items waiting longer than their thresholds — default **48 h** for pending listing reviews, agent registrations, offers under review or awaiting the lister, viewing requests without a proposal, and payments awaiting confirmation. Overdue items are highlighted in the back office (per supervisor and for the super_admin) and, from milestone 15, emailed daily to the person responsible. Also in the same job: viewing feedback not recorded **24 h** (default) after a viewing (§22.2), **stalled deals** past their stage's delay (§23.1), and reference-deal batches awaiting approval for **48 h** (§28.9). **Every threshold is a per-country setting** (§0.1) that the super_admin edits with a reason (audited), with these defaults; until a setting exists for one, its default is a named constant in code. The listing review deadline and the deal-stage delays are already per-country settings (§4.2 B3; the job runs from milestone 7b-2 and also reassigns listing reviews at twice the deadline). Agent registrations and licence renewals show the overdue badge (default 48 h) in their queue (milestone 7c; waiting for the applicant is not overdue). **Office licence reminders** (milestone 7c, same job): every 2 days from 7 days before the DLS licence expires until a renewal is approved or the grace period ends, one in-app reminder to each agent of the office (`companies.license_reminded_on` makes it once per day).

---

## 27. Later phases

- **[P2] Financing providers** (§25).
- **[P2] Disputes:** initiation (by a party or the supervisor), assignment, evidence (private files), resolution and full history.
- **[P2] Market intelligence:** paid indicators, the Partner API, the public index and the valuation tool; see §28 (the phase 1 baseline and per-listing indicators are milestone 12b).
- **[P3] Property catalog** separate from listings: asset hierarchy (land → building → units); listings reference assets; identity resolution (identifiers, location, features) with **manual review of uncertain matches**; merge history.
- **[P3] Configurable workflow, SLA and permission engines** (built on `status_history`, §26).
- **[P3] Native mobile apps** (iOS/Android), after launch, on the same `/api/v1`.
- **After launch: LLM features** (§37) — natural-language search layer 2 (§36), the paid **AI advisor** and the free **listing assistant**.
- **[Deferred] AI restyling of listing photos** (virtual staging, redecorating): not in phase 1 or at launch; see §37.4.
- **After launch: WhatsApp live** — the channel prepared in milestone 8 is turned on per country after Meta approves the templates (§33.3).

---

## 28. Vision & data products (Aqar Intelligence)

**Aqar Intelligence** is the operating company's data line. Phase 1 starts with **market reference prices**, **reference deals from offices** and **per-listing indicators** with their history, methodology and heat maps (§28.1–28.2, §28.7–28.10). These are followed by paid market indicators for banks, developers and investors [P2]:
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
- **Platform data replaces the baseline** for an area and type once it has **30 or more approved listings**. The value then becomes the **median of approved listings** (price per m², outliers removed: outside 1.5 × IQR). **Verified final prices** from completed deals (§23) get the **highest weight**, then **approved reference deals** from offices (§28.9, weighted by their verification status: `dls_matched` above `evidence_seen` above `unverified`); asking prices count as asking prices. The baseline stays stored for history, and the indicator shows which source it used.

### 28.2 Per-listing indicators

**Phase 1 (shown from launch, milestone 12b):**
- **Asking-price index** ("مؤشر أسعار العرض" / "asking-price index"): the median asking price per m² of the comparable listings for the listing's area and type. It is **never called "market price"**.
  - **Comparables:** approved listings of the same type in the same area (the same zoning for land), published or closed in the last 12 months.
  - The area comes from the deepest area with data: the listing's area, else its city, else its governorate.
  - **"Based on completed deals"** replaces "asking prices" in the label **only** for an area and type with **at least 5 approved reference deals from at least 2 offices in the last 12 months** (§28.9), or with at least 5 verified final prices from completed deals (§23) in that period. There, the area's **asking-to-final discount** (from those deals) is applied to the listing's estimate.
- **Land: asking price vs administrative price** — the ratio of the listing's asking price per m² to the DLS administrative price (§2.4). Shown only as an **aggregate reference** (e.g. the basin's or area's median administrative price), never the parcel's own figure, which is staff only. Where market data is thin, the aggregated administrative price is the **fallback reference** for land, at **low** confidence at most.
- **The administrative-price anchor and its ratio study (OR logic review 2026-12-17, `formulas-v7.md` §3, §10).** The DLS administrative price is set for fees, revised about every three years and not tied to sale prices, so it is measured against real prices on the platform's own data, using **only DLS values verified by staff within the last 12 months** (§2.4): each month, per area and type, the median ratio ρ (price per m² over the basin's or area's median administrative price per m², by zoning), COD and PRD (IAAO ratio-study practice). It is used as an anchor in an area only with 10 or more verified observations and COD ≤ 0.30; otherwise it is ignored. A valuation resting on the anchor alone stays at **low** confidence at most. Only the median of a basin or area enters any model, never a parcel's own administrative price.
- **Valuation hygiene:** a listing is never valued by a model that saw its own price (leave-one-out), extreme prices are cleaned before fitting (`|ln(P/A) − m| > 3·1.4826·MAD`, the count recorded per area), and the distance and age scales of comparables depend on the type.
- **Price review:** a strongly deviating price is reviewed once by the supervisor after the first approval (§9); a confirmed outlier is not an error, keeps its indicators and enters the valuation with weight 0.25 (pending: weight 0). The public classification rule below is unchanged.
- **Estimated value range (v0 formula):** area median per m² × the listing's area × factors.
  - **Factors:** floor, age, finishing, size band and view. Each factor is versioned with the rules (`v0`). It is a named constant in code only until OR-0e; from then it is an `intelligence_params` value the super_admin sets (§0.1), with the code constant as the fallback.
  - **Listing fields (milestone 12b):** `finishing` (`super_deluxe`, `deluxe`, `standard`, `unfinished` — the reference-deal values, §4.1), **required for residential types** with `condition` (decision D5, §4.1), and the optional `view` (a fixed list in i18n), on the listing form.
  - **Missing input:** when a listing lacks an input (e.g. no `finishing` or `view`), that factor is neutral (1.0).
  - **Range width by confidence:** **±8 %** at high, **±15 %** at medium, **±25 %** at low. **Low confidence shows the range only** (no central figure). **Insufficient data shows no number.**
- **Confidence levels: `high`, `medium`, `low`, `insufficient`** (insufficient data), with a short explanation and a badge that **links to the methodology** (§28.8).
  - **Inputs:** the number of comparable listings; how close their prices are (dispersion); how fresh the data is; the area precision (own area, or a city/governorate fallback); the baseline source's confidence (§28.1); approved reference deals (§28.9).
  - **Initial thresholds** (per-country settings, edited by the super_admin and audited):
    - **high:** at least **15** comparables in the neighbourhood with close prices;
    - **medium:** at least **8** comparables, or a reliable baseline;
    - **low:** **3 to 7** comparables, or a baseline only;
    - **insufficient:** fewer than **3** comparables and no baseline — **no number is shown**.
  - **Baseline confidence mapping** (`market_baselines.confidence`, §28.1): `high` and `medium` count as a **reliable baseline** (medium at most on its own); `low` is a **baseline only** (low at most); `very_low` counts as **no baseline**.
  - The §28.1 rule stays: **platform data replaces the baseline at 30 or more approved listings** for an area and type.
- **Basis line** under every figure: "based on asking prices of N similar listings — updated <date>" ("based on N completed deals …" where the completed-deals label applies).
- **Public classification** (flag `public_price_classification`, §32) — replaces the former "in market ±10 %". **Neutral words only**, comparing the asking price with the estimated value range: **"ضمن النطاق / أقل من النطاق / أعلى من النطاق"** ("within / below / above the range"). **Never "opportunity"** or similar.
  - Shown **only at high or medium confidence**.
  - **Never "below the range" while the listing has an open risk flag** (§31); no classification is shown then.
  - Shown on **result cards and the listing page only, never on map pins**.
- **Estimated monthly mortgage payment:**
  - **Defaults:** 20 % down payment and the **current average bank rate**. The rate is a per-country setting kept by the super_admin, informed by the market series (§28.3), and shown with its date.
  - **Editable by the visitor:** it uses the same calculator as §25 (in the browser, nothing stored), and the indicator itself is computed with the same shared `monthlyPayment` (§25).
- **History and trend (milestone 12b, flag `price_trend`):**
  - **The listing's price history:** a small chart and list of the listing's own asking-price changes (date, amount, % change) from `price_history`, shown on the listing page only for a listing on the market, with the "asking price" label. Not the staff-only indicator snapshots (§28.7).
  - **The area trend:** the asking-price index of the listing's area and type over the last 12 months from `area_indicator_snapshots` (monthly points), one line, with the confidence, count and date of the latest point. **A point or the whole chart is hidden** below the public minimum (3 listings; area pages 5, §28.7) or at `insufficient` confidence; it is never drawn as zero or interpolated across a gap. Wording "asking-price index" only (never "market price"), with "reference estimate, not an official valuation".
- **Later indicators** appear **automatically once their data thresholds are met** (each threshold is a named constant in code until OR-0e, then an `intelligence_params` value with the code constant as the fallback, §0.1; the privacy minimums below are floors that can only be raised): rental yield, payback years, area trend, demand, expected time to sell, negotiation gap, price vs replacement cost and market timing. **An indicator is never shown without enough data:** it is hidden, not shown as zero or as a guess.
- **Labelling:** every figure is labelled **"reference estimate, not an official valuation"** (i18n, both languages).
- **Rules version:** every computed indicator stores the **rules version** it was computed with (`INTELLIGENCE_RULES_VERSION`, the same version as the published methodology, §28.8).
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

### 28.7 Indicator history (snapshots)

The history behind trends, time on market and the accuracy back-test. Both tables are **append-only** (the same triggers as `audit_log`, §13) and **staff-only**.

- **`listing_indicator_snapshots`** — one row per listing event:
  - **Events:** `published` (on approval), `price_changed` (every change of the asking price, including an accepted price proposal, §9), `closed` (archived, sold or rented) and, from milestone 12b, `monthly` (each published listing once a month).
  - **Built early** (before M-arch, §18; migration `…_listing_indicator_snapshots`), with what exists today: `id bigserial, property_id FK (RESTRICT), event (CHECK: published, price_changed, closed; 12b adds monthly), event_at, asking_price numeric(14,3) (null for exchange), currency, status, admin_area_id, property_type`. **Written by a trigger on `properties`** (`properties_indicator_snapshot`; from OR-0c PR 2 `listings_indicator_snapshot` on `listings`, with `listing_id`), so every code path is covered: `published` when the status becomes published (also back from reserved); `price_changed` when the asking price changes on a listing that has been on the market (`published_at` set), not in the same statement as a publish; `closed` when the status becomes archived, sold or rented on such a listing. Listings never on the market get none. Existing published listings got one backfilled `published` row at their `published_at`.
  - **Milestone 12b adds** the indicator columns: price per m², the area figures used, estimate low/high, confidence, classification, comparables count, open-risk-flag marker and `rules_version`.
- **`area_indicator_snapshots`** (milestone 12b) — monthly per area and property type (and zoning for land): `period` (month), `price_basis ENUM[asking, deal]`, median per m², range (low/high), count, confidence, median time on market, `rules_version`. Unique on (area, type, zoning, period, price_basis).
- **Asking prices and deal prices are always kept separate** (`price_basis`); they are never mixed in one figure.
- **Monthly job:** in the app process under a PostgreSQL advisory lock, idempotent (the unique keys), like the availability job (§26).
- **Public use:** an aggregate from these tables is public only when it covers **at least 3 listings**. Stricter minimums apply where stated: area pages need 5 listings per area and type (§6.1), and office deals need 5 deals from 2 offices (§28.9).

### 28.8 Published methodology (milestone 12b)

- **Page:** `/:lang/intelligence/methodology`, rendered from `docs/intelligence/methodology-<version>.md` (**Arabic first, then English**) with the existing terms renderer (as `/:lang/terms/commission`, §19).
- **Versions:** the file's version must equal the code's rules version (`INTELLIGENCE_RULES_VERSION`), checked by a test like `COMMISSION_TERMS_VERSION`. **Old versions stay readable** at `/:lang/intelligence/methodology/<version>`, so every stored indicator can point to the rules it used (§28.2).
- **Content:** the principles, the rules and thresholds (confidence levels, minimum counts, labels), the sources (baselines, listings, reference deals, DLS administrative prices in aggregate), the limits and the disclaimers ("reference estimate, not an official valuation"). **Exact weights and factors are not published.**
- **Every confidence badge links to it** (§28.2).

### 28.9 Reference deals from real-estate offices (milestone 12a)

Final prices from partner real-estate offices, collected on paper or Excel and approved in two steps, so that indicators can move from asking prices to completed deals.

**Data** (all staff-only)
- `partner_offices (id, country_code, name_ar, name_en, organization_id FK nullable (when the office is a registered organization, §3.1; `company_id` until milestone 7h renamed it, migration `20261218000200_partner_offices_organization`; one partner office per organization), office_admin_area_id FK, contact_phone_encrypted, sharing_consent_at, sharing_terms_version, created_by, created_at)`.
- `market_transaction_batches (id, office_id FK, form_number (printed reference, e.g. TX-FORM-000045), source ENUM[form, excel], period_from, period_to, scan_storage_key nullable (private file), status ENUM[draft, awaiting_approval, returned, approved, partially_approved, rolled_back], note, submitted_by, submitted_at, decided_by, decided_at)`.
- `market_transactions`, one row per deal:
  - `source ENUM[office_survey, platform_deal, dls]` (`office_survey` now; the others later), `office_id`, `batch_id`, `form_number`;
  - `deal_type ENUM[sale, annual_lease, investment_lease]`, `deal_date`, `property_type` (§4.1), `governorate_id`, `city_id`, `admin_area_id` (matched to `admin_areas`);
  - `final_price numeric(14,3)`, `asking_price numeric(14,3)` (at listing), currency (the country's);
  - `area_sqm` (built), `land_area_sqm`, `land_zoning`; `bedrooms`, `bathrooms`, `floor_number`, `building_age_years`, `finishing ENUM[super_deluxe, deluxe, standard, unfinished]` (the same values as listings, §4.1), `furnished`;
  - `days_on_market`; `payment_method ENUM[cash, bank_finance, owner_instalments, mixed, unknown]`;
  - `buyer_category ENUM[jordanian_resident, jordanian_abroad, gulf, other_nationality, company, unknown]`;
  - `evidence_type ENUM[sale_contract_or_title_deed, lease_contract, commission_invoice, office_records_only]`;
  - `parcel_encrypted` (village / basin / parcel, optional, encrypted), `notes`;
  - `verification_status ENUM[unverified, evidence_seen, dls_matched, rejected]`;
  - `approval_status ENUM[pending, approved, rejected]`, `rejection_reason`, `duplicate_of` nullable, `is_outlier bool`, `rolled_back_at`;
  - from OR-0c, `property_id FK nullable`: the platform **property** (never a listing) the deal is about, set only by staff on the duplicate-match screen or by the parcel key (§40.1a), so the valuation can use the asset's own history. Staff only, like the rest of the row.
- **Never stored:** names, phones or IDs of buyers or sellers.

**Printable Word form**
- A **"download form"** button for supervisors and the super_admin.
- **Generated from the same config as the platform** (property types, governorates, option lists) with a free library (e.g. `docx`, MIT), so it never drifts from the data entry.
- **Contents:** an **office cover page** (office details, period, the data-sharing terms, signature and stamp), **one page per deal** with checkboxes for the options, and a **printed reference number** (`TX-FORM-000045`).
- Arabic, with an optional English version.

**Data entry** (the same page)
- The supervisor picks or creates the office, enters the form number and enters the deals **one by one** with the same fields and lists.
- Uploads a **scan of the signed paper** (an encrypted private file, like the agent documents of 7c), **or** uploads the office's **Excel file** with the same columns as the form (a free library, e.g. `exceljs`, MIT), through the same approval path.
- **Validation errors per row.** **Area matching** uses the seed aliases (§17, §28.1), with a report of unmatched rows.
- **Duplicate check:** the same parcel, or the same area, type and size with a price within **2 %** and a date within **30 days** → marked as a possible duplicate for the reviewer.
- **Outliers are flagged, not deleted** (outside 1.5 × IQR for the area and type, §28.1).
- A **whole batch can be rolled back** (audited); its deals stop feeding indicators.

**Two-step approval**
- The supervisor **submits** the batch → `awaiting_approval`.
- The **super_admin** sees the scan next to the entries and either **approves all**, **approves some and rejects others** (a reason each), or **returns** the batch to the supervisor with a note.
- If the **super_admin entered** the batch, the **supervisor whose scope contains the office's area** approves it — **no self-approval**.
- Status history, audit, notifications, and a **48 h** reminder (§26).
- **Scope:** supervisors see only the offices in their areas (`scopeService`).
- **Only approved deals feed indicators.**

**Privacy**
- No single deal, office name or parcel is ever public.
- Public figures from these deals are **aggregates only, with at least 5 deals from at least 2 offices**.

**Use in indicators** (milestone 12b)
- Approved deals count as **final prices** in §28.1, weighted by verification status and **below verified platform deals** (§23).
- They **raise confidence** and change the label to "based on completed deals" (§28.2).
- The **asking-to-final discount** per area is applied to listing estimates (§28.2).
- An **accuracy back-test** of our estimates against them, for the methodology (§28.8).

**Archive deals from real estate companies** (OR logic review 2026-12-17, owner decisions 2026-12-18; formulas in `formulas-v7.md` §3, §6, §10)
- The owner collects sold properties from real estate companies, each with the asking price, the sold price and the address. They are **archive data**, used as a statistical reference where the rules below allow. They are **sales only**, so they never enter the price–time curve (§40.8), which would then favour quick sales.
- **Structure (the existing one):** archive deals are rows of `market_transactions` (`source = office_survey`), entered as a batch of a `partner_offices` row, whose `sharing_consent_at` records the permission to use the company's data, and approved through the two-step approval above (`approval_status` pending → approved). Addresses go through the existing area matching; the parcel, if given, is encrypted as for any deal.
- **Completeness levels follow from the fields** (none is rejected for missing fields; `deal_date` and `area_sqm` may stay empty in an archive batch): **1** asking price, final price, area and property type (staff add the type at import if missing) → the gap ĝ and the negotiation range by area and category; **2** level 1 + `deal_date` → also the closed-price index, the administrative-price ratio study (§28.2) and time-based backtests; **3** level 2 + `area_sqm` (bedrooms and age if known) → also an observation of closing value in the valuation model.
- **Weight:** the existing T2 weight **0.8** (§40.2). The MAD cleaning of §28.2 applies to them in model fitting. **One company:** with two or more sources no company supplies more than 25 % of an area's weight in a quarter.
- **Import outliers:** the existing rule above (outside 1.5 × IQR for the area and type, `is_outlier`, flagged for the reviewer, not deleted).
- **Thresholds:** anything shown outside staff needs **at least 5 deals from at least 2 offices** (the existing rule above). Internal model use may start from **one source**, with the mark "single source" and the area's reliability at most medium. The gap ĝ needs **20 deals** (median of `ln(final/asking)` over 36 months), as the negotiation range already does.
- **Privacy:** addresses are staff only and never shown (§2.4); the source company and its permission are recorded with the batch.
- **Testing:** level 3 deals have no estimate frozen before the deal, so they are a fixed external test set (the model runs on each without that deal and without anything after its date).
- **Neutrality:** none of it enters any ranking; it serves valuation, the index and price advice only. The 36 months, 20 deals and 25 % are `intelligence_params` (`or`).

### 28.10 Heat maps (milestone 12d)

- **Optional map layers:** price per m², supply, time on market; rental yield later.
- **Coloured by our area polygons** first (`admin_areas`); H3 cells later, when the data is dense enough.
- Areas or cells **without enough data are grey**, labelled "insufficient data" (below the §28.7 public minimum, or at `insufficient` confidence).
- The **confidence, count and date** are shown, with the honest labels of §28.2 ("asking prices" unless the completed-deals label applies).
- **Free**, and they **never affect ranking**.

---

## 29. AML/CFT compliance (phase 1, required at launch)

Aqarest is a real-estate business. Under Jordan's **Anti-Money Laundering and Counter Terrorist Financing Law No. 20 of 2021**, that makes it a **designated non-financial business or profession (a reporting entity)**, supervised by the **Companies Control Department** (§29.6). The items below are built in milestones 11 and 11b (§18).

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

**Listing risk flags** (§31) are a separate, listing-level set that **complements** these deal-level flags; it does not replace them. When a deal opens, the listing's open risk flags are **copied to the deal file** for the compliance officer (milestones 11 and 11b).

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

1. **Aqarest's status:** that Aqarest is a reporting entity under AML/CFT Law No. 20 of 2021 as a real-estate business, and that the Companies Control Department is the supervisor. Also the registration or notification needed before launch.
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
10. **Listing during the licence grace period** (§3): whether an agent may keep listing for the grace period after the office's DLS licence has expired (default 15 days), and what Aqarest must check or record meanwhile.
11. **Unlicensed brokers** (§19.1): may the platform publish an unlicensed broker's listings and take a share of their commission?
12. **Already in the spec:** brokerage licensing and the commission terms per country (§19), and the retention rules for personal data (§20).
13. **OpenStreetMap (ODbL):** the attribution and the share-alike obligations for the imported places and boundaries (§2.2, §35), including whether derived data (counts per listing, coverage) is a "produced work" or a "derivative database", and what must be published if so.
14. **Methodology and range wording:** the disclaimers on the methodology page, the "asking-price index" name, the confidence labels and the neutral classification "ضمن النطاق / أقل من النطاق / أعلى من النطاق" (§28.2, §28.8).
15. **Visited badge:** the wording "زارها مندوب Aqarest" and its limits (visible information on the visit date only; not ownership, mortgage or seizure), and Aqarest's liability for it (§22.4).
16. **Remote-viewing fee:** charging the buyer a service fee while the lister pays the commission, and a **clause in the terms of use** (§19.2, §19.8).
17. **Commission terms v3** (replaces `2026-12-v2` before milestone 10b; `COMMISSION_TERMS_VERSION` goes live with v3, never with v2, §19): review of the two changed clauses — 5(5) "the client never pays a commission; optional services such as the remote-viewing fee are allowed", and 5(6) "the protection starts at the first introduction (§22.3), not at the first enquiry" — and the rest of the text as carried over from v2.
18. **Buyer readiness and enquiry scoring:** the legal basis and the privacy-policy wording for the readiness profile and the enquiry quality band, and the bias review (§22.1).
19. **Reference deals from offices:** the data-sharing terms with partner offices (consent, versions, what offices may share about their clients' deals without names), and the evidence kept (§28.9).
20. **WhatsApp consent:** the opt-in and opt-out wording, the records kept, and the message templates (§33.3).
21. **Buying guides:** each guide is reviewed before publication and on its review date (§6.1).
22. **The rate in the terms:** terms v3 refer to "the rate shown and accepted at submission" instead of fixed numbers. Is a rate set by Aqarest's rules, shown in the commission box and stored with the consent, enough for the lister's agreement? And what notice is needed when the rules change for later listings (§19, §19.2, §19.4)?
23. **Complimentary subscriptions:** granting packages free of charge (tax and invoicing, equal treatment of listers, the record kept), and the terms for packages, trials, renewals, grace and hiding over-limit listings (§38, §19.3).
24. **Organization responsibility for members' listings:** whether the organization (company, office or broker) is responsible for what its members list and declare, and for the commission on them; what happens when a member is removed and their listings stay with the organization, including an organization left with no members (§3.1).
25. **Platform renamed to Aqarest:** the platform/service name changed from "عقار / AQAR" to "Aqarest" (Latin in both languages) in the terms, the privacy policy and every user-facing text; the operator stays "شركة الذكاء العقاري – Aqar Intelligence". Confirm the name-only edit of the live commission terms without a new version (`2026-12-v1`, §19; consent is recorded by version only), the trademark/name registration, and that the domain and the company name need no further notice (§14.1).
26. **Visitor behaviour signals** (§41): the PDPL basis for collecting behaviour and for profiling; the consent wording **per purpose** (behaviour analytics, personalisation, AI chat) and whether one "Allow" on the entry notice may record all of them or each must be asked on its own; whether first-party analytics needs a notice in each country; Do-Not-Track and Global Privacy Control as an opt-out (§41.4).
27. **Privacy policy for behaviour:** the text on behaviour features, next-best-action prompts, retention (raw events 60 days, features 12 months of inactivity) and saved "where to live" places (§40.10, §41.4).
28. **Bias review of behaviour features and prompts** (for example by residence country, device or language), like the enquiry review (§22.1).
29. **Supervisor behaviour signals** (§41.9): whether they need their own notice to the user.
30. **Message templates** (§41.8a): the seeded and edited texts per country and dialect, above all the consent, opt-out and "Why am I seeing this?" texts, and that no text creates pressure or suggests paid priority.
31. **Cross-border data:** storing "where to live" places; transferring behaviour data between countries; sending chat text to an external model provider (§41.14), the AI disclosure in the chat, and the 30-day retention of raw transcripts.
32. **Buyer status question:** which countries need the optional per-country question (§22.1), and multi-party swaps and their commission (§40.9).
33. **Free periods and promotions** (§38.7): equal treatment of users, invoicing and tax of free and discounted services, the notice before a free period ends, and the wording in the terms.
34. **"You are authorised to list this property" clause** (§40.1a): the wording in the terms and at submission by which the lister declares that they own the property or are authorised to list it (owner, co-owner with consent, agent with a written mandate), what proof Aqarest may ask for, and the lister's liability for a false declaration.
35. **Disputes between listers and the listing transfer** (§40.1a): the process when two parties claim the same property — the proof accepted (deed, DLS record, power of attorney, agency mandate), how long a disputed listing may be held, what each party is told (neutral texts, no contact details of the other), who decides, the appeal, the records kept, and that the outcome is not a legal ruling on ownership.

---

## 30. Social publishing and social inbox (milestone 13b)

Approved listings are posted to the company's Facebook Page and Instagram business account in each country. Comments and messages about them become enquiries for the listing's supervisor. The lister agrees to this in the terms (clause 9 of `2026-12-v2`, carried into v3, §19). It uses the Meta Graph API, which is free; no paid social tool.

### 30.1 Publishing
- **Channels:** per country, the company's **Facebook Page** and **Instagram business account**. `social_channels (id, country_code FK, platform ENUM[facebook_page, instagram_business], external_id, name, access_token_encrypted (AES-256-GCM), is_active, created_by, created_at, updated_at)`, managed by the super_admin (audited; the token is never shown again or logged).
- **When:** on **approval** (§4.2), one post per listing **per active channel of the listing's country** is queued. Posting is **asynchronous** and **never blocks or fails the approval**.
- **Queue:** a database-backed job queue run by the in-process scheduler (like the availability job, §26): retries with backoff (e.g. 1 min, 10 min, 1 h, 6 h, then `failed` for the super_admin to retry), idempotent, safe when two instances run (advisory lock).
- **Records:** `social_posts (id, listing_id FK, channel_id FK, status ENUM[queued, posted, failed, updating, deleted], external_post_id, attempts, last_error, posted_at, updated_at)`, unique `(property_id, channel_id)`.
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
- **[P2]:** Snapchat, TikTok, Telegram and WhatsApp as social channels (WhatsApp notifications are §33.3).
- Behind the `social_publishing` feature flag per country (§32).

---

## 31. Listing risk flags (milestone 7e-risk)

Staff-only warnings on a **listing** (an offer, `listing_id`, §40.1a), because each listing is reviewed and approved on its own. They complement the deal-level AML/CFT `compliance_flags` (§29.3); they do not replace them.

### 31.1 Table
- `listing_risk_flags (id, listing_id FK, type, level ENUM[info, warning, danger], source ENUM[auto, staff], status ENUM[open, resolved, dismissed], details jsonb (figures only: no listing text, no personal data), raised_by FK nullable (null = the system), raised_at, decided_by FK nullable, decided_at, reason)`; at most one **open** flag per listing and type. Checks computed from the **property** (`location_review`, `type_review`, `dls_area_mismatch`, `dls_pin_distance`, `duplicate_identifier`) are evaluated from the listing's property and raised on each of its listings under review; the offer checks (`licence_grace`, `price_below_admin_value` and the later price flags) are the listing's own. `property_id` until OR-0c (§40.1a).
- **Auto flags** are raised and re-checked by the system (on submit, on edit, on a DLS check, and by the jobs that compute them). When the condition clears, the flag is resolved by the system with the reason "condition cleared". **Staff flags** are raised by the supervisor in scope or the super_admin with a reason.
- **Resolving** needs a reason; **dismissing** needs a reason. Every change is in `status_history` and `audit_log`.

### 31.2 Flag types
- **Moved into the table in 7e-risk** (the checks of 7b–7d, same rules, same confirmations):
  - `location_review` (warning): the pin fell outside every boundary (§2.2); replaces `properties.needs_location_review`; approval still needs "location checked".
  - `type_review` (warning): the type came from the taxonomy migration (§4.1); replaces `properties.needs_type_review`.
  - `dls_area_mismatch` (warning): the DLS area check (§2.4).
  - `dls_pin_distance` (warning): the DLS pin-distance check (§2.4).
  - `duplicate_identifier` (warning): a listing with the same parcel key (§2.4); the same-building hint is `info`. **Replaced in OR-0c** by `duplicate_match` below.
  - `licence_grace` (warning): the agent's office licence is in its grace period (§3); approval still needs "renewal checked".
- **New in 7e-risk:** `price_below_admin_value` (**danger**): a sale listing's asking price is below the DLS administrative value (the latest DLS check's administrative price per m² × the DLS area), for land and for types on their own plot (§4.1); not for units in a building, whose parcel value is shared.
- **New in OR-0c:** `duplicate_match` (**danger**, blocking): the listing matches another lister's property, exactly or approximately (§40.1a). Unlike other flags it **blocks** approval and publishing while open (no confirmation can override it), the system never resolves it, and only the staff decisions of §40.1a clear it. A published listing edited into a match is pulled back to `pending` by the match check itself (the one case where a check changes a status). The lister is told only the fixed neutral texts of §40.1a, never that a flag exists.
- **Not risk flags** (they stay as they are, because the lister is told about them): the contact-details flag (§8.1) and missing DLS numbers (§2.4).
- **Later:**
  - milestone 9: `visit_major_differences` (danger) from a visit (§22.4);
  - milestone 12b: `price_far_below_range` (the asking price more than **30 %** below the estimated range, a per-country setting), `sharp_price_drop`, `lister_multiple_low_prices` (one lister with several abnormally low prices) and `new_lister_cheap_first_listing` (a new lister whose first listing is very cheap);
  - milestone 14: `image_duplicate` (image fingerprints matching another listing).

### 31.3 Review and bulk approve
- The queue and the review screen show the open flags with their level and details.
- **Danger:** approval needs an **explicit supervisor confirmation with a note** (audited), like "location checked".
- **Bulk approve** (flag `bulk_approve`) **skips** any listing with an open `warning` or `danger` flag and lists the reason; `info` flags never block.
- A flag never changes the status by itself; the reviewer decides (approve, return, reject). The one exception is `duplicate_match` on a published listing (§40.1a).
- **Bulk approve** also skips any listing with an open `duplicate_match` flag, and single approval refuses it.

### 31.4 Privacy and the deal file
- **Staff only:** the supervisor in scope, the super_admin and, for the deal file, the compliance officer. **The lister is never told** about a flag: no notification, no reason text, no loader data; a return for changes names only the fields to change (§4.2).
- **Deal file:** when a deal opens, the listing's open flags are copied to it for the compliance officer (§29.3, milestones 11 and 11b).

---

## 32. Feature flags (milestone 7f-flags)

### 32.1 Table and resolution
- `feature_flags (id, key, level ENUM[global, environment, country, user_group, user], level_value (environment name, country code, group key e.g. `role:supervisor`, or user id; null for global), enabled bool, kill_switch bool default false, reason, updated_by FK, updated_at)`, unique `(key, level, level_value)` (nulls not distinct). **Built (7f-flags):** the kill switch sits on the flag's global row; `enabled` is null on a global row that carries only the kill switch, so lifting the kill switch never leaves a value nobody set. User groups are the roles (`role:super_admin`, `role:supervisor`, `role:agent`, `role:owner`); when several rows match at one level, off wins.
- **Resolution:** a **kill switch** on the flag turns it off everywhere and overrides every level. Otherwise the **most specific level wins**: user → user group → country → environment → global → the code default.
- **Code defaults** live in one registry in code (`app/kernel/shared/featureFlags.ts`, the app kernel's isomorphic part: key, kind feature / engine / AI, whether its code is built yet, the planned level, default per environment; names and descriptions in i18n `admin.flags.keys.*`). **A new feature is off in production and on in development** by default; staging follows production. An unknown key fails the tests (a type error, a thrown error at runtime, and a test that every key named in the code is registered).
- **`ai.master_kill_switch`** is a flag like the others whose *on* means "every AI flag (kind `ai`: `agent_chat`, `listing_assistant`) is off", resolved for the same user, country and environment.

### 32.2 Changes and reading
- **Only the super_admin** changes a flag, with a **required reason**; every change is audited (`feature_flag_changed`, before/after).
- **Read from memory**, refreshed **every minute** from the table (and at once in the process that made the change); **no external service**. Reads are synchronous: `isFeatureEnabled(key, { user, country })` (`server/kernel/services/featureFlagService.ts`; loaders through `~/kernel/index.server`); routers check per request, so a change needs no restart.
- The UI gets only the booleans it needs, through the root loader (`flags`: registry entries marked `client`; `useFeatureFlag`).
- **The screen:** `/:lang/backoffice/flags` (super_admin; API `GET|POST /api/v1/backoffice/flags`, `POST /api/v1/backoffice/flags/kill-switch`): every flag with its defaults, the values set per level with who, when and why, what it resolves to per environment, a form to set or remove a value at a level, and the kill switch.

### 32.3 Behaviour and limits
- **When a flag is off, the feature hides gracefully:** no dead buttons, no empty sections; its endpoints answer as if it did not exist. **Each feature has a test that the platform works with it off.**
- **Existing numeric settings stay in `countries`** (deadlines, thresholds); commission and share rates are commission rules (§19.2); engine parameters are `intelligence_params` (§40); flags are on/off only. Which kind of value goes where, and what is never switchable, is the admin-control rule (§0.1).
- **Flags are not entitlements** (§38): a flag turns a feature on or off for the platform, an environment or a country; an entitlement decides which users or organizations may use it. A paid feature needs both.
- **Flags never control security settings:** `DEV_QUICK_LOGIN` and similar switches stay environment-only, with their startup guards (§13).

### 32.4 First flags
| Key | Level used | Default (production) |
|---|---|---|
| `whatsapp` | country | off until Meta approves the templates, after launch (§33.3) |
| `social_publishing` | country | off until Meta app review (§30) |
| `public_price_classification` | global / country | off until 12b is reviewed (§28.2) |
| `nearby_places` | country | off until coverage is checked (§35) |
| `alerts` | global | off until milestone 8 ships (§33) |
| `bulk_approve` | global | on (built in 7d) |
| `brokers` | country | off; **moved** from the planned `countries.brokers_enabled`, which was never built (§19.1) |
| `remote_viewing_fee` | country | off until `payments_live` (§19.8) |
| `payments_live` | global / environment | off until the eFAWATEERcom contract is signed (§34) |
| `closed_prices` | country | off until 12b data meets the §5.7 thresholds |
| `price_trend` | country | off until 12b is reviewed (§28.2) |
| `listing_reports` | global | off until supervisors are ready to handle reports (§9, §10) |
| `travel_times` | country | off until the routing service and its coverage are checked (§35.1) |
| `cost_calculator` | country | off until the country's cost rates are set and reviewed (12e) |
| `coming_soon` | global | off until 12e is reviewed |
| `similar_listings_v2` | global | off until 12e is reviewed |
| `behavior_events` | global / country | off until OR-0d is reviewed and lawyer items 26–27 are answered (§41) |
| `behavior_nudges` | country | off until OR-6 is reviewed (§41.8) |
| `behavior_staff_signals` | country | off until after milestone 9 and lawyer item 29 (§41.9) |
| `investor_interest` | country | off until the country passes the data threshold (§41.12) |
| `opportunity_score` | country | off until the country passes its data threshold and the wording review, like `investor_interest`; shown only with the package key `ai_investor` too (§40.6) |
| `trending_rail` | global / country | off until reviewed: the "Trending in your area" rail (§40.3) |
| `suggested_for_you` | global | off until OR-1 is reviewed (§40.3) |
| `mmr_variety` | global | off until OR-1 is reviewed (§40.11) |
| `listing_quality` | global | off until OR-3 is reviewed (§40.16) |
| `decision_workspace` | global | off until OR-4 is reviewed (§40.17) |
| `shared_reports` | global | off until OR-4 is reviewed (§40.17) |
| `agent_chat` | country | off until AI-2 is reviewed and lawyer item 31 is answered (§41.14); `ai.master_kill_switch` also turns it off |
| `ai.master_kill_switch` | global / environment | off; **on** turns every AI flag off at once (§40.1, §41.14) |
| `listing_intake` | global / country | off; the intake steps of the wizard (§7; was the env switch `LISTING_INTAKE`) |
| `listing_assistant` | global / country | off until AI-3 (§37.0, §37.3; an AI flag; was `LISTING_ASSISTANT`) |
| `reference_deals` | global | off until 12a is reviewed (§28.9; was `REFERENCE_DEALS`) |
| `price_indicator` | country | off until 12b is reviewed: the listing page's price indicator (§28.2) |
| `visited_badge` | country | off until milestone 9 and lawyer item 15 (§22.4) |
| `nl_search` | global / country | off until 4c is reviewed (§36) |
| `heat_maps` | country | off until 12d is reviewed (§28.10) |
| `best_fit_sort` | global | off until OR-1 is reviewed (§40.3) |
| `for_you` | global | off until OR-1 is reviewed: the "for you" page, "Best fit for me" and the learning behind them (§40.3–40.4) |
| `where_to_live` | country | off until OR-1b is reviewed (§40.10) |
| `investment_analysis` | country | off until OR-2 is reviewed (§40.6–40.7) |
| `advertiser_insights` | country | off until OR-3 is reviewed (§40.8) |
| `or_reports` | global | off until OR-4 is reviewed (§40.1) |
| `data_coverage` | global | off until OR-5 is reviewed (§40.18) |
| `exchange_matching` | country | off until OR-7 and its legal review (§40.9) |
| `viewing_tours` | country | off until OR-8 is reviewed (§40.11) |
| `nl_search_ai` | global / country | off until AI-3 (§37.1); an AI flag |
| `listing_translation` | global / country | off until AI-3 (§37.3); an AI flag |
| `ai_explanations` | global | off until AI-3 (§37.0); an AI flag |
| `default_country_by_region` | global / environment | off until a second country is active; on in development and staging (§2.1 "Default country") |
| `duplicate_match_check` | global / country | off until OR-0c PR 6 is reviewed: the instant match check (create, submit, edits of location / type / area / identifiers, approval), the exact-match link at creation, the blocking `duplicate_match` flag, the staff matches panel and the lister's transfer request (§40.1a) |

**Not built = off.** A flag whose milestone is not built yet (`built: false` in the registry) resolves to off everywhere, whatever its default or the values set; the milestone that builds the feature sets `built: true`. This is the one gate for parts that are designed but wait for a milestone: save search and Watch listing read `alerts`, the closed-prices tab `closed_prices`, the price indicator `price_indicator` and the visited badge `visited_badge` (the `NOT_YET` maps in `app/modules/search/notYet.ts` and `app/modules/listings/notYet.ts` only name the flag). Values can be set ahead of time; the screen shows "not built yet".

**Flags still to come (registered by the milestone that builds the feature, §18):**
- **milestone 10 (offers)** registers a country-level `offers` flag;
- **milestone 9** registers flags for viewings and remote viewings as needed (`visited_badge` and `remote_viewing_fee` are already registered);
- **milestone 9c** registers none beyond `payments_live`: who may use a package feature is decided by entitlements (§38), not flags.

The purely visual changes of UI-1 … UI-4 and the static "How we order" page (§5.7) have no flag, like the redesign itself. A feature that shows data or accepts input has one, off in production.

---

## 33. Saved searches, alerts and notification channels (milestone 8; email in 15)

### 33.1 Saved searches and followed listings
- **Free for registered users:** up to **10 saved searches** and **50 followed listings** (saved listings with price alerts on; per-country settings).
- **A saved search** stores the map search state (the shared schema, §5.4: filters, area, view or drawn polygon, text): `saved_searches (id, user_id FK, country_code, name, params jsonb (validated by the map-search schema), frequency ENUM[instant, daily, weekly] default daily, last_notified_at, created_at)`. **"Follow this area"** (§6.1) is a saved search on that area.
- **Followed listings** are favorites (`saved_properties`, §11) with **price alerts on** (`saved_properties.price_alerts bool`). A favorite references the **listing** (`saved_properties.listing_id`, §40.1a): the price and status it follows are the offer's. A saved search matches listings. **Saving stays unlimited**, as today; the cap of **50** applies only to saved listings with price alerts on.
- **Alerts** (flag `alerts`): a **new listing matching** a saved search, and a **price drop of 2 % or more** on a followed listing or a saved-search match. Frequency **instant, daily or weekly**; **default daily** (digests by the in-process job). **Instant** needs the `instant_alerts` entitlement from milestone 9c (§38); daily and weekly stay free. Milestone 8 builds instant for everyone. When 9c ships, instant alerts of users without the entitlement fall back to daily, and the users are told.
- **The lister's dashboard** shows the **aggregated count** of saved searches matching each listing — never who.
- **"Watch listing"** is the interface name of a **followed listing**: the same feature and the same table (UI-3 designs the button, §10; milestone 8 turns it on).
- **Statistics:** saved searches are used **only aggregated and anonymous** (stated in the privacy policy).
- **Monthly area summary** for followed areas comes with milestone 12b (§28.7).

### 33.2 Channel layer
- **Every notification** goes through one layer (`notificationService.notify`, milestone 7b) that picks the channels: **in-app** (always), **email** (milestone 15) and **WhatsApp** (prepared in milestone 8, off).
- Per-user, per-channel **opt-in records**: `notification_channel_consents (id, user_id FK, channel ENUM[email, whatsapp], opted_in bool, source (e.g. account settings, WhatsApp reply), recorded_at)`, append-only; the latest row counts.

### 33.3 WhatsApp (prepared now, off)
- **Explicit opt-in per channel**, with the time and the source recorded; **opt-out** by replying **"إيقاف"** or from the account.
- **Verified phone only:** a WhatsApp message is sent only to a phone the user confirmed by replying to the opt-in message on WhatsApp (no SMS, §20).
- **Templates** in Arabic and English, stored in the settings, ready for **Meta's approval**.
- **Limits:** a per-user message cap (setting); the **daily digest is the default** on WhatsApp.
- **Provider:** Meta's WhatsApp Cloud API (a paid exception, §0) behind an interface; a **mock provider** in development and tests.
- **Flag `whatsapp` per country**, off until the templates are approved, after launch (§20.1).
- WhatsApp as a **social publishing or social inbox** channel stays [P2] (§30.3).

---

## 34. Payments (milestone 9b)

- **Provider-agnostic payment layer** (create a bill, receive a notification, reconcile). The first provider is **eFAWATEERcom**, with Aqarest registered as a **biller**; a card gateway can be added later (§20.1).
- **Unified invoices:** `invoices (id, number unique (the payment number the payer uses), kind ENUM[commission, subscription, viewing_fee] (the AI advisor is a package, §38), entity_type ENUM[commission, subscription, viewing_appointment], entity_id (never a property or a listing directly: a commission reaches its listing through the deal, a viewing fee through the appointment, §40.1a), payer_user_id FK nullable, payer_organization_id FK nullable (one of the two, §3.1), amount_net numeric(14,3), tax_rate, tax_amount, amount_total numeric(14,3), currency, due_at, status ENUM[issued, paid, expired, refunded], provider, provider_reference, paid_at, jofotara_invoice_number, jofotara_qr, created_at, updated_at)`. Status changes in `status_history`.
- **Paying an invoice unlocks what it is for:** it confirms the viewing (§22.2), activates the subscription and its entitlements (§38; this unhides the short-term listings, §19.3), or closes the commission collection (§19.6).
- **Payment notifications** from the provider: **verified signature**, **idempotent** (unique provider event id, stored append-only in `payment_events`). A provider-confirmed payment is recorded as a confirmed payment (method `efawateercom`) without the manual super_admin confirmation.
- **Daily automatic reconciliation** against the provider's report; **any difference is flagged** to the super_admin.
- **JoFotara:** each paid invoice is **prepared** for JoFotara (the data an invoice needs); issuing stays **manual** in phase 1 (§19.6).
- **Mock provider** for development and tests; the **real channel stays off** (`payments_live`) until the contract is signed. Live **before launch**.
- **Manual fallback:** bank transfer / CliQ with proof, confirmed by the super_admin (§19.6), stays.
- **Refunds** follow the approvals of §19.7.

---

## 35. Nearby places (milestone 12c)

- **Data:** OpenStreetMap places for Jordan, **imported into PostGIS** like the boundaries (`scripts/import-places.ts` from files in `data/places/{country}/`, with a `SOURCES.md`). **No external service at search time.**
  - `places (id, country_code, category, name_ar, name_en, point geography(Point,4326), source ENUM[osm, manual], source_ref, added_by FK nullable, is_active, imported_at)`.
  - **Categories** (the OSM tags per category in config): schools, universities, hospitals and clinics, pharmacies, supermarkets and malls, mosques and churches, parks, fuel stations, bus stops, main roads.
- **Per listing and category:** counts within **500 m, 1 km and 2 km**, and the **nearest place with its distance**: `listing_nearby_places (property_id FK, category, count_500, count_1000, count_2000, nearest_place_id, nearest_distance_m, computed_at)`.
  - **Computed** on publish, on a pin move and monthly, **from the exact point** (CLAUDE.md rule 2), so the table is staff-only.
- **Public display** (flag `nearby_places`): **rounded distances** ("less than 500 m", "about 1 km", "about 2 km") and the counts, **no direction**, **no place markers on the map** and no place names, so the exact point can't be worked out. **Staff see the exact values.**
- **Labels:** "straight-line distance" and "source: OpenStreetMap, may be incomplete".
- **Coverage:** a coverage report per area and category. In weak areas the filter is **hidden or carries a warning**.
- **Supervisors can add a missing place** in their scope, marked `manual` (audited).
- **Search filter from the start** for schools, mosques, hospitals and supermarkets (§5.3).
- **Licence:** ODbL attribution ("© OpenStreetMap contributors") and the share-alike questions (§29.6).

### 35.1 Distances and travel time (milestone 12c; flag `travel_times`)
- **Self-hosted routing, free and open source:** a routing engine (**OSRM or Valhalla**, chosen in a short spike at the start of 12c by memory and build time on the VPS) runs **on the same VPS, bound to localhost**, on the same OpenStreetMap extract of the country as the places (§35). **No external routing, directions or map service**, at search time or ever (§0); the data is refreshed with the places import. Car and walking only; no public transport.
- **Per listing and category:** the road distance and travel time to the **nearest place** of each category (§35), computed with the places, **from the exact point** (CLAUDE.md rule 2), so the stored values are **staff-only**.
- **Public output is rounded, like the straight-line distances:** travel time in **bands of 5 minutes** ("أقل من 5 دقائق" / "under 5 min", "about 10 min" …), road distance in the bands of §35, **no route geometry, no direction, no place names or markers**; labelled "estimated, by car / on foot" and "source: OpenStreetMap, may be incomplete". Hidden or with a warning where the routing coverage is weak.
- **"Travel time to a place I choose"** (listing page): the visitor picks a destination on the map or by area name; the time is computed **from the listing's `display_point`** (already public), **never from the true point**, so that repeated queries cannot reveal it. The answer is a rounded band, nothing is stored or logged with the destination, and requests are rate-limited per IP (§13).
- **Staff** see the exact values and the route's length on the review screen.
- **Failure:** if the routing service is down or slow, the section is simply hidden; the page never waits for it.
- **Saved "where to live" places are the one stored destination** (§40.10, decision D3, amending the rule above): a user may save places such as work or school **only with consent**, **rounded to 200 m**, **encrypted at rest**, deletable at any time (Settings, §11), **never written to events or logs**, never sent to an LLM, and never shown to staff or listers. The "place I choose" destination on the listing page is still never stored or logged.
- **For matching and "where to live"** (§40.3, §40.10) the travel time is always computed from the listing's **`display_point`**, and the amenity criterion uses the **stored public distance bands** (§35), never the true point or the staff-only exact values (CLAUDE.md rule 2).

---

## 36. Natural-language search (milestone 4c, after 12c)

- **Layer 1: a free rule-based parser** in the existing search box (§5.6), PostgreSQL and code only. It reads:
  - **prices and currency:** "120 ألف", "مية وعشرين", "مش أكثر من", ranges;
  - **rooms:** "3 نوم", "غرفتين";
  - **purpose and rent period;**
  - **areas**, with "أو" for several;
  - **types** from the taxonomy (§4.1, extending the type words of §5.6);
  - **nearby places** (§35);
  - **features** (amenities);
  - **Jordanian and Gulf dialect words.**
- **Results:** the extracted filters appear as **removable chips** (the same URL parameters as the filters); **text that is not parsed stays plain text search** (`q`).
- **Test set:** 200 real sentences in Arabic and English, kept in the repo, with the **accuracy measured** and reported on every change.
- **Free**, with a **fair-use limit** (e.g. **30 a day for visitors**), counted on the queries that reach layer 2.
- **Layer 2** (after launch): an optional LLM, §37.1.

---

## 37. LLM features

### 37.0 Timing (owner decision, 2026-12-15)
- **Before launch:** only the **conversational AI**: AI-1 (the provider interface, read-only OR and report tools, the usage ledger §38.8) and AI-2 (the agent chat of §41.14, entitlement `ai_advisor`, flag `agent_chat`), after OR-6 in the build order (§18). During the launch free period (§0, §38.7) it is the only AI feature offered.
- **After launch:** everything else in this section (natural-language search layer 2, the listing assistant's translation and cleaning, AI explanations) and the other AI features of the packages (§38.1).
- The common rules below apply to both. The listing assistant's field extraction, already built behind the `listing_assistant` flag (§37.3), stays off in production until AI-3.

**Common rules** for every LLM feature:
- Each is behind its **feature flag** (§32) and off unless `LLM_API_KEY` is set.
- A **small model with caching**; a **monthly cost cap** (setting) that **switches the feature off** when reached.
- **Outputs are validated** (Zod, the same schemas as the site) before use; an invalid output is dropped.
- **Never sent to the provider:** phones, lister data, buyers' data or any personal data; listing text is cleaned with the contact-details detector (§8.1) first.
- They **never affect ranking or the supervisor's service**.
- The provider is one of the approved paid exceptions (§0).

### 37.1 Natural-language search, layer 2
Called **only when the rule-based parser fails on an important part** of the query (§36); returns **only validated filters**.

### 37.2 AI advisor (the conversational AI; contract in §41.14)
- A conversation that understands the buyer's needs, **matching with reasons**, the analysis of one listing, a **comparison of up to 3**, an investment analysis, an area report and alternative areas — from the same public data and indicators as the site (§28).
- **One complete free trial per verified account**, the same quality as paid (the package's trial, §38), then the package offer.
- **A monthly package** with the `ai_advisor` entitlement and a fair-use limit (§38); no "AI units" for now. Paid through an invoice of kind `subscription` (§34). Free for everyone during a free period that grants `ai_advisor` (§38.7).
- **How it works** is the agent chat contract of §41.14: the OR decides and computes, the agent only phrases and delivers, with a grounding check on every number. Every turn writes the usage ledger (§38.8).

### 37.3 Listing assistant (free for listers)
- **Extracts fields** from a pasted description; the **lister confirms each field**. **Translates** titles and descriptions (setting the `*_machine_translated` flags, §4.1). **Cleans contact details** out of the text (§8.1).
- **Never invents values**: a field it cannot read stays empty.
- **Free, with a daily limit** per lister.
- **Prepared in milestone 8:** the primary language with the other optional, the `*_machine_translated` flags, and the review step showing which fields the assistant filled (§4.1, §7).
- **Field extraction built early** (listing intake phase 2, §7 "Listing assistant", 2026-12-13): extraction and the "assistant filled" marks only; translation and the contact-detail cleaning of the lister's own text remain for AI-3. Settings for now in env: `LLM_MODEL` (default a small model), `LLM_MONTHLY_COST_CAP_USD`, the per-token prices, `LISTING_ASSISTANT_DAILY_LIMIT`; `LLM_PROVIDER=mock` is an offline rule-based stand-in honoured in development only.

### 37.3a Appendix — listing intake fields and their future price weight (forward documentation)

**No runtime effect yet.** The listing intake facts (§7, phase 1) exist in the schema with **no price weight assigned**: OR (§40) has not shipped, so no indicator, estimate, ranking or report reads them. This appendix records how they are to be classified once **OR-0a onward** ship.

| Field(s) | Stored in | Classification (decide at OR-0a+) |
|---|---|---|
| `ownership_status`, `shared_fraction_numerator/denominator`, `shared_co_owners_count` | `properties` | to classify |
| `area_basis`, `land_area_basis` | `properties` | to classify |
| `construction_status`, `expected_delivery_date` | `properties` | to classify |
| `price_state` | `properties` (`reduced` read against `price_history`) | to classify |
| `payment_plan` (down payment, monthly instalment, months, delivery-linked balance %) | `listing_payment_plans` | to classify |
| `registration_fee_exempt` | `properties` | to classify |
| `fixture_brand`, `mixer_origin`, `security_door_type`, `furniture_brand`, `furniture_has_warranty`, `home_systems_quality_index`, `finishes_notes`; furnishing = `properties.furnished` | `listing_finishes` | to classify |
| `lister_type` (developer / owner / broker) | `properties` | **no price weight (operational only), fixed now** |

- **When OR-0a onward ship, each field above gets exactly one of:** (1) a **hedonic regressor** in the §40.5 valuation model, (2) a fixed **`intelligence_params` adjustment** (versioned, OR-0e), or (3) **no price weight** (operational only). The classification and its reason are recorded here and in the model's rules version.
- **`lister_type` is decided now:** operational only. It never enters `rank_inputs_v` / `badge_inputs_v` (OR-0e), MatchScore, any ranking or ordering, or any price computation (§40 neutrality); `server/modules/search/neutrality.test.ts` fails if the search or intelligence code reads it. It is separate from the §19.1 lister types (direct owner / real-estate company / broker, milestone 10b), which are about registration and commission.
- Per-room details (air conditioning per room, water-tank sizes) stay free text in `finishes_notes` until a later version splits them; `home_systems_quality_index` is the single rolled-up 1–5 score.
- Free-text / AI extraction of these fields (the listing assistant, §37.3) is phase 2 and follows §37.3: the lister confirms each field and the assistant never invents a value. Built 2026-12-13 (§7 "Listing assistant"); it fills fields only and changes no classification above.

### 37.4 AI restyling of listing photos (deferred, not planned for phase 1)
Virtual staging or redecorating a listing's photos with an image model is **deferred**, with no milestone:
- it needs an **image-generation provider**, a recurring cost beyond the one approved LLM exception (§0), and storage of generated images;
- a restyled photo **misrepresents the property** unless clearly marked, which is a trust and consumer-protection risk for a platform whose value is honest listings (§28.2, §29.6).

If it is ever built, it needs a contract, a lawyer review (§29.6) and these rules: the **original photo is always the one shown first**; any generated image carries a visible "AI-generated" label; it is off by default and behind a flag; it never changes ranking, review or the supervisor's visit; and it follows the common rules above (cost cap, no personal data to the provider).

---

## 38. Packages, subscriptions and entitlements (milestone 9c)

Paid packages give a user or an organization **entitlements**: the right to use a feature, or a numeric limit on it. They replace the fixed short-term tiers (§19.3) and the AI advisor's own plan (§37.2).

### 38.1 Feature catalog (in code)
- **One registry in code** (kernel, `app/kernel/shared/entitlements.ts`). Each feature has:
  - a stable **key**;
  - a description in Arabic and English;
  - a **type**: `switch` (on/off) or `limit` (a number; no number = unlimited);
  - the **module that enforces it**.
- **An unknown key fails the tests**, as for feature flags (§32).
- **The keys** (the one list: §18's 9c entry, the packages of §38.2 and the launch promotion of §38.7 refer to it; a new key is added here first):

  | Key | Type | Enforced by | Notes |
  |---|---|---|---|
  | `short_term_listings` | limit | listings (submission) | short-term listings posted per subscription year (§19.3) |
  | `org_seats` | limit | organizations & licences | active members of an organization (§3.1) |
  | `ai_advisor` | switch | intelligence (the conversational AI, AI-2, §37.0, §41.14) | the only AI key in the launch free period |
  | `instant_alerts` | switch | search & map (alerts, §33.1) | |
  | `market_reports` | switch | intelligence | paid market reports (§28) |
  | `partner_api` | switch | intelligence [P2] (§28.4) | |
  | `ai_decision` | switch | intelligence (OR-4, §40.17) | the OR analysis in the decision workspace: comparisons with value ranges and comparables, decision reports |
  | `ai_investor` | switch | intelligence (OR-2) | yield, cash flow, scenarios, NPV / IRR, investment comparison and opportunity monitoring (wording §40.14) |
  | `ai_pro` | switch | intelligence (OR-3) | advertiser and office analytics beyond the free lister statistics (12e) and the free quality score (§40.16) |
  | `report_credits` | limit | intelligence (OR-4) | one-off reports (valuation, investment, area, portfolio, comparison) per subscription |
  | `monitored_properties` | limit | intelligence (OR-6) | properties whose analysis is refreshed and alerted on material change |

- **Adding up limits:** for `report_credits` and `monitored_properties` the limits of all the subscriber's active subscriptions **add up** (an add-on adds to a tier); for every other limit key the largest one applies.
- **What never uses AI credit:** map moves, filters, pagination, text search and other ordinary searches cost nothing and are never counted (§38.8).

### 38.2 Packages (super_admin)
- `packages`:
  - `id`, `group_id`, `version`;
  - `name_ar`, `name_en`, `description_ar`, `description_en`;
  - `country_code` (the currency comes from the country, §24), `price numeric(14,3)`;
  - `billing_period ENUM[monthly, yearly, one_off]`;
  - `audience ENUM[owner, agent, organization, buyer]`;
  - `available_from`, `available_until` (nullable);
  - `trial_days` (nullable);
  - `status ENUM[draft, active, retired]`;
  - `created_by`, `created_at`.
- `package_features (package_id FK, feature_key, enabled bool, limit_value int nullable)`.
- **AI packages (hybrid model, seeded as drafts in 9c):** tiers and add-ons are ordinary packages built from the keys above, so the super_admin sets their prices, limits, audiences and trials; nothing about them is fixed in code. Seeded **as `draft`, with no price**, as a starting point:

  | Draft package | Audience | Keys |
  |---|---|---|
  | Smart Discover | buyer | `ai_advisor`, `instant_alerts`, `monitored_properties` (small) |
  | Smart Decision | buyer | Smart Discover + `ai_decision`, `report_credits` |
  | Investor Intelligence | buyer | Smart Decision + `ai_investor` |
  | Professional | agent, organization | `ai_pro`, `market_reports`, `report_credits` |
  | Add-on reports / monitoring | any | `one_off` packages carrying only `report_credits` or `monitored_properties` |

  The "one free integrated session" of the proposal is the package trial (§37.2, §38.3).
- **Screens:**
  - create, edit, retire;
  - packages are shown to buyers only in their audience and country, between their availability dates.
- **Versions:**
  - editing a package that has subscribers creates a **new version**;
  - **active subscribers keep the version they bought until they renew**, and renew into the current version;
  - old versions stay readable.
- **Audit:** every change is audited (`package_changed`, before/after) with a reason.

### 38.3 Subscriptions
- `subscriptions`:
  - `id`, `package_id FK` (the exact version);
  - the subscriber: `user_id FK nullable`, `organization_id FK nullable` (exactly one of the two);
  - `country_code`, `starts_at`, `ends_at`;
  - `status ENUM[pending_payment, trial, active, grace, expired, cancelled]`;
  - `source ENUM[purchase, complimentary]`, `invoice_id FK nullable`;
  - `granted_by FK nullable`, `grant_reason`;
  - `upgraded_from_id FK nullable`, `reminded_at`, `created_at`, `updated_at`.
  - Status changes go in `status_history`.
- **Two ways to get one:**
  - **Purchase:** through an invoice of kind `subscription` (§34). Paying it makes the subscription active.
  - **Complimentary:** granted by the super_admin with a **required reason**, audited (`subscription_granted`), no invoice.
- **Trial:** a package's trial, once per user or organization per package group.
- **Organizations:** an organization's subscription covers **all its members** (§3.1). Any member buys or changes it (members have equal rights).
- **Lifecycle:**
  - entitlements turn on automatically when the subscription becomes `active` (or `trial`);
  - a **reminder** one week before the end;
  - a **7-day grace period** (still on);
  - then `expired`, and the entitlements turn off.
  - **Over-limit items are hidden, not deleted** (as in §19.3) until the subscriber renews or upgrades.
- **Upgrade:** to a larger package of the same audience and country; the price difference, keeping the end date.

### 38.4 The entitlement service (kernel)
- **One kernel service** answers:
  - `can(user, feature)` → boolean;
  - `limit(user, feature)` → number or unlimited;
  - both **including the user's organization membership** (§3.1): the user's own subscriptions and their organization's.
- **The kernel imports no module (§15):** it reads subscriptions and memberships through ports (`SubscriptionDirectory` from payments, `OrganizationDirectory` from organizations & licences), injected by the composition root. Results are cached per request.
- **Every module checks entitlements only through this service**, never by reading `subscriptions` or `package_features`.
- **Errors:** a refused action answers `403 entitlement_required` (`409 subscription_limit_reached` at a limit); the UI shows the package offer, not a dead button.
- **Feature flags stay separate** (§32):
  - a **flag** turns a feature on or off for the platform, an environment or a country;
  - an **entitlement** decides **who** may use it;
  - a paid feature needs both: flag on, and the user entitled.

### 38.5 Neutrality (unchanged rule)
- **No feature, package or subscription may change search ranking, pin prominence or a listing's visibility to the public.**
- **There is no featured, promoted, boosted or sponsored listing state of any kind; ordering is by the user's chosen sort only.** `server/modules/search/neutrality.test.ts` fails if such a field appears in the search or listing DTOs or is used to order results.
- The only visibility effect is the lister's own short-term listings being hidden when their package lapses or is over its limit (§19.3). That is a missing payment, not a ranking.
- **A test fails if an entitlement key, or the entitlement service, is used in the search and ranking code** (the search & map module, and the listing order of the map and list).

### 38.6 Seeds and placement
- **Seeded:** the four short-term packages of §19.3 (Jordan, yearly, audience owner and organization).
- **Milestone 9c**, after 9b (invoices and payments) and before 10b:
  - the catalog, packages, subscriptions and the entitlement service;
  - My subscription (§11) and the back-office screens (§9);
  - the neutrality test.
- **Lawyer review:** complimentary subscriptions (§29.6).

### 38.7 Free periods and promotions (milestone 9c)
**An admin option, never a constant** (owner, 2026-12-15): the super_admin decides **whether** something is free or discounted, **for whom**, **where** and **between which dates**.
- `promotions`:
  - `id`, `country_code`, `name_ar`, `name_en`, `reason`;
  - `kind ENUM[free_access, discount]`;
  - **scope:** `feature_keys text[]` with `limits jsonb` (free access: the keys granted and their limits, no limit = unlimited), `package_group_ids int[]` (discount: which packages), `service_fee_kinds text[]` (discount: e.g. `remote_viewing`, §19.8);
  - **who:** `audience ENUM[owner, agent, organization, buyer] nullable` (empty = everyone), `eligibility ENUM[all, new_accounts]`;
  - **discount:** `discount_kind ENUM[percent, amount]`, `discount_value` (100 % = free), optional `max_uses`;
  - **period:** `valid_from`, `valid_until` (**both required**: a free period always has an end; it can be extended or ended early with a reason);
  - `status ENUM[draft, scheduled, active, ended, cancelled]`, `created_by`, `created_at`. Status changes go in `status_history`.
- **Free access** (`free_access`): while it is active, the entitlement service (§38.4) answers `can` / `limit` from it for every user of that country and audience, **with no subscription and no invoice**. A user's own subscription still applies where it gives more. Usage under it is recorded with the promotion id (§38.8).
- **Discount:** applied when the invoice is created (§34). The invoice line stores the promotion id, the price before, the discount and the amount charged (the snapshot), so later changes never alter it. **No stacking:** one promotion per invoice line, the best for the user.
- **Conflicts are refused on save:** two active promotions of the same kind on the same key, package or fee, country and audience with overlapping dates (`409 promotion_conflict`, naming the other).
- **When a free period ends:** a notice **before the end** (days: a country setting, default 14), then the same **7-day grace** as a subscription (§38.3), then the access ends. Over-limit items (for example short-term listings) are **hidden, not deleted** (§19.3) until the user subscribes. Nothing done during the period is undone.
- **Commission is not a promotion:** it is set per listing at consent by the commission rules; a commission-free period is a zero rule with dates (§19.2).
- **Simulator** (super_admin): for a hypothetical user, country and date, which subscriptions, promotions and prices apply. It writes nothing.
- **Audit:** every create, edit, extension, early end and cancellation is audited (`promotion_changed`, before/after) with a required reason. Super_admin only.
- **Neutrality:** like packages, a promotion never changes ranking, pin prominence or visibility (§38.5).
- **Launch use** (§0): the super_admin creates one `free_access` promotion per active country for 6 months from launch, granting every catalog key **except** `ai_decision`, `ai_investor`, `ai_pro` and `report_credits` (the conversational AI, `ai_advisor`, is included). Nothing is seeded active.

### 38.8 AI usage ledger (milestone AI-1)
- `ai_usage_ledger (id, occurred_at, country_code, user_id nullable, organization_id nullable, visitor_hash nullable, feature_key, action, units int, input_tokens, output_tokens, cost_usd numeric(12,6), source ENUM[subscription, trial, promotion, free], subscription_id nullable, promotion_id nullable, outcome ENUM[ok, grounding_blocked, provider_error, budget_exhausted, limit_reached])`, **append-only** (like `audit_log`).
- **Used for:** fair-use limits per feature and user, `report_credits` consumption, the monthly cost cap **per feature** as well as the global one (§37), and the super_admin's AI usage report (by feature, role, country and outcome; no message text).
- **Only calls that cost something are written:** an LLM call or a credit-consuming report. Ordinary searches never are.
- `listing_assistant_runs` (§37.3) stays as it is; AI-1 may fold it in.

---

## 39. Market review: adopted, deferred and rejected

The 2026-12 market review compared Aqarest with other property sites. Its outcome is below; every adopted item keeps §14.4 and §38.5 (**no featured, promoted, boosted or sponsored state, and no paid ranking**) and the brand rule (**"Aqarest" in Latin letters in both languages**, §14.1).

**Adopted** (details in the section named):
| Item | Where |
|---|---|
| White-space rule | UI-1, §14.11 |
| Save search, "How we order", day headers, price-per-m² and price-change filters, expand-map button, layers control, zoom-dependent dots, closed-prices tab | UI-2, §5.7 |
| Photo counter, floor-plan tab, report an error, area links, watch listing | UI-3, §10, §4.4 |
| Tenure and service charge | 7g, §4.1 |
| Price history and trend | 12b, §28.2 |
| Distances and travel time with self-hosted routing | 12c, §35.1 |
| Similar listings (improved), cost calculator, coming soon, lister statistics | 12e, §18 |
| **From the 2026-12-15 design documents and enhancement proposal:** | |
| Free periods and promotions (admin-set periods) | 9c, §38.7 |
| AI packages (tiers and add-ons) and the AI usage ledger | 9c, AI-1, §38.1, §38.2, §38.8 |
| Negotiated commission rules per organization | 10b, §19.2 |
| Listing quality score for listers (never a ranking input) | OR-3, §40.16 |
| Decision workspace and shareable reports | OR-4, §40.17 |
| Data coverage dashboard | OR-5, §40.18 |
| Adaptive variety (MMR) inside the opt-in, pagination-stable | OR-1, §40.11 |
| OR v7.1 corrections (missing values, conformal calibration, asking-price data, swap match) | §40, `formulas-v7.md` §13 |
| Visitor behaviour signals, next-best-action, message templates, investor interest, agent chat contract | OR-0d, OR-6, OR-3, AI-2, §41 |
| Listing attributes v2, photo room tags, rent terms | 12b, §4.1, §4.4 |

**Deferred:**
| Item | Reason |
|---|---|
| AI restyling of listing photos | extra paid provider and misrepresentation risk; §37.4 |
| Variety (MMR) on by default in the main order | needs an online experiment and the owner's decision (§40.11) |
| A separate event-ingestion process | the main process only queues and answers 202; split out only if the §41.11 load test needs it (§40.1) |

**Rejected:**
| Item | Reason |
|---|---|
| Featured, promoted, boosted or sponsored listings, and any paid ranking or pin prominence | breaks the neutrality rule (§14.4, §38.5); guarded by `server/modules/search/neutrality.test.ts` |
| Paid placement of agents or offices on maps or in search results | the same neutrality rule: no payment changes ranking, pin prominence or visibility |
| Third-party ad banners on listing pages and the map | the product is free of ads and of paid third-party services (§0) |
| Selling or sharing users' contact data as leads | privacy and trust (CLAUDE.md rules 1 and 2, §8); contact details are never shared outside the supervisor service |
| Paid routing or geocoding APIs | free and open-source software only (§0); routing is self-hosted instead (§35.1) |
| Automatic price valuations shown as a fact | Aqarest shows real data (the asking-price history and trend, §28.2, milestone 12b) and ranges labelled "reference estimate, not an official valuation", never a single guessed price presented as the value |
| The exact address or point of a unit on the map for listings of type "unit" | breaks the building privacy rule (§4.3): units in one building share the building's approximate point |
| "Intelligence signals" (listing quality, price position, investment attractiveness) as a ranking stage | breaks §40.2: no quality, freshness, yield or price-position field enters any ranking |
| Charging buyers or tenants a commission | the client never pays a commission (§19.2); optional service fees only |
| Learned behaviour in the default map and list order | trust and neutrality: learned preferences only in labelled surfaces (§40.3; owner decision, 2026-12-15) |
| Collecting or inferring nationality | legal and discrimination risk, little predictive value; residence country only (§22.1) |
| A separate `decision` module for the OR | the intelligence module is the only analytical authority (§40.1); §41 code lives there |

---

## 40. Intelligence Engine (OR)

**Status:** specification (DOC-40). Nothing here changes production behaviour until the milestones named in §18 ship, each behind its own flag (§32). The formulas have a tested pure-TypeScript reference, `server/modules/intelligence/reference/`, and a formula sheet, `docs/intelligence/formulas-v7.md` (the sheet is the formulas and the change log; this section is the rules). **Every number in this section that is a parameter is a per-country setting** (`intelligence_params`: key, country, value, version, effective from, set by) — never a constant in code. Each stored result records the parameter version it used. **`intelligence_params` is the one parameter registry** (decision D4; the proposal's `parameter_sets` is this table): it gains a `namespace ENUM[or, behavior, copy_caps]` and a `reason`, so the §41 thresholds (streak, dwell, engagement score, reaction rule, retention, late-arrival cutoff) live in it too; it is append-only (a change is a new version), changed only by the super_admin with a reason (audited), and `country_code` NULL means the platform default. `countries` keeps its current operational settings.

### 40.1 Architecture and the AI boundary

- **Operations Research (OR) is the platform's single analytical brain.** It lives in `server/modules/intelligence` (TypeScript) and is the **only authority** for matching, valuation, rent, investment, risk, opportunity, advertiser intelligence, exchange matching, "where to live" and optimization. No other module computes any of these.
- **Every output is stored** as an analytical result (`analytical_results`) with the formula version, the parameter version, the input snapshot and the date (`model_versions`, `intelligence_params`, `backtest_records` alongside, milestone OR-0e). A result is never recomputed silently: a new run is a new row.
- **Reports** (OR-4) are built only from stored OR results, are versioned, can be exported to PDF, and **never call an LLM**.
- **The LLM layer** (AI-1 and AI-2 before launch, for the conversation only; the rest after launch, §37.0) is **only a conversation interface**: Claude or OpenAI behind one provider interface chosen in settings, no self-hosted models. It calls read-only OR and report APIs and explains results, citing the report id. It **never** computes, changes a number or a ranking, bypasses a mandatory filter or an entitlement, or reads the database directly. Anchors and other personal inputs are never sent to it.
- **With every AI flag off, the whole platform, all engines and all reports still work** (a test per flag, §32). `ai.master_kill_switch` turns every AI feature off at once; it and every engine and AI flag are registered in 7f-flags, **off in production**.
- **Solvers, no Python** (decision D9, 2026-12-15; replaces the planned Python OR-Tools service): ILP / MILP problems (the exchange cycles, the portfolio) use **HiGHS compiled to WebAssembly** (MIT licence, checked when the package is added); viewing tours of **up to 12 stops** use **exact dynamic programming**. Everything is TypeScript.
- **Worker process** (decision D7 as adopted): batch work — hedonic fits, conformal calibration, the area index, Monte Carlo, the solvers, backtests, the §41 roll-ups and features, and the agent chat's provider calls — runs in a **second Node process** from the same repository with its own small database pool, so it can never slow server-side rendering. **Event ingestion stays in the main process** at first (it only validates, queues and answers 202, §41.6) and moves only if the §41.11 load test needs it.
- **Property and listing are fully separate.** `properties` = the physical asset (identity, location, physical attributes, `location_group`, identifiers). `listings` = an offer on it (lister, transaction kind `sale` / `annual_rent` / `short_term_rent` / `exchange`, asking price, status, consent, commission terms). **A property has at most one active lister at a time** (owner decision 2026-12-16): that lister may list it for sale and for rent at once, and **one active listing per (property, transaction kind)**, whoever the lister, is enforced in the database. A lister never sees or searches another lister's property or listing; exact matches (same parcel key, or same building and unit) are linked to the existing property at creation and refused if another lister is active there, one match check runs at the lister's and staff's own actions and sets matching listings aside for staff, and only an audited listing transfer (or a 7h organization membership move) changes a listing's lister (§40.1a). The migration is **expand → switch (one module per PR) → contract** (OR-0a, OR-0b, OR-0c). The status vocabulary (§4.2, CLAUDE.md rule 4) and the privacy rules (CLAUDE.md rules 1–2) apply unchanged to the new tables. **Which table every column and every later table references is fixed in §40.1a**; §3.1, §4, §7 and §19–§34 are written against it.

### 40.1a Property and listing: the reference map (OR-0a – OR-0c)

**The rule.** Anything about an **offer** (its lister, text, price, status, consent, commission, photos, enquiries, viewings, offers to buy, deals, the staff review and its risk flags) references **`listing_id`**. Anything about the **physical asset** (type, location, building, identifiers and the DLS parcel, physical attributes, reference deals, nearby places, valuations and indicators of the asset) references **`property_id`**. A listing always has exactly one property (`listings.property_id NOT NULL`); a property has one or more listings (a sale and a rent by its one active lister, and its past listings). A later table carries both only where this section says so (a denormalised `property_id` for queries across the listings of one asset).

**Ids and links.** OR-0a creates `listings` with **the same id as today's `properties` row** for every existing row (one listing per property at the start; the two sequences diverge afterwards). So:
- `status_history` and `audit_log`, which are append-only and already use the entity `listing` with today's `properties.id`, keep pointing at the right row: their entity `listing` means `listings.id` from OR-0a on, and the asset gets a new entity `property`;
- the public URL `/:lang/property/:idSlug` and the editing URLs `/:lang/listings/:id/…` keep working: they carry the **listing** id (the path word `property` stays for links already shared);
- every listing-level table can get its `listing_id` by copying `property_id` (same value) in OR-0a.

**Transaction kind.** `listings.listing_purpose ENUM[sale, annual_lease, investment_lease, short_term_rent, exchange]` (the §19.4 values) is added in OR-0a and backfilled from today's columns: `sale` → `sale`; `rent` with `daily` / `weekly` → `short_term_rent`; `rent` with `monthly` / `yearly` → `annual_lease`; `exchange` → `exchange`. Until 10b adds the purpose question (§7), the wizard keeps asking listing type and rent period and derives the purpose the same way. `listings.transaction_kind` is a generated column: `sale`, `annual_rent` (annual and investment lease), `short_term_rent`, `exchange`; `listing_type` and `rent_period` stay on the listing for the filters (§5.3).

**Columns of today's `properties` (the split):**

| Moves to / stays on | Columns |
|---|---|
| **`properties`** (the asset) | `country_code`, `admin_area_id`, `point`, `display_point`, `location_precision`, `address`, `location_group_id`, `property_type`, `land_zoning`, `apartment_style`, `area_sqm` + `area_basis`, `land_area_sqm` + `land_area_basis`, `bedrooms`, `bathrooms`, `floors`, `floor_number`, `age_years`, `parking`, `garden`, `pool`, `elevator`, `furnished`, `amenities`, `construction_status`, `finishing`, `condition`, `view`, `balcony`, `kitchen`, `cooling_heating`, `natural_light`, `style`, `tenure`, `lease_years_remaining`, `service_charge` + `service_charge_period`; new: `merged_into_id` (OR-0c, below), `created_at`, `updated_at` |
| **`listings`** (the offer) | `id`, `property_id`, **`organization_id`, `owner_id`** (below), `listing_type`, `rent_period`, `listing_purpose`, `price`, `currency`, the price terms, ownership share and "who is listing" intake facts (§7), `title_*`, `description_*`, `*_machine_translated`, `assistant_filled`, `owner_phone_encrypted`, `owner_phone_hash`, `assigned_supervisor_id`, `assigned_at`, the commission columns (§4.1), `declared_commission_*`, `hidden_reason`, the rent terms (`deposit`, `payment_frequency`, `cheque_count`, `min_lease_months`, `utilities_included`, `pets_allowed`), `available_from`, `tour_video_url`, `visited_at`, `visit_id`, `status`, `status_reason`, `view_count`, `slug`, `published_at`, `close_reason`, `closed_at`, `created_at`, `updated_at` |

**Tables (existing and planned):**

| Table | References | Since |
|---|---|---|
| `property_identifiers`, `property_identifier_dls_checks` | `property_id` | 2, 7d |
| `location_groups` (via `properties.location_group_id`) | property | buildings (§4.3) |
| `market_transactions` | `property_id` nullable (staff link, §28.9) | 12a, link from OR-0c |
| nearby places, travel times (§35), valuations and estimates (§40.5), `area_indicator_snapshots` | property / area | 12b, 12c |
| `property_images` (photos and floor plans) | **`listing_id`** (the lister's media, reviewed and masked per listing) | 6, UI-3 |
| `price_history`, `property_views` | `listing_id` | 2, 5 |
| `listing_indicator_snapshots` | `listing_id` + denormalised `property_id` (to dedupe the listings of one asset: a sale and a rent, and relistings over time, §40.5) | §28.7 |
| `saved_properties` (favorites, followed listings) | `listing_id` | 5, 8 |
| `listing_price_proposals`, `listing_reports`, `listing_payment_plans`, `listing_finishes`, `listing_assistant_runs` | `listing_id` | 7d, UI-3, intake |
| `listing_risk_flags` | `listing_id` (§31) | 7e-risk |
| `contact_numbers` scope `property` | becomes scope `listing`, `listing_id` (§8) | 7 |
| `listing_consents` | `listing_id` | 10b |
| `offers` | `listing_id` | 10 |
| `enquiries`, `viewing_appointments`, `listing_visits` | `listing_id` | 9 |
| `introductions` | `listing_id` + `property_id` (§22.3) | 9 |
| `deals` | `listing_id` | 11 |
| `commissions` | `deal_id` + `listing_id` | 11 |
| `invoices` | never a property: `entity_type` is `commission`, `subscription` or `viewing_appointment` (§34) | 9b |
| `analytical_results` (§40.1) | `property_id` for asset results (valuation, rent, risk), `listing_id` for offer results (MatchScore, advertiser pricing) | OR-0e |
| §41 events and scores | `listing_id` (what the visitor saw) | OR-0d |

Table names are kept (`property_images`, `price_history`, `property_views`, `saved_properties`); only the reference column changes. A rename, if wanted, is its own later PR.

**The three steps** (each its own PR series, no behaviour change for users until OR-0c):
- **OR-0a, expand.** Create `listings` (same ids, the columns above copied, `listing_id` added and backfilled on every listing-level table, `listings.property_id` = the row's own id). Writes go to **both** places in one transaction through the listings module's write functions (the only writer of either table); a DB test checks after each write that the copies agree. Nothing is dropped; nothing reads the new columns yet.
- **OR-0b, switch.** One module per PR moves its reads (and its foreign keys for new rows) to `listings` / `listing_id`: listings, search & map, moderation (incl. `scopeService.whereListingInScope` / `isOwnListing`, which join the listing's property for the area and read the lister from the listing), organizations, risk, intelligence, the deals skeleton. The architecture check and the snapshot compare (`scripts/architecture/snapshot.ts`) prove no response changed.
- **OR-0c, contract.** Drop the moved columns from `properties` and `property_id` from the listing-level tables, stop the double write, add the uniqueness index and the one-lister exclusion constraint below, and switch on what the split is for: a sale and a rent on one property by its one lister, the **duplicate-match staff screen** (same lister only), the instant match check with its `duplicate_match` risk flag, and the staff-only **listing transfer / dispute**. **Done so far:** PR 4 (own listing ids, the double write stopped, the offer columns of `properties` frozen by the trigger `properties_offer_frozen`); **PR 5a** (migration `…_properties_drop_offer_columns`): the frozen offer columns of `properties` and its old search index `search_tsv` / `search_norm` are dropped with their checks, foreign keys and indexes, the freeze trigger and the two trigger functions left without a trigger, and `listing_contract` (its cut served only the frozen-column check); the index on the lister's phone hash (§8) moves to `listings.owner_phone_hash`. Its up refuses, with counts only, when a property created after the cut holds an offer value or a property with offer values has no listing (and is not merged away); its down gives PR 4's schema back exactly, with the columns empty (they were a stale copy nothing read; PR 4's down copies every offer back from the listings). From PR 5a the contract check (`npm run listings:parity`) checks that none of those columns is back on `properties`, and the static guard (`check:architecture`, category `properties-offer-column`) keeps code from naming them; the runtime poison test of PR 3b is gone with the columns. **PR 5b** drops `property_id` from the listing-level tables.

**`organization_id` and `owner_id` (milestone 7h's lister) move to the listing.** The lister is part of the offer: it changes only by a 7h membership move or a listing transfer (below), and a property's past listings keep who listed it before, so the lister can only be on the listing.
- **OR-0a:** `listings.organization_id FK nullable` and `listings.owner_id FK NOT NULL` (same meaning as in §3.1: the organization is the lister; `owner_id` is the member who created or now holds the listing, not the property's legal owner), copied from `properties`. The 7h service functions that change them — `addMember` taking over a dormant organization's listings, `removeMember` moving a removed member's listings to the member the staff pick, and a submit giving a draft its organization — write both tables in the same transaction.
- **OR-0b:** the organizations module's PR switches the members screen (§3.1, §9), the account's Organization tab and the "my listings" / "organization's listings" queries to `listings`; the moderation PR switches `isOwnListing` and the lister shown on the review screen. Until then they keep reading `properties`, which the double write keeps correct. **Users see no change:** the members screen, adding and removing members with a reason, the listings' new holder, the dormant organization and every audit entry (`org_member_added`, `org_member_removed`, `org_listings_reassigned`) behave exactly as built in 7h.
- **OR-0c:** `properties.organization_id` and `properties.owner_id` are dropped. **A property has no user or organization column at all**; who listed it is always read from its listings.

**Rules for listings on one property (from OR-0c):**
- **One active lister (owner decision 2026-12-16):** a property has at most one active lister at a time (the organization when set, else the owner). Its active listings (`pending`, `returned`, `published`, `reserved`) all belong to that lister; the lister may hold a sale and a rent of the property at once.
- **How the database enforces it (two constraints on `listings`):**
  - **Same kind:** the partial unique index `(property_id, transaction_kind) WHERE status IN ('pending', 'returned', 'published', 'reserved')`: at most one active listing per kind, whoever the lister.
  - **Different kinds, different listers** (one lister sells, another rents the same property), which the unique index cannot see: an **exclusion constraint** `EXCLUDE USING gist (property_id WITH =, lister_key WITH <>) WHERE (status IN ('pending', 'returned', 'published', 'reserved')) DEFERRABLE INITIALLY IMMEDIATE`, where `lister_key` is a stored generated column, `'o' || organization_id` when the organization is set, else `'u' || owner_id` (the prefixes keep organization and user ids apart). Needs the `btree_gist` extension (PostgreSQL contrib, free). **Why this and not a trigger or a row lock:** it is declarative and holds for every writer (services, seeds, staff tools, a hand-written query); PostgreSQL checks it race-free under concurrent inserts, while a trigger that reads the other listings is racy under READ COMMITTED unless every writer also locks the property row, and a row lock alone protects only the code paths that remember to take it. `DEFERRABLE` lets a listing transfer move all the property's active listings in one transaction (`SET CONSTRAINTS … DEFERRED`), checked at commit. 7h membership moves keep `lister_key` when the organization stays the same.
  - A save or submit that breaks either constraint is refused with `409 listing_duplicate_offer` and one fixed neutral message ("this offer can't be submitted for this property; contact us if you think this is a mistake") that says nothing about the other listing or its lister. The service checks first and maps the constraint error to the same 409, so the constraint is the last line, not the user-facing check. **Guard (OR-0c PR 3b, before PR 4):** nothing reads the offer columns of `properties` or its old search index: `npm run check:architecture` fails on any read (category `properties-offer-read`), and a DB test fills those columns with junk and checks that the main flows answer the same. (Since PR 5a the columns are dropped: the architecture check stays, the junk-filling DB test is gone.) 7h membership moves write `listings` directly and move all of a member's listings in one transaction, a sale and a rent of one property together, with the exclusion constraint deferred and checked at the end of the move. **Built in OR-0c PR 3:** migration `…_listings_one_lister` (`btree_gist`, `lister_key`, the index `listings_one_active_per_kind`, the constraint `listings_one_active_lister`); `server/modules/listings/services/offerRules.ts` (the check on submit, and `DuplicateOfferError` for every write path through the listings module, answered `409 listing_duplicate_offer` by the API). **Built in OR-0c PR 4 (the double write stops):** migration `…_listings_own_ids`. `listings.id` has its own sequence (`listings_id_seq`, started above every id in use) and the properties sequence a further 1,000,000 above, so a listing id is never also a property id and code that mixes them fails loudly; property ids stay internal (URLs and APIs carry the listing id). The listings module writes the offer to `listings` and the asset to `properties` (`services/listingColumns.ts`: `insertListing`, `updateListing`, `splitListingColumns`), each module writes `listing_id` itself (the copying trigger `listing_id_from_property` is gone, `listing_id` is NOT NULL on the listing-level tables except `listing_assistant_runs`, with unique twins of the `property_id` keys), and the offer columns of `properties` are nullable and **frozen** (trigger `properties_offer_frozen` refuses any value; old rows keep their last copied values until PR 5a). `listings` carries its own checks, its `listing_purpose` trigger and a deferred "submitted needs a location" constraint trigger. The parity check became the **contract check** (`npm run listings:parity`, alias `listings:contract`, `services/listingContract.ts`): every listing has its property and every property a listing, `listing_id` is set and names a listing of that `property_id` on every table that has both, nothing was written to the frozen columns of a property created after the cut (`listing_contract`), and the split's schema is in place; the staging timer and its status file are unchanged. The migration's `down` restores the double write only while every property has exactly one listing (it gives each property its listing's id again); on a server, a rollback after the deploy is a restore of the pre-deploy backup.
  - **DB tests (OR-0c):** two different listers can never both have an active listing on one property, for the same kind and for different kinds (sale vs rent), including two concurrent transactions (one must fail); the same lister may hold a sale and a rent; a transfer that moves all active listings in one transaction commits; a 7h `removeMember` move inside the same organization is not refused.
- **The match function (listings module, one function for every check):** for a property it returns, in this order, **exact** matches (the same parcel key / DLS identifier, §2.4; or the same building, `location_group`, and the same unit: floor and unit number) and then **approximate** matches (the same type and size within a short distance, or the same building with similar unit attributes; the size tolerance and distance are per-country settings, `countries`, §0.1). It ignores the lister's own properties for the "another lister" outcomes below and returns them separately for the duplicate-match screen.
- **When it runs (instant, at the lister's or staff's own action; there is no nightly scan):** at **create** (saving the location step), at **submit**, on **any edit of location, type, area or identifiers** (by the lister or by staff, on published listings too), and at **approval**, single and bulk.
- **Creating (exact match links automatically, owner decision 2026-12-17):** the lister never searches or picks; the match is made only from what they typed (CLAUDE.md rule 2, §7).
  - **No exact match:** a **new property** is created with the listing.
  - **Exact match, the same lister's property** (e.g. a sale, then a rent): the listing is **linked silently** to it and the wizard prefills the property's fields, which the lister keeps editing as its lister.
  - **Exact match, another lister has an active listing on it:** the listing is not linked and cannot be submitted (409 above); what the lister is shown follows "What the lister sees" below.
  - **Exact match, another lister has only a draft on it:** not linked (two listers never edit one property row); a new property is created, and the check at submit decides.
  - **Exact match, a property whose earlier listings (by another lister) are all closed:** the listing is linked to the existing property row, but **nothing of the earlier lister's is shown or prefilled**: the new lister drops the pin and enters the location and details themselves, and confirming them updates the property (audited). From then on the earlier lister's closed listings show only their own text, photos and price in their account, not the property's exact pin, identifiers or details, and relisting from them creates a new property that goes through the check. The earlier lister's exact pin is never shown to the new lister as if it were theirs.
- **What the lister sees (one fixed neutral text per case, i18n, admin-editable copy with the built-in default, §0.1):**
  - **Exact match with another lister's `published` listing:** told at once, with that property **exactly as the public sees it**: the public card's fields only (type, area, rooms, price, photos, the `display_point` area), built by the public serializer's allow-list (masked text, CLAUDE.md rule 1). **Never** the other lister's name, organization, contact numbers, internal status, exact pin, identifiers or anything not already public. With a **"request listing transfer"** button (proof attached, below).
  - **Exact match with another lister's listing that is not published** (`pending`, `returned`, `reserved`): only the fixed text "this property may already be listed by another party". **Nothing** of that listing is shown, not even its public card (owner decision 2026-12-17; a `reserved` listing is treated as not published here).
  - **Approximate match:** only "held for detailed review". Staff see the match.
  - **Rate limit:** the match outcomes a lister is shown are limited per lister per day (`countries.duplicate_check_daily_limit`, a floor-checked setting), so the check cannot be used to probe properties. Above the limit the check still runs and sets the listing aside as below, but the lister sees only "held for detailed review"; each check is audited and staff see the count.
- **The lister's way out (owner decision 2026-12-17):** whenever a match is found, the lister always has four choices, each audited, and sees the same fixed neutral text in every case, with nothing about the other lister:
  1. **request a listing transfer** with proof (below);
  2. **edit the listing**: a change of location, type, area or identifiers re-runs the match check at once, which clears the match or keeps it;
  3. **withdraw** an open transfer request;
  4. **cancel their own listing request** with the existing withdraw action (no new status).
- **Listing transfer request (flag `duplicate_match_check`, OR-0c PR 6):** the lister's request is a record of its own, `listing_transfer_requests (id, listing_id FK (the claimant's listing), matched_listing_id FK (staff only), requested_by FK, status ENUM[open, withdrawn, approved, rejected], proof_file_keys jsonb (private files, §3), reason, decided_by FK nullable, decided_at, created_at, updated_at)`; every status change is in `status_history` and `audit_log`. It works as soon as the match check is on. Staff see open requests on the existing review queue and duplicate-match screen; the claimant's listing stays set aside while its request is open. **No new listing status.** At most one open request per listing.
- **Set aside (staff only, existing risk flags, no new status):** any listing that matches another lister's property (exact or approximate) gets an open **`duplicate_match`** risk flag (§31; level `danger`, details: the match kind and the matched listing, staff only). While it is open the listing **cannot be approved or published**, bulk approve skips it, and it appears in the **detailed-review list** for the supervisor in scope or the super_admin (a filter of the existing review queue and the existing duplicate-match screen; no new screen). A **published** listing edited into a match is **pulled back to `pending` at once** (system actor, reason `duplicate_match` in `status_history`; off the public map). The flag is never resolved by the system ("condition cleared" does not apply): **only an explicit staff decision** clears it, audited:
  - **different property:** resolve the flag; the listing may be approved;
  - **same property:** return the listing to its lister with the neutral reason "this property may already be listed by another party; attach proof of ownership or authority if it is yours", with no detail about the other listing or its lister;
  - **start a listing transfer or dispute** (below; only while the flag `listing_transfer` is on), or **reject an open transfer request** (with a neutral reason to the lister).
- **DB tests for the match check (OR-0c):** each trigger point (create, submit, an edit of location, type, area or identifiers on a draft and on a published listing, single approval, bulk approve) sets the `duplicate_match` flag on a match; the lister's view of a published match contains only the public card's allow-listed fields and never the other lister's identity, organization, contact, exact pin, identifiers or non-public fields (checked on the API response and the loader data); a non-published match returns only the neutral text and no property details; the daily rate limit holds (over it, the flag is still set and the lister sees only "held for detailed review"); bulk approve skips a flagged listing and single approval refuses it; a published listing edited into a match is back in `pending` and off public search in the same request; only the three staff decisions clear the flag, each audited. The lister's choices: a transfer request with proof (open, then approved or rejected), withdrawing it, an edit that clears the match and one that keeps it, cancelling the listing request; the staff reject and return paths with `listing_transfer` off, where a transfer is refused; each step audited and the lister's text identical in every case.
- **Duplicate-match screen (same lister only):** joins two properties of the **same** lister (e.g. a sale and a rent the lister created through the wizard twice); it **never joins properties of different listers**. Linking moves the listing to the existing property; the emptied property keeps its row with `merged_into_id` (never deleted, so its audit trail stays readable). Audited `property_merged`. The same screen shows staff the other-lister matches of a set-aside listing.
- **Built in OR-0c PR 6a (flag `duplicate_match_check`):** migration `…_duplicate_match` (flag type `duplicate_match`; `countries.match_size_tolerance_pct` default 5 %, 0–50, and `countries.match_distance_m` default 30 m, 5–500, on the country settings screen; `properties.merged_into_id`; `listings.property_detached_at`; the 1:1 and "one per" keys of the listing-level tables moved from `property_id` to `listing_id`, so a property can hold the same lister's sale and rent; a match-returned listing needs no field to change). The match function is `findPropertyMatches` in `server/modules/listings/services/matchService.ts` (exact: identifier, or the same building + floor + unit number; approximate: the same type, size within the tolerance, the same building or within the distance of the **true** points, units whose known floor or unit number differ never match; merged properties are left out); `runMatchCheck` runs at create (location step), submit, every lister or staff edit of location, identifiers, type, area or floor, single approval (refused with `409 duplicate_match`) and bulk approve (skipped). The exact link at create is `linkDraftAtCreate` (`services/propertyLink.ts`). The staff decisions are `POST /api/v1/backoffice/listings/:id/matches/decision` (`different_property` dismisses the flag, and the matched listings stay out of that listing's later checks; `same_property` resolves it and returns the pending listing with the fixed reason, notification kind `listing_returned_for_match`); the same-lister link is `…/matches/link`; the screen is a panel of the review page and the queue filter `?flag=duplicate_match`. The generic flag decision refuses `duplicate_match` (`needs_match_decision`). A published listing with an indicator snapshot cannot move to another property (`has_history`). While the flag is on, the old `duplicate_identifier` flag is not raised. What the lister is told (the public card, the neutral texts, the rate limit) and the transfer request come in PR 6b; until then the lister sees nothing of a match except the return text.
- **Listing transfer / dispute (staff only, flag `listing_transfer`, OR-0c PR 7):** the action that actually moves the listings, started from an open transfer request (above) or by staff from a set-aside listing. **The flag stays off in production until the lawyer approves §29.6 items 34–35;** while it is off, staff can still reject a request or return the listing with the neutral reason, but cannot run a transfer. Done by the supervisor in scope or the super_admin, only with **proof the claiming lister attached** (ownership deed, DLS record, power of attorney, agency mandate; private files, §3). It is the **only** way a listing's lister changes, besides the 7h organization membership moves (§3.1), and it has no paid or ranking effect (§14.4, §38.5). (Named "listing transfer" because §3.1 has no organization "ownership transfer"; it is not a ruling on legal ownership, §29.6 item 35.)
  - **What it moves:** **all** the property's active listings, to the new lister (`owner_id` / `organization_id`), in one transaction. The claimant's duplicate listing (on its own property row) is `archived` with reason `listing_transfer`. A **dispute** holds the claimant's listing `returned` until staff decide.
  - **Refused while anything is in flight:** while any listing of the property is `reserved` or has an open deal (any deal status other than `completed`, `abandoned`, `cancelled`, §23), the transfer is refused (staff see why; nothing changes).
  - **Status, terms and consent:** every moved listing goes to **`returned`**. **Once the transfer is approved, the new lister sees all of the listing's and the property's data** (text, photos, price, details, location and pin, owner decision 2026-12-17) and may change any field or keep it as it is, **except the fixed data that identifies the property**: the parcel key / DLS and other identifiers (§2.4), the building (`location_group`) and the unit (floor and unit number), and the exact pin, which stay as they are and only staff may correct (audited, §9). The new lister **accepts the current commission terms and the listing consent** (a new `listing_consents` row; the rule is matched at that acceptance and stored, §19.2; the old consent stays as history) and resubmits, and it is reviewed as normal. Without that acceptance the listing stays `returned`.
  - **Package and quota limits:** the moved listings stop counting for the old lister at once. The new lister's limit is checked through the entitlement service (`limit`, §38) when they resubmit, like any submit; over the limit the listing stays `returned` with the usual limit message.
  - **Open offers** (not yet accepted; an accepted one means `reserved`, so the transfer is refused): closed `declined` with reason `listing_transfer`; each bidder gets a neutral notice through the supervisor ("this listing is no longer available on the same terms; you can make a new offer if it is listed again"), with nothing about either lister.
  - **Viewing appointments** not yet held (requested or confirmed): cancelled with reason `listing_transfer`; the buyer gets the same kind of neutral notice through the supervisor and may book again once the listing is republished; a shared exact location (§4.3) is not shared again until a new viewing is confirmed.
  - **Enquiries:** carried over unchanged (they are the buyers' interest, held by staff; buyers' details never reach either lister, CLAUDE.md rule 1).
  - **Introductions** (append-only, §22.3): carried over; they stay recorded on their listing and keep protecting Aqarest's introduction. The new lister gets no detail of earlier introductions.
  - **Saved / followed listings:** carried over; followers get the normal alerts when the listing is republished.
  - **Notified:** both listers, with neutral texts and no contact details of the other (CLAUDE.md rule 1); bidders and buyers as above; the assigned supervisor stays (or the normal assignment rules apply if they are out of scope).
  - **Audit:** each step is audited (before / after, reason) and every status change written to `status_history`.
- **The true point:** a lister sees the exact pin only in the editing flow of their own listing, as today (CLAUDE.md rule 2). Staff join only the same lister's properties, an exact-match link to a property last listed by someone else shows the new lister nothing of the earlier lister's, and a matching published property is shown only as the public sees it, so the pin a lister sees is one they entered; the one exception is an approved listing transfer, after which the new lister sees the property's pin as its lister (approved by staff against the attached proof) and cannot change it.
- **Assignment:** a new listing on a property that already has an active listing (the same lister's other transaction kind) goes to that listing's supervisor when they are available (`canBeAssigned`), so one person handles the property's viewings; otherwise the normal rules apply (§4.2).
- **Search** returns listings. Listings of one property (its sale and its rent) share its `display_point` and show together on the map like the units of one building (§4.3, §5.2), each with its own card.
- **Reservation and completion:** an accepted offer reserves only its own listing. When a deal **completes**, the system archives the property's other active listings that the deal makes unavailable — a completed sale closes the property's active `exchange` listing; a completed annual lease closes its active `short_term_rent` listing (one listing per kind, so there is no second `sale` or `annual_rent` to close) — with `close_reason = unavailable`, the system as actor and the reason "completed through another listing" in `status_history` (the lister's other listing of the same property); the lister is told that the property is no longer available, with no buyer detail (CLAUDE.md rule 1).
- **Introductions across listings:** an introduction is recorded on the listing through which it happened and carries the property (§22.3), so staff see a buyer's introductions to the same property through its other listings (its sale and its rent, and earlier listings). A deal has **one** commission, from its own listing's consent (§19.2).

### 40.2 General rules

- **Missing data (v7.1):** an attribute that cannot be computed scores **`min(0.5, m)`** with the reason code `missing`, where `m` is the **median of that criterion's value over the candidate set** of the same search (0.5 where there is no candidate set, e.g. one report); it is never dropped and the rest renormalised. A criterion is dropped only when the user has no request for it. (Plain 0.5 let a listing gain by leaving out a weak attribute such as unfinished finishing or a high age; the key residential attributes are also required, §4.1.)
- **Log space:** prices are averaged, blended and compared in log space. Rent is compared monthly.
- **Provenance tiers.** Every important number carries its **source, date and verification tier**:

| Tier | Source | Use |
|---|---|---|
| T1 | A verified closed deal on the platform | valuation observation, weight 1.0 |
| T2 | An approved office reference deal (12a) | valuation observation, weight 0.8 |
| T3 | An official aggregate or index (DLS, DoS, CBJ) | **never a unit price**; trend, liquidity, supply and parameter priors only (§40.15) |
| T4 | Open geographic data (OSM, Overture, WorldPop) | location and amenities only |
| T5 | An approved asking price on the platform | valuation observation, weight 0.4, after the asking → closed gap |
| T6 | A model estimate | an **output**, never an input |

- **Explanation line.** Every important number also carries a plain-language **"how was this calculated?"** line generated by OR from the stored result (formula, inputs, tier, date) — **never by the LLM**.
- **Neutrality (CLAUDE.md "No featured state", §38.5):** no lister, plan, subscription, quality, freshness, yield, commission or payment field enters any ranking or MatchScore. The ranking input is an explicit allow-list; a test mutates those fields on 60 synthetic listings and asserts the scores and the order are identical (reference tests). That reference guard covers the ranking step only: the criterion values reach it already computed. **At OR-1 the guard moves to where the values are built:** a test mutates the forbidden columns of the database row before the criterion-value builder and asserts identical values, scores and order (added to `neutrality.test.ts`). A database role `aqar_ranker` reads only the views `rank_inputs_v` and `badge_inputs_v` (OR-0e), so a ranking query cannot reach a forbidden column.
- **Consent (PDPL 24/2023):** behaviour is recorded only per `user_consents` (OR-0d), **one record per purpose** (§41.4): collection only with `behavior_analytics`; personalisation, learning and prompts only with `behavioural_personalization`; the chat only with `agent_chat`. Anonymous sessions are merged on login.

### 40.3 MatchScore and the best-fit default sort

`MatchScore = 100 · Σ_{k∈K_u} w_k v_k / Σ_{k∈K_u} w_k` over five criteria: **price, location, area, amenities, specs**, from the current search context (area, filters, purpose; learned weights only in the surfaces named below, with consent). Travel time is computed from `display_point` and amenities from the stored public distance bands (§35.1). The criterion formulas, the purpose priors and the reasons / weaknesses rules are in `formulas-v7.md` §1:

- **Price** `v_price` (v7.2): one function symmetric around the user's price, `1 − 0.25·(r/τ)²` up to τ, falling linearly from 0.75 to 0 at 2τ; τ = 0.15 for a single budget (`r = |P − B|/B`), τ = 0.05 beyond the edges of a from–to range (r = 0 inside). The per-purpose δ is gone. With `behavioural_personalization`, a visitor who keeps ignoring listings above a single budget gets a narrower upper tolerance in their own labelled surfaces only (`budget_ceiling`, §41.7).
- **Location** `v_loc = Σ w_j t_j / Σ w_j` over the active terms: π (preferred 1, adjacent 0.5; weight 0.45, when an area is named), `E = exp(−C/25)` (0.35, when anchors are named), the learned area signal `a` (0.20, **personal surfaces with consent only**) and the market term m (0.15, residential and commercial purposes). Before routing (12c) travel is `1.3 × straight line at 30 km/h`, labelled an estimate. With no area and no anchors the criterion is dropped.
- **Area** `v_area = 0.70·v_size + 0.30·ρ_bed`, `v_size = max(0, 1 − (r/0.05)²)`: 0 beyond 5 % in either direction (ρ_bed only for a soft bedroom preference).
- **Amenities** `v_amen = Σ (u_c/Σu)·v_c(d_c)`: a **near** category scores 1 up to 0.3τ, decays to 0.37 at τ and is 0 beyond 3τ (τ transit 400 m, supermarket / pharmacy / mosque 500, school 700, park 800, hospital 2500, main road 300); an **away** category scores `min(1, d/r)`; u = 2 for "very important"; poor OSM coverage → 0.5 `missing`.
- **Specs** `v_specs` (buildings `0.85·(0.50·exp(−age/25) + 0.30·f + 0.20·e_x) + 0.15·d`, d the facade direction; land `0.75·(0.60·z + 0.40·s) + 0.25·L` when the visitor asks for a regular shape, L from frontage, depth and shape, else `0.60·z + 0.40·s`).
- **Purpose priors** (price, location, area, amenities, specs): family_home .28 .26 .22 .13 .11; investment .37 .30 .13 .08 .12; residential_rent .33 .27 .16 .13 .11; commercial .29 .33 .18 .08 .12.
- **Reasons:** the top 3 of `w_k·v_k`. **Weaknesses:** any `w_k·(1−v_k) ≥ 0.10`.

**Where learned preferences may act (decision D2, confirmed by the owner on 2026-12-15; Doc 1's "personalisation in the main ranking" is not adopted):**
- **The default "Best fit" uses only what the user stated in this search**: the area, the filters, the purpose and its prior weights, plus any weight the user set explicitly. **Learned weights never change the main map and list order.**
- Learned weights are used only in **labelled surfaces**: a «مقترح لك» / "Suggested for you" rail **below** the list, never inside it (flag `suggested_for_you`), the "for you" page, and a sort the user picks, «الأنسب لي» / "Best fit for me". Each carries a "Why am I seeing this?" line.
- **The default order uses no behaviour-learned input** (OR logic review 2026-12-17): it is computed from the stated request alone; the learned area signal `a`, the learned budget ceiling and learned weights act only in the visitor's own labelled surfaces with consent (`formulas-v7.md` §1).
- **No cross-visitor signal in ranking:** one visitor's behaviour never changes another visitor's results, nor the score or position of any listing, area or city; popularity, co-views and area heat never enter MatchScore, the best-fit order or "Suggested for you", and ranking code never reads a behaviour aggregate table (`neutrality.test.ts` checks it). Learned weights are per visitor and per purpose, computed with a location score without `a`, and their share is capped at 0.8 (`formulas-v7.md` §2).
- **"Trending in your area"** («رائج في منطقتك», flag `trending_rail`, off until reviewed) is a separate labelled rail that never reorders any other list: (a) per area and listing type; (b) a listing's rate is the number of distinct visitors who saved or enquired in the last 14 days divided by (impressions + 20), so the listing shown first does not win by position; (c) it appears only with at least 10 distinct engaged visitors and 100 impressions in those 14 days; (d) bots are filtered and the lister's own visits and accounts are excluded; (e) it uses the aggregate-demand purpose, not a visitor's personal profile; (f) it is shown first to a visitor with fewer than two stated criteria, together with one question about purpose and budget; (g) no package, plan or lister field can reach it, and the neutrality test covers it. Its exposure is audited like "Suggested for you" (§41.8).
- **Test:** the same search with an empty and a heavy behaviour history returns the same ids in the same order for every sort except "Best fit for me" (`neutrality.test.ts`).

**Default sort = "Best fit"** (from OR-1; replaces "newest" in §5.4). Results are ordered by MatchScore descending; **ties are broken by `sha256(listing_id || UTC date)`**, so the order is stable within a day and varies across days. A banner says «مرتّبة حسب الأنسب لطلبك» / "Sorted by best fit for your search" with a one-tap switch to newest, price or price per m². **No qualifying result is ever hidden**; best fit only orders. No lister, plan, quality or payment field can enter the ranking. **Until OR-1 ships, the current default stays as it is.** The "How we order" page (§5.7) is updated at OR-1 to explain best fit.

### 40.4 Behavioural learning

Only with the `behavioural_personalization` consent, per purpose (BPR-style pairwise learning; formulas in `formulas-v7.md` §2). A positive `p+` (a signal) is paired with up to 3 negatives `p−` seen for ≥ 1500 ms (`counted_as_seen`, OR-0d) in the same session and skipped. The update is scaled by the signal strength (card open 1, dwell > 20 s 1, photos 1 once, save 3, share 3, compare 4, enquiry 6, viewing 8, offer 10; passive signals ×0.5 in the investment purpose), a position correction, and `1 − σ(10Δ)` so that an already-correct order changes almost nothing. **Position correction** `ψ = min(5, log2(pos + 1))` uses the **1-based position of p+**, the engaged item (the first card is position 1, never 0): a click on a lower-ranked item while the user skipped higher-ranked ones is the strong signal and counts more; a click on the top card counts least. **The stored learned state is the raw weight vector**; the floor (≥ 0.02) and the normalisation (sum 1) are a projection applied only where the weights are used, which leaves an already-valid vector unchanged, so repeated updates without evidence never erode the purpose prior. The learned weights are mixed with the purpose prior by the evidence `N` (30-day decay): `w_eff = (1−τ)·w_prior + τ·w_learned`, `τ = min(0.8, N/(N+15))` (v7.2: at least 20 % of the purpose prior always stays; the cap is reached at N = 60). In Δ and in the update the location score is computed without the learned area signal `a` (§40.3). **A weight the user sets explicitly is used as is and never learned.** The user can **view and reset** their profile at any time. Learning never touches exposure, ranking of other users, or the default order (§40.3); it acts only in the user's own labelled surfaces. (The draft's normalisation, which pulled every profile toward uniform weights, is fixed: `formulas-v7.md` §2, §11.1.)

### 40.5 Valuation and rent

Hierarchical hedonic model (ridge first) `ln(P/A) = α_area + xᵀβ + γ_month + ε`, shrunk neighbourhood → city → governorate; observation weights by tier (T1 1.0, T2 0.8, T5 0.4); before enough platform deals the month effects take their priors from the official governorate price index and ARPI (T3). The **asking → closed gap** `ĝ` (country prior −0.05) turns asking prices into closed-price estimates: T5 observations and T5 comparables enter only after it. **V and its interval are on the closed-price basis; an asking price is always compared with the asking equivalent `V·e^−ĝ`** (the public label, the value score, the advertiser price ranges), never with V itself. **Comparables** are adjusted to the subject and to today and weighted by distance, size, age and tier; `V_comps` is the weighted median; `N_eff` is Kish's. The final value blends the two in log space (`ω = min(0.75, N_eff/8)`). The **interval** is a split-conformal quantile (`q_eff = q·sqrt(1 + 1/N_eff)`, where **`q` is calibrated on the scaled residuals** `|ln P − ln V̂| / sqrt(1 + 1/N_eff)` of each calibration deal, so the scaled interval keeps 80 % coverage (v7.1; calibrating on raw residuals and scaling afterwards over-covers); before 30 calibration deals `q = 1.2816·max(σ, 0.10)`), and the **reliability** is high / medium / low / insufficient from `N_eff` and the width (`insufficient`: the numbers are NULL by a database CHECK). **"High" cannot be reached before 30 calibration deals, by design:** the fallback floor `q ≥ 1.2816·0.10` keeps the width `W = 2·q_eff` above 0.25 whatever `N_eff` is, so until the interval is calibrated the best label is "medium". This is not a bug. **Asking-price observations (v7.1):** a T5 observation uses the listing's **first** asking price (from `price_history`), not its latest one, because the live stock over-represents slow, overpriced listings; listings of the same property are **deduplicated** (the §31.2 fingerprints and the OR-0c property match: one observation per property and period); and the gap `ĝ` is estimated **per days-on-market bucket** (bucket edges are parameters, e.g. < 30, 30–90, 90–180, > 180 days) and shrunk to the overall gap. Rent uses the same model on `ln(monthly rent / m²)` with its own advertised → contracted gap; short-term rent is a separate model. Gradient boosting may replace ridge only if it beats ridge on the held-out period (§40.13). **Every estimate is stored** (§40.1). Public labels: §40.14.

**Factor register (OR logic review 2026-12-17, `formulas-v7.md` §3):** the hedonic vector x carries every factor with a price weight: the existing ones (area effect, month, area, age, finishing, floor, elevator, bedrooms and bathrooms, parking, furnished, zoning, land services, distance to transit and amenities) and the new ones (facade direction, frontage and shape, corner plot, `in_market`, `dist_main_road_m`, `services_index`, the basin's or area's median administrative price where the anchor is reliable, §28.2). Coefficients are estimated per category (type × sale or rent); a new factor starts shrunk to 0 until its category has 100 observations and stays only if it lowers the held-out median error of ln price by at least 1 % (§40.12); a missing value is the category median plus a missing flag; the owner's expected signs are tests and the backtest reports each estimated sign. Valuation hygiene and the price review are in §28.2 and §9.

### 40.6 Opportunity and risk

- **OpportunityScore** `= 100·(0.40 v_value + 0.40 v_yield + 0.20 v_mom)`; a part that cannot be computed scores 0.5 with the reason `missing` (§40.2, never renormalised); **NULL** when reliability < medium, a risk flag is open, or no part can be computed. **Internal and subscribed-investor wording only** (§40.14).
  - **OR logic review (2026-12-17, `formulas-v7.md` §4):** the area momentum is written μ12 (not ĝ12). **A price far below value is reviewed, not rewarded:** with `z = (ln V − ĝ − ln P)/σ_eff`, z > 3 raises the price review (§9) and Opportunity is NULL until a supervisor decides; a confirmed price is scored as usual. **Momentum by hierarchy:** μ12 from the area's quarterly index when quarter q and q−4 both have at least 30 clean observations and 3 of the last 4 quarters do, else the city, else `v_mom = 0.5` (`missing`). The weights, the 0.5 rule, the NULL rules and the six risk indicators are unchanged.
  - **Where it appears:** only when the package key `ai_investor` **and** the country flag `opportunity_score` (§32.4) are on; the flag is off until the country passes its data threshold and the wording review, like `investor_interest`. It is always computed internally for staff and never appears in a public response (§40.14, §41.10).
  - **Investor interest stays out of the score** (§41.12): never one of the three parts; it may only appear beside the score in the investor card as its own indicator and serve as the prior of the liquidity risk indicator (`R = D/(S+1)`, §40.8) when DLS sales counts are missing and the area has fewer than 20 closed, expired or withdrawn listings in 12 months.
- **Risk:** six separate indicators — market, liquidity, vacancy, valuation uncertainty, financing, data reliability — each low / medium / high / unknown; the **overall is the worst band, never an average**. Users see only "verification incomplete"; the staff risk flags of §31 are never shown to listers or buyers.

### 40.7 Financial engine

TC, equity, NOI, gross yield, cap rate (on price), yield on cost (on total cost), PMT (the shared `monthlyPayment` of §25, one implementation for the calculator, the 12b indicator and OR-2) and debt service, DSCR, cash-on-cash, unlevered payback (TC/NOI) and levered payback (**on equity**; "no payback" if NOI ≤ DS), break-even occupancy (a management fee charged as a share of rent scales with occupancy), LTV (v7.2: `L / min(P, V)`, V the expected closing value when reliability is medium or higher, else P), monthly cash flows, NPV with the exit term, IRR on the monthly rate by a bracket searched outward from 0 (down to −0.5, up to +1; a non-finite NPV means no bracket in that direction) then bisection (annual `(1+r_m)^12 − 1`), MIRR when the flows change sign more than once. Unlevered and levered results are kept separate. `g = 0` in the base case unless an explicit scenario or a proven index gives one. **Rent basis (v7.2):** the rent used everywhere is the expected contracted rent `R = R_adv × f`, f between 0.90 and 1.00 in Jordan (the learned gap clamped to that range; 0.95 before there is data); the sale price used is the asking price, with a second line at the expected closing price. **Discount rate:** the investor's target return, else the default loan rate plus 2 points (unlevered) or 4 points (equity), always shown as an editable assumption. **Tax line:** the rent tax, 16 % of the collected rent when the lease is documented (switch on by default; off → 0, labelled "without a documented lease"); property and municipal taxes are OpEx. Scenarios: conservative (f = 0.90, vacancy +5 pts, loan rate +2 pts, exit −10 %), base (the learned f), optimistic (f = 1.00, vacancy −2 pts, the user's named g) (`formulas-v7.md` §5). Monte Carlo (gated, §40.13): correlated draws via Cholesky, 1,000 trials, P(IRR ≥ target) and P10 / P50 / P90. Fees, taxes, the default loan rate (CBJ housing-loan rate, T3; Murabaha / Ijara converted to an equivalent annual rate per product setting) and the rent-growth prior (DoS CPI actual-rent YoY, T3) are dated per-country settings. Results are shown as estimates with their assumptions; they are not advice.

### 40.8 Market index, demand, competitiveness, advertiser pricing and the price–time curve

- **Asking-price index** `I = 100·exp(γ̂_t − γ̂_base)` from the hedonic time effect (median fallback); labelled the asking-price index until deals exist (§28.2 wording); benchmarked against ARPI for Amman with permission. **By calendar quarter (v7.2):** a quarter counts for an area with at least 30 clean observations, otherwise the city value is used; the headline is the yearly change against the same quarter a year earlier (`ln(I_q/I_q−4)`, needs 5 quarters; before that "no yearly comparison yet"); a quarter-to-quarter change is shown only after seasonal adjustment (8 quarters).
- **Demand** `D = Σ_users max_e c_e·exp(−Δt/30)`, each user once per area × segment, **counting only users with the `behavior_analytics` consent** (or engaged sessions after bot filtering), so cookie resets cannot inflate it; `R = D/(S+1)`; **never shown for fewer than 10 distinct users**; shrunk to the parent area; WorldPop density per H3 is the prior where no behaviour exists (T4). The listing owner, staff and visitors on the owner's devices are excluded; demand and R are used only for price advice, the area card and the liquidity-risk prior, and against the same quarter a year earlier for display only.
- **Competitiveness** `100·(1 − F̂(ln(P/V)))` over active competing listings, computed only with **at least 5** competitors of reliability medium or higher, excluding the listing itself and any listing waiting for a price review (§9); otherwise NULL.
- **Advertiser pricing** (OR-3, listers and organizations only): recommended price ranges and, behind its data gate, the **price–time curve** (weekly discrete-time hazard, `F_T(p)`, `p* = argmax p·e^ĝ·F_T(p)` s.t. `F_T ≥ φ`: quick 0.7 @ 60 d, balanced 0.5 @ 90 d, patient 0.3 @ 180 d; a price-cut advice when the conditional probability falls below φ; v7.2: the only event is "deal closed", expired and withdrawn listings are censored, archive deals never enter it, the price ratio is `ln(p/V_a)`). **Before the gate** (100 outcomes with at least 40 closed deals per country and property group, §40.13): **three asking-price ranges only**, visible to the listing owner and staff only, with q the listing's `q_eff`, centred on `V_a = V·e^−ĝ` (quick `[V_a·e^−q, V_a]`, balanced `[V_a·e^−q/2, V_a·e^q/2]`, patient `[V_a, V_a·e^q]`). The expected negotiation range (25th–75th percentile of the area gap) needs ≥ 20 deals. Rejection reasons are shown to listers only in the form the moderation rules already allow.
- **Trust in new and bulk listers** (OR logic review 2026-12-17, `formulas-v7.md` §6; the neutrality rule of §0 is unchanged): trust never touches ranking and no one is labelled untrusted; it only sets how much a lister's observation weighs in valuation and the index. A new private owner with one listing weighs 1.0 like any lister (the price is judged by the cleaning and the price review, §28.2, §9, not by its owner). **No account or organization supplies more than 10 % of the total weight of an area in a quarter**; the excess is scaled down proportionally (a broker with 12 of 40 listings counts as about 3). A reported closing price weighs by its verification tier, not by the age of the account; trust is never lowered by silence.
- None of this is a ranking input (§40.2).

### 40.9 Multi-party exchange engine (OR-7, after legal review)

Parties who list a property for exchange form a directed graph: an edge `i→j` exists iff `o_j` meets i's hard criteria, `Match_i(o_j) ≥ 60`, and both valuations have reliability ≥ medium. **`Match_i` is the swap match** (v7.1): MatchScore with i's **stated weights only** (no learned weights) and **without the price criterion**, because the cash limits replace the budget; each party keeps at most its top `K` candidate edges (a parameter, default 20). The cash `cash_i = V_succ(i) − V_i` must lie within `[−κ_rec, κ_pay]` and sums to 0 over a cycle. The engine maximises `Σ w_c x_c` with each party in at most one chosen cycle, cycles of length ≤ 3 (setting, up to 4), `w_c = Σ Match/100 − 0.5·Σ |cash_i|/V_i`; DFS enumeration and an ILP (HiGHS WASM, in the worker); nightly and on each new exchange listing. **Proposals go to supervisors only; no party is notified before a supervisor approves.** Exchange is a transaction type of a listing (§40.1); legal review is required before the flag is on.

**OR logic review (2026-12-17, `formulas-v7.md` §7):**
- **Value basis and cash:** each property's closing-basis value V. The cash shown is an **indicative estimate with a margin** (`±√(q_a²V_a² + q_b²V_b²)`; "close to even" when the margin includes zero); **the final cash is agreed by the parties, the platform does not set a price.**
- **Fees:** the exchange transfer fee is a dated per-country setting `exchange_fee_pct`, entered **only by the super_admin with a reason** (audited), like the other fees (§40.7); the responsible supervisor checks it with the Department of Lands and Survey and reports it. Until it is entered a proposal says "fees not included" and fees are not part of the cycle weight; no value is assumed.
- **Locking:** the members of an open proposal are left out of the nightly solving until it is approved, rejected, or one of their listings changes, so a proposal does not change after a supervisor has seen it.
- **Acceptance:** after supervisor approval the parties are told and each has **72 hours** to accept. A refusal or silence cancels the cycle; the other members return to the pool without the edge to the party who declined, and the same cycle is not proposed again for **90 days** (both `intelligence_params`, `or`).
- **Privacy:** each party sees only its own cash and the property it would receive; the others' limits are never shown, and **identities are never revealed** (CLAUDE.md rules 1–2, §8). After all parties accept, the supervisor arranges the next step through the existing contact and viewing flow (§22).

### 40.10 "Where to live" (OR-1b)

For a household's anchors (work, school, family) and a budget, rank zones by `C(z) = (1−ρ)·Σ ω_j T_peak(z,j)/Σ ω_j + ρ·max_j T_peak(z,j)`, ρ = 0.3, `T_peak` = routing time × 1.3, ω_j trips per week (work 5, school 5, family 1). Only zones with ≥ 3 eligible listings in budget; an optional limit on `max_j T`; the top 5 with each member's time. **Anchors are stored only with consent, rounded to 200 m, encrypted at rest, deletable by the user, never written to events or logs, and never sent to the LLM** (§35.1, decision D3). Travel times start from each listing's `display_point`. **v7.2** (`formulas-v7.md` §8): a travel mode per anchor (car by default, public transport or walking); zones are H3 cells at resolution 8; an eligible listing's price is within the budget range widened by 5 % at each given bound (a single budget B means 0.85B to 1.15B before the margin), while unmet demand stays on the strict range; the top five are distinct named areas, ordered by C alone with the median price shown beside, not ranked; every anchor is optional, only the given ones count (an "other" anchor with trips per week, default 3), and with none the zones are listed by eligible listings and median price.

### 40.11 Optimization

- **MMR** (user opt-in only: a «تنويع أكثر» / "More variety" switch on the list, flag `mmr_variety`): `argmax λ·M(p) − (1−λ)·max Sim(p,s)`, `Sim = 0.6·exp(−d/1500) + 0.4·(1 − min(1, |ln(P_p/P_s)|/ln 2))`. It **reorders only and never removes a qualifying result**, and applies to the first 30 results only (v7.2).
  - **Adaptive λ** (Doc 1, adopted inside the opt-in): λ = 0.75 by default; higher (less variety, e.g. 0.9) for a narrow search (a small candidate set, one area, several hard filters), lower (e.g. 0.65) for a broad one with many near-identical results. The breakpoints and values are parameters. Explicit area and filter restrictions are always respected; there are no quotas per lister, office or area.
  - **Stable pages:** the order is computed once per search state over the whole candidate set (capped by a parameter, default 500) and cached by the search-state hash (§5.4), so paging and "load more" never reshuffle; map pins are unaffected.
  - **Never on by default** without an online experiment (random, stable assignment per visitor, never based on behaviour features) measured on qualified contacts, saves, viewing requests, reformulation and diversity, and the owner's decision (§39).
- **Portfolio** (data-gated): maximise `Σ μ_i z_i − λ_r·CVaR_α` with a budget, a 50 % cap per area, binary z, α = 0.9, scenarios sharing an area shock (HiGHS WASM, in the worker). v7.2: μ is the base-case IRR on equity, B the investor's cash when financed (else the total cost); candidates have reliability ≥ medium, no open risk flag and no pending price review; the investor picks cautious (λ_r 1.0), balanced (0.5, default) or bold (0.2); before the Monte Carlo gate the three §40.7 scenarios weigh 0.25 / 0.50 / 0.25; shown only with `ai_investor`. **Monte Carlo** (§40.7) shrinks the covariance toward a constant correlation and checks it is positive definite before Cholesky; results are cached per listing version.
- **Offer optimizer** (data-gated): `P_acc(x) = σ(θ0 + θ1 x/V + θ2 x/P_ask + θ3 ln(DOM+1) + θ4 cuts)`; `x* = argmax_{x ≥ r_c·P_ask} P_acc(x)·(U − x)`, `U = min(buyer max budget, interval high)`, `r_c = countries.min_offer_ratio`. Gate (v7.2): 100 offer outcomes with at least 40 accepted per country and property group; before it the suggested offer is the 25th–75th percentile range of `sold / asking` in the area from at least 20 deals (archive deals count), never above the buyer's budget. **Neither side ever sees the other's limit.**
- **VRPTW** viewing tours (OR-8, exact dynamic programming, ≤ 12 stops): minimise travel with time windows (owner ∩ supervisor availability), service time by type (25 min apartment, shop or office; 40 house or villa; 20 land; v7.2), travel with the peak factor of §40.10, a day horizon H.

### 40.12 Backtesting

`e = ln(P_actual / V̂)` using the estimate **frozen before the deal date**. Metrics: MdAPE, PPE10, PPE20, bias (median e), 80 % interval coverage (target 0.80 ± 0.03), Brier score for probabilities, NDCG@10 for matching; rolling-origin holdout. A new model version is **promoted only if it is better on the held-out period, no governorate is worse than a set margin, and its 80 % interval coverage is within 0.80 ± 0.03**; the previous version is kept for rollback (`model_versions`, `backtest_records`, OR-5). **v7.2** (`formulas-v7.md` §10): segments are governorate × property group, judged from 30 deals, and **no judged segment may worsen by more than 1.5 points of MdAPE**; the improvement must hold in a paired bootstrap (1,000 resamples, lower bound of the 95 % interval above zero); a rolling origin per quarter with at least 4 origins; confirmed outliers on a separate line, level-3 archive deals a fixed external test set, closing and asking bases reported apart; NDCG@10 relevance 3 / 2 / 1 / 0 (enquiry or viewing / save / open ≥ 45 s / other), position-corrected by the inverse logged click rate (weight ≤ 10), consented sessions only. A new valuation factor stays only if it lowers the held-out median error of ln price by at least 1 %.

### 40.13 Data gates

A feature stays in its fallback until its gate is met (per country); the gate is checked in code from the stored counts and logged.

| Feature | Gate |
|---|---|
| Price–time β | ≥ 100 outcomes with ≥ 40 closed deals, per country and property group (before: the three ranges, §40.8) |
| Offer optimizer | ≥ 100 verified offer outcomes with ≥ 40 accepted, per country and property group (before: the sold-to-asking range, §40.11) |
| Portfolio CVaR | candidates with reliability ≥ medium |
| Monte Carlo | ≥ 24 months of area history |
| Learned next-best-action | ≥ 2,000 logged decisions with ≥ 300 commitments, and an offline evaluation (inverse propensity) showing a commitment rate ≥ 5 % higher in relative terms with no rise in closings or opt-outs (before: the eligibility table and priority order of §41.8, OR-6) |
| Gradient-boosting valuation | must beat ridge on the held-out period |
| Calibrated interval | ≥ 30 calibration deals per type × governorate (before: `1.2816·max(σ, 0.10)`) |
| Negotiation range | ≥ 20 deals |
| Demand shown | ≥ 10 distinct users |
| Competitiveness | ≥ 5 active competitors with reliability ≥ medium |
| Yearly index comparison | 5 quarters of history (quarter-to-quarter change: 8, after seasonal adjustment) |
| Administrative-price anchor | ≥ 10 verified observations and COD ≤ 0.30 in the area (§28.2) |
| Next-step logistic model | ≥ 1,000 visitors who enquired and 1,000 who did not, and AUC ≥ 0.70 and ≥ 0.03 above the rules (before: the three states, §41.8) |

### 40.14 Public wording

SPEC §28.2 applies: the index is the "asking-price index" (مؤشر أسعار العرض), never "market price"; the only public classification is «ضمن النطاق / أقل من النطاق / أعلى من النطاق»; every figure carries its confidence level, its basis line and "reference estimate, not an official valuation"; public aggregates need at least 3 listings (area pages 5; office deals 5 from 2 offices). **The word "opportunity" is internal and for subscribed investors only** (entitlement keys from 9c); it never appears on a public page, card, pin or email, and **a test checks that neither the word nor the OpportunityScore appears in any public DTO** (decision C10). The best-fit banner (§40.3) is the only public mention of the engine's ordering; the "Suggested for you" rail and the "Best fit for me" sort carry their own "Why am I seeing this?" line.

### 40.15 Official market statistics and automated ingestion (small production PR after this specification)

Official aggregate statistics (T3) are stored in `official_market_stats` and the sources in `official_sources` (tables owned by the intelligence module). They are **staff-only**, shown nowhere publicly, and used by no engine until 12b reads **active** rows as priors (trend, liquidity, supply, month-effect priors; **never a unit price**, and a T3 row can never be written into a valuation input).

- **Row:** country, source, publisher, URL, `source_kind` (`official_pdf | official_api | official_site | secondary_press | aggregator | manual`), metric code and its Arabic / English names, geography level and name, property type, period type (`month | months | quarter | ytd | year | stock`), period start / end, `value numeric(18,6)` (nullable), unit, change % and its basis, `derivation` (`reported | derived`, a derived row **must** carry a note), the verification tier and note, published and collected dates, and `status` (`pending | active | superseded | rejected`) with approver and time.
- **Unique key:** (country, source, metric, geography, property type, period type, period start, period end, source kind). **Precedence** for the same metric and period: `official_pdf` / `official_api` > `official_site` > `secondary_press` > `aggregator` > `manual`; a higher-precedence active row marks the others `superseded` automatically. **At most one active row per series** (the key without the source kind; a partial unique index, and approvals lock the series): a row arriving or approved while an active row of the **same or higher** rank covers the series is stored `superseded` — for the equal pair `official_pdf` / `official_api` the first one active stays. A wrong **active** row is **retired** by a super_admin with a reason (audited); the corrected value is then re-imported (the retired row becomes pending) and approved, or a superseded row is approved in its place. Rows are **T3 only** (database CHECK), `source_code` must be a registered source (foreign key), and every status change is written to `status_history` (CLAUDE.md rule 4).
- **Import:** `npm run intelligence:import-official -- <csv>` (UTF-8 with or without a BOM): per-row validation with a report (inserted, updated, superseded, invalid with the reason), idempotent on the unique key; the same validation behind a super_admin upload screen where pending rows are approved or rejected with a reason (audited).
- **Scheduled ingestion** (env flag `OFFICIAL_STATS_INGEST`, off by default; it stays an environment setting after 7f-flags, because it starts a job whose source URLs and limits are checked at startup): a daily check per active source from its frequency and `expected_lag_days`. Fetchers: DLS monthly report PDFs (the original is kept privately with its hash; tables parsed into pending rows), the opendata.gov.jo CKAN governorate price index, DoS building permits and CPI rent, CBJ housing-loan rates. **Every fetched row is pending until a super_admin approves it.** **Each downloaded file is all-or-nothing on its own:** a file that cannot be read, does not reconcile (e.g. the DLS size bands must add up to the governorate totals, year to date ≥ month), repeats a period already taken in the run, or has a row the database refuses is skipped and named in `last_error` (the super_admin is told once per distinct message), and the other files still go in; each row records the file it came from and `published_at` is the file's own date. A failed listing fetch, or a run where every new file is skipped, records `last_error`, notifies and **writes nothing**; retries back off. A source raises a staleness warning on the back-office screen when its newest data period ended more than `frequency interval + expected_lag_days + 15` days ago.
- **Gulf sources** (Dubai DLD, Saudi REGA / MOJ, Kuwait MOJ, Qatar MOJ) are registered but **inactive until the country is activated in 7g**.

### 40.16 Listing quality score (OR-3; flag `listing_quality`)

A score from 0 to 100 that tells a **lister** how complete and credible their advertisement is, with what to add. **It is feedback to the lister, never a ranking input.**
- **Built only from what the lister can see and change:** the share of the type's fields filled (§4.1, including the v2 attributes), photo count and room-tag coverage (§4.4), a floor plan where the type has one, description length after contact masking (§8.1), a title and description in both languages, rent terms on a rent listing, and whether the listing was returned for missing information. **Never** from staff-only signals (risk flags §31, the enquiry quality band, DLS checks), and never from the price position.
- **Shown** in the wizard's review step, in My Listings (§11) and to every member of the listing's organization (§3.1: flat membership, no roles), with one tip per missing part. **Never shown** to buyers, on cards, pins or the listing page, never in a public DTO, and **never** in `rank_inputs_v`, MatchScore, similar listings or any ordering (§40.2; `neutrality.test.ts` fails if the search or ranking code reads it).
- The rules and weights are versioned in `intelligence_params` (namespace `or`); each stored score records the rules version. Free for every lister.

### 40.17 Decision workspace and shareable reports (OR-4; flags `decision_workspace`, `shared_reports`)
- **Workspace:** a signed-in user saves listings into comparisons, **one per purpose** (home, rent, investment), with notes. Saving and the side-by-side table of public fields are free (this is the §12 compare, moved into phase 1; up to 4 listings per comparison, a parameter). The **OR analysis** in it (value ranges, comparables, reasons and weaknesses, the investment figures) needs `ai_decision` (and `ai_investor` for the investment figures) or a free period that grants them (§38.7).
- **Monitoring:** when a saved listing materially changes (price, status, a new valuation version, a new reference deal nearby) the workspace shows "changed since your last visit", and for `monitored_properties` the change is also alerted (OR-6, §33). Every analysis shown is a stored OR result (§40.1), never recomputed silently.
- **Shareable reports:** the user may share a stored OR-4 report (a frozen version) by a link: an unguessable token, read-only, **expiring** (default 30 days, a parameter), revocable at any time, `noindex`, with a view count for the owner. The shared page contains only public data and the stored figures with their labels (§28.2, §40.14): **no personal data, no true point, no staff-only field, no buyer profile**. Creating and revoking a share are audited.

### 40.18 Data coverage dashboard (OR-5)
- **Back office, staff only** (§9): for each country, area, property type, source tier (T1–T6, §40.2) and period, the counts of approved asking prices, office reference deals, platform deals, official series and nearby-place coverage; their freshness; duplicates screened (OR-0c); and **how far each area is from each data gate** (§40.13) and from the public minimums (§28.2).
- It tells the super_admin and supervisors where to collect reference deals (12a) and where indicators will stay "insufficient data". Supervisors see their scope only. No personal data, no prices of single deals.

---

## 41. Visitor behaviour signals and next-best-action

**Status:** specification, from the owner's enhancement proposal of 2026-12-14 as reviewed on 2026-12-15. **Merged into the OR milestones** (OR-0d, OR-0e, OR-3, OR-6, AI-2) rather than separate milestones, and **built inside the intelligence module** (§40.1), not in new `behavior` or `decision` modules. The OR stays §40 (decision D1).

### 41.0 Rules this section never breaks
- **Neutrality** (§14.4, §38.5, §40.3): behaviour never changes the order of the map or list, pin prominence or visibility. Personalisation appears only in separate, labelled surfaces. A test proves the order is the same with and without a history.
- **Free and open source** (§0): first-party collection into PostgreSQL. No third-party analytics, tags or tracking pixels.
- **Privacy** (§8, CLAUDE.md rules 1 and 2): anonymous visitors are never shown to staff individually; listers see aggregates only; **no coordinates and no travel-time destinations** in any event.
- **No sensitive inference:** no religion, nationality, ethnicity, health or family status, from language, IP, name, phone prefix or behaviour.
- **Consent first** (§41.4), per purpose, with an opt-out in Settings.
- **Never in the way:** it must not slow the map, search or listing pages (§41.11).

### 41.1 Placement
- **Code:** `server/modules/intelligence/behavior/` (ingestion, sessions, features, roll-ups, the next-best-action rules, message templates) and the decision port `DecideNextAction` in the same module; app side in `app/modules/intelligence/`. The tables are owned by intelligence (module map, `tableOwners`). **The search and listings modules never import it** (architecture check plus a test).
- **Milestones:** **OR-0d** consent purposes, visitor id, the event catalog, ingestion and retention; **OR-0e** the parameter namespaces; **OR-6** features, the rule-based actions, `nudge_log`, message templates, map-behaviour features, unmet demand, and (after milestone 9, its own flag) supervisor signals; **OR-3** the investor-interest roll-up and its internal dashboard; **AI-2** the agent chat (§41.14). The learned policy stays data-gated (§40.13).
- **Flags** (§32.4): `behavior_events`, `behavior_nudges`, `behavior_staff_signals`, `investor_interest`, `agent_chat`.

### 41.2 Listing attributes
The attributes the signals need are added to listings in 12b: the v2 attributes and rent terms (§4.1) and the photo room tags (§4.4). Tenant restrictions are not added (§29.6).

### 41.3 What is recorded
Every event carries `visitor_id`, `session_id`, `user_id` (nullable), `occurred_at`, `type`, `v`, `props`, the search-state hash (§5.4) and the page. **Each type has its own Zod schema** in `app/modules/intelligence/shared.ts`; unknown types and fields are rejected. The browser computes summaries (active dwell, gallery depth, one event per list render) to keep the volume small.
- **Schema version `v`:** a small integer, the version of the event's own type (not of the whole catalog); the first version of every type is 1. `shared.ts` keeps **one registry**: for each type, its current version and the Zod schema of each supported version, **at most two at a time (current and previous)**. A released version's schema is never edited; any change to a type's fields is a new version.
- **Removing a version** (the rule is written next to the registry): raw events live 60 days in daily partitions (§41.4), so a version leaves the registry, with its upcaster (§41.5), only when no kept partition can still hold it: 60 days after the last day ingestion accepted it. A type's next version cannot ship before its oldest one has left.

| Area | Event types |
|---|---|
| Entry | `session_start`: source (`seo_area`, `shared_link`, `alert`, `direct`, `other`), device class, language, returning, coarse visitor country (the IP is never stored) |
| Search | `filters_changed` (keys and values added, changed, removed), `area_set`, `text_query` (normalised, ≤ 100 characters, contact-stripped, §8.1), `sort_changed`, `near_used` (the resulting area only) |
| Unmet demand | `search_result_count`, only when the count is 0 or below a per-country threshold (default 5) |
| Map | `map_settled` (area id and zoom band, **never coordinates**), `pin_preview_opened`, `cluster_clicked`, `search_this_area_used`, `search_as_i_move_toggled`, `draw_started` / `edited` / `completed` / `abandoned` (area level only), `layer_toggled`, `heatmap_viewed`, `area_drilldown`, `map_expand_toggled`, `zoom_limit_hit`, `near_me_outcome` (granted, denied, unavailable), `sheet_snap_changed` (mobile, seconds at each snap) |
| Results | `cards_visible` (listing ids, positions, seconds visible; kept when ≥ 1.5 s, the OR-0d `counted_as_seen`), `card_opened` (position, from card or pin), `building_expanded`, `list_scroll_depth`, `page_changed` |
| Listing page | `listing_exit`: active dwell, highest photo index, room tags seen, lightbox, floor-plan tab, video, sections reached, similar or other-unit clicks, exit type (`back_to_list`, `new_search`, `action`, `leave_site`) |
| Evaluation | `favorite_toggled`, `compare_changed`, `calculator_used` (bands only), `nearby_used` (category), `travel_time_used` (**destination never recorded**), `indicator_viewed`, `report_opened` |
| Commitment | `search_saved`, `listing_followed`, `alert_settings_changed`, `contact_clicked`, `enquiry_sent`, `viewing_requested`, `offer_made`, `readiness_profile_updated`, `financing_requested` (the fact only) |
| Responses | `nudge_shown`, `nudge_accepted`, `nudge_dismissed`, `nudge_reason_chosen`, `alert_opened`, `alert_clicked`, `alert_unsubscribed` |
| Outcomes | read from the existing tables: viewing feedback, no-shows, enquiry status, deal stage, lost reason, `close_reason` |

**Never recorded:** coordinates, destinations, form contents, financing figures, free text other than the normalised query, raw IP addresses, device fingerprints, phone numbers, emails.

### 41.4 Identity, consent and retention
- **Visitor id:** a random first-party identifier in a cookie (`__Host-aqar_vid`, `SameSite=Lax`, 12 months), stored hashed, merged with the user at login (the OR-0d anonymous-session merge). No cross-site tracking, no fingerprinting.
- **Consent per purpose** (decision C8; D12 adjusted): the purposes are **`behavior_analytics`** (collect), **`behavioural_personalization`** (learn, suggest and prompt) and **`agent_chat`** (the AI chat). A short notice on entry offers **"Allow"** and **"Manage"**; **Manage shows one switch per purpose, none pre-ticked**. Each purpose is recorded as **its own append-only row** in `user_consents` with the text version, so withdrawing one leaves the others. Until the lawyer confirms that one "Allow" may cover every purpose (§29.6 item 26), **the chat purpose is asked again in the chat itself** on first use, with the AI disclosure. Collection beyond the strictly necessary view counting (§10) starts only after `behavior_analytics` is given. The notice returns when the purposes or the text change, or after 12 months. Refusing leaves the site fully usable, with no collection. Do-Not-Track and Global Privacy Control count as an opt-out.
- **Retention** (parameters): raw events **60 days**, then dropped by partition (OR-0d's event tables are **partitioned by day**, not by month, for this); roll-ups are kept and are never personal; visitor features expire after **12 months** of inactivity.
- **Late-arrival cutoff** (parameters next to retention, `intelligence_params` namespace `behavior`, per country): the oldest `occurred_at` accepted, measured against the server's `received_at`, starting at **24 hours**, and the tolerance for an `occurred_at` in the future, starting at **5 minutes** (§41.6); both tuned from the dropped-events metric.
- **User rights** (§20): the export includes behaviour features and prompt history; account deletion removes the user links and the features.

### 41.5 Data model (owned by intelligence)
- **Events:** the OR-0d `user_events` and `impression_events` (the proposal's `behavior_events`), partitioned by day with one index on `(visitor_id, occurred_at)` per partition; sessions are OR-0d's anonymous sessions (`behavior_sessions` in the proposal). Each row has **`schema_version smallint NOT NULL DEFAULT 1`**, the event's `v` (§41.3), declared on the partitioned parent table so every new daily partition has it; a row with no version counts as version 1. **Stored events are never upgraded:** a row keeps the version it was written with.
- **Reading events:** the readers (the feature job, the nightly roll-ups, `unmet_demand_daily`, `investor_interest_daily`, `listing_view_scores`) read events only through **one normalising function per event type** (an upcaster) that maps every supported version to the current in-memory shape. No reader reads raw `props`; an architecture check enforces it.
- `listing_view_scores (visitor_id, listing_id, session_id, occurred_at, engagement_score, exit_type, shallow bool)`.
- `visitor_features (visitor_id PK, user_id nullable, features jsonb, confidences jsonb, features_version, updated_at)`.
- `nudge_log (id, visitor_id, user_id nullable, action_id, channel ENUM[popup, agent], params jsonb, reason_code, template_id, template_version, propensity, eligible_actions jsonb, decided_by ENUM[rule, or], shown_at, response, response_detail, responded_at)` — **append-only**.
- `unmet_demand_daily (day, country_code, admin_area_id, property_type, listing_type, price_band, bedrooms_band, result_band, searches)` — aggregates; a row is shown only when `searches ≥ 5`.
- `investor_interest_daily` (§41.12), `message_templates` and `message_template_versions` (§41.8a), `agent_turn_log` (§41.14).
- The runtime database role has only `INSERT` and `SELECT` on `nudge_log` and `user_consents` (§18, milestone 16).

### 41.6 Ingestion API
- `POST /api/v1/events`: up to 50 events per batch, 16 KB at most, each event validated against the schema of its type and its declared `v` (§41.3); answers **202 with no body** and never waits for the database. Its own rate-limit bucket (30 requests a minute per visitor and per IP). Requests without consent, from bots or with a bad Origin are dropped silently.
- **Invalid events are dropped one by one**, silently, and the rest of the batch is kept: an unknown type, an unknown version, a version older than the previous one, or props that fail the version's schema. Each drop is counted in the dropped-events metric (§41.11) with a reason label (`unknown_type`, `unknown_version`, `version_too_old`, `invalid`). The version lookup is an in-memory map, so it adds nothing measurable to the handler (p95 under 50 ms, §41.11).
- **Tests (OR-0d):** a v1 and a v2 event of the same type are both accepted and normalise to the same current shape; an unknown and a too-old version are dropped and counted while the batch still answers 202; a row written without a version reads back as version 1.
- **Late arrivals and clocks** (OR logic review 2026-12-17): `occurred_at` comes from the browser clock, so a wrong device clock or a stale batch could land in the wrong daily partition or after that partition's 60-day drop. The server stamps **`received_at`** on every event (stored with it); `occurred_at` stays as sent. An event whose `occurred_at` is older than the cutoff window (§41.4, starting 24 hours) measured against `received_at` is dropped and counted with its own reason label; an `occurred_at` in the future beyond the tolerance (starting 5 minutes) is clamped to `received_at` and the clamp is counted. Legitimate delay is short because the browser sends every 20 seconds and on page hide; 24 hours also covers a phone that was offline (for comparison, Google Analytics 4 ignores events that arrive more than 72 hours late).
- The browser sends with `navigator.sendBeacon` (fetch `keepalive` as a fallback) every 20 seconds while active and on `pagehide`.
- An in-memory queue; a writer flushes every 2 seconds or 200 events as one multi-row insert. Over the queue limit it samples 1 in 10, always keeping commitment and response events.

### 41.7 From events to features
- A job updates `visitor_features` every 60 seconds for visitors active in the last 15 minutes, and rolls up nightly (worker process, §40.1).
- **Engagement score per visit** (0–100; OR logic review 2026-12-17, the equation and worked visits in `formulas-v7.md` §2a): `S = 100·(0.30·c_d + 0.25·c_m + 0.15·c_s + 0.30·c_a)` with `c_d = min(1, d/(2·d̃))` (active dwell against the median d̃ per listing type, sale or rent, country and device class, computed nightly over 30 days of consented visits and stored with its version; fewer than 200 visits → the parent group; none → 45 s), `c_m` = half the share of photos seen plus half the share of room tags seen, `c_s` = sections reached over sections on the page, `c_a = min(1, strength/6)` for the strongest action (save 3, share 3, compare 4, enquiry or contact click 6, viewing request 8, offer 10). A component that cannot apply is dropped and the other weights renormalised; a return to the same listing within 10 minutes in the same session is one visit. **Shallow** = S < 30 and no action; **engaged** = S ≥ 60 (a `p+`); between them **neutral**; active dwell under 3 s with no action is shallow but only a weak `p−`. The score feeds only that visitor's features and learning, never the default order, a figure shown to a lister or another visitor's results. All numbers are `intelligence_params` (`behavior`), per country and versioned.
- **Visitor features**, each with a confidence: purpose, area affinity, price band (from filters and the prices of engaged listings, in log space), type, size and bedrooms, feature weights by contrast (what engaged listings share against bounced ones), bounce streak, stage (browsing, comparing, ready), urgency, fatigue, and **`budget_ceiling`**: when the visitor gave one budget number and keeps ignoring listings priced above it (at least 5 such visits, scored as above, same purpose, 30-day decay), the upper price tolerance for that visitor narrows, by half at most, and fades again if they engage above the budget; the budget itself never changes, it never applies to a from–to range, it acts only with `behavioural_personalization` in the visitor's own labelled surfaces (never the default order), the profile view shows and resets it, and "Why am I seeing this?" says it follows their own browsing (`formulas-v7.md` §1; built with the visitor features of OR-6). **A stated value (filters, `buyer_profiles`, what the user told the agent) wins over an inferred one; a criterion below the confidence threshold is not invented.**
- **Map features:** time per area, breadth, backtracking, map-versus-list time, time per sheet snap, zoom-limit hits; they feed area affinity and the "nearby area" suggestion.
- **Cold start:** new visitors start from area-level priors (the hierarchical valuation and the demand index), replaced as evidence accumulates.
- **Bounce diagnosis:** compare engaged, bounced and unseen listings on the §41.2 attributes by effect size, mapped to the one-tap reasons (price, size or layout, design and finishing, location, photos, other). The visitor's own answer overrides the estimate.
- **Pairs for learning (§40.4, v7.1):** `p+` is an engaged visit (engagement score ≥ 60), not any card open; `p−` is a shallow visit (strong; weak when active dwell is under 3 s, a possible mis-tap) or a card visible ≥ 1.5 s and ignored (weak, weighted by the position-bias estimate); a neutral visit (30 to 60) is neither. `N` counts informative pairs, not raw opens.
- **Features are the only thing the decision rules see.** Raw events never leave the ingestion and feature code.

### 41.8 Next best action (OR-6)
The decision port `DecideNextAction`: input visitor, trigger (`returned_to_list`, `listing_exit`, `search_changed`, `session_idle`), search-state hash and features; output `{action_id, channel, params, reason_code, ttl_seconds}` or none. It answers from features and rules held in memory. **The rule-based version ships first with the same contract**, so the front end and the log are built once; the learned policy replaces it behind its data gate (§40.13).

The catalogue, `none` as the default, the rule-based version first and the learned policy behind its gate stay. **The fixed caps are removed** (one prompt a session, 3 in 7 days, the cap of each action, "one a month" for the profile; OR logic review 2026-12-17): the rule follows how the visitor reacted to the previous suggestion.

| Action | Shown as | Eligible when (starting values) |
|---|---|---|
| `suggest_relax_filter` | the exact change shown | fewer than 5 results, and relaxing one filter adds at least 10 listings |
| `suggest_nearby_area` | a neighbouring area with its count | fewer than 10 results, and a neighbouring area has at least 10 eligible listings |
| `ask_whats_missing` | a prompt with one-tap reasons | `bounce_streak ≥ 3` (unchanged) |
| `offer_viewing` | one dismissible offer | the visitor is in the state "ready" |
| `offer_calculator` | one dismissible offer | the state "interested" and an investment purpose |
| `offer_compare` | one dismissible offer | 3 listings viewed with a dwell of at least 60 seconds each |
| `offer_watch_listing` | one dismissible offer | a listing viewed twice or with a dwell of at least 90 seconds, and no action on it |
| `offer_save_search` | one dismissible offer | the same search in 2 sessions or 3 returns, with no saved search |
| `show_contrast_matches` | a labelled "Suggested for you" rail **below** the list, never inside it | set in OR-6 |
| `complete_profile` | the readiness profile (§22.1) | set in OR-6 |
| `supervisor_followup` | a signal to the supervisor (§41.9) | per enquiry |
| `none` | silence | **the default** |

- **States** (`formulas-v7.md` §2b, phase 1 of the next-step prediction): **browsing** (S < 30 and no action in the session: silence, or one question about purpose and budget if none is stated), **interested** (S ≥ 60 on a visit and no action yet: a suggestion to save the listing or the search), **ready** (a save or compare action, or S ≥ 60 on two listings in one session: a suggestion to send an enquiry or request a viewing). The actions read only these states, never a predicted probability. A logistic model of "enquiry or viewing request within 7 days" (phase 2) replaces the rules only with 1,000 visitors who enquired and 1,000 who did not, all with `behavioural_personalization`, and only if on the last 30 days held out its AUC is at least 0.70 and 0.03 above the rules'; until then `nudge_log` records for every decision the state, the features and the outcome after 7 days. **A prediction never changes the order of results** and never enters MatchScore, the best-fit order, "Suggested for you" or the trending rail; per-area forecasts for staff use aggregates with the minimum counts of this section. The thresholds are `intelligence_params` (`behavior`).
- **Priority:** when several are eligible, the first in this fixed order that is not blocked by the reaction rule is shown: `suggest_relax_filter`, `suggest_nearby_area`, `ask_whats_missing`, `offer_viewing`, `offer_calculator`, `offer_compare`, `offer_watch_listing`, `offer_save_search`, `show_contrast_matches`, `complete_profile`. The others wait.
- **Reaction rule** (replaces the caps): each suggestion gets a recorded reaction in `nudge_log` before the next one can appear. **Positive:** the visitor tapped it, answered it or did the suggested action. **Ignored:** it stayed visible for 10 seconds or more while the visitor carried on without touching it, or it expired. **Negative:** the visitor closed it, chose "not interested" or turned suggestions off. After a positive or an ignored suggestion the next one may appear; after a negative one, none for the rest of the session; two ignored in a row count as negative; nothing appears while the previous one has no reaction yet.
- **Memory across sessions:** after the visitor closes an action of type X, that type is not shown for 7 days; after closing it twice, for 30 days. Turning suggestions off ends them until the visitor turns them on again in Settings. The same action with the same parameters is not shown twice in a session. Still in force: nothing within 30 seconds of a commitment action, and nothing while a form is open.
- **Technical guard:** at 10 suggestions in one session the code stops and logs an error; a protection against a defect, not a product rule, which normal use never reaches.
- **Browse and bounce:** on return to the list, if `bounce_streak ≥ 3` (shallow visits in a row with the same search-state hash; shallow = engagement score below 30 and no action, §41.7), show `ask_whats_missing` (starting thresholds, decision D10; tuned with real traffic).
- Example: a visitor sees "relax the filter" and taps it (positive), so "neighbouring area" may follow; the visitor closes it (negative), so nothing more appears in this session and that action stays away for 7 days; the next session starts the other types afresh. The values 5, 10, 60, 90, 10 seconds, 7 and 30 days, 10 suggestions, 2,000, 300, 5 % and the range 0.8 to 1.25 are `intelligence_params` (`behavior`), per country.
- **Default text** (the live text comes from §41.8a): «يبدو أن هذه الخيارات لا تناسبك تمامًا. ما الذي ينقص؟» with السعر، المساحة أو التوزيع، التصميم والتشطيب، الموقع، الصور لا تكفي، شيء آخر and «أرني خيارات مختلفة»; "These may not be quite right. What's missing?" with Price, Size or layout, Design and finishing, Location, Photos aren't enough, Something else and "Show me different options". A "Why am I seeing this?" link says it follows their own browsing in this session and can be turned off in Settings.
- **After a choice:** the answer is stored in `nudge_log` and raises that dimension's confidence; the system offers **visible, removable** changes (e.g. "design and finishing" proposes the finishing and condition filters and a labelled contrast rail). **Nothing changes the main order.**
- **Policy over time:** rules first (eligibility, then the fixed priority, then the reaction rule). Later a contextual bandit over the same catalogue, trained on `nudge_log` with the logged propensity and eligible set (so it can be evaluated offline). **Learning gate:** it replaces the rules only with at least **2,000 logged decisions with at least 300 commitments**, and when the offline evaluation (inverse propensity) shows a commitment rate at least **5 % higher in relative terms** with no rise in closings or opt-outs. Reward: **+1** for a commitment (an enquiry, a viewing request or a save), **−0.2** for a closing, **−1** for turning suggestions off.
- **Exposure audit:** for each rail, "Suggested for you" and "Trending in your area" (§40.3), the share of impressions of each lister type, listing age band and price band divided by its share of the eligible supply must stay **between 0.8 and 1.25**. If it leaves that range, that surface switches itself off in the country until a super_admin reviews it. Exploration slots stay with the bandit.

### 41.8a Message copy: admin-controlled, per country and dialect
Every visitor-facing text of §41.8 (headings, questions, one-tap reasons, buttons, "Why am I seeing this?") is **content the super_admin edits** in the back office (§9), per country, language and dialect, with no deploy (the admin-control rule).
- `message_templates (id, key, channel ENUM[in_app, email, whatsapp], action_id nullable, legal bool, status ENUM[draft, active, retired], created_by, created_at)` and `message_template_versions (id, template_id FK, version, language ENUM[ar, en], country_code nullable, dialect nullable, title, body, options jsonb, button_labels jsonb, valid_from, valid_to, approved_by, approved_at, change_reason)`. **A version is immutable once shown**; an edit makes a new one.
- **Stable reason codes** (`price`, `size_layout`, `design_finishing`, `location`, `photos`, `other`): only the wording changes, so analytics and the OR keep working.
- **Dialects:** the super_admin keeps the dialect list (e.g. MSA, Jordanian, Gulf) and sets each country's default `copy_dialect` (a country setting, **never inferred from the visitor**).
- **Resolution order:** country + language + dialect → country + language → the language's default dialect → **the built-in text in `ar.json` / `en.json`, which always exists as the last fallback** (decision C5; CLAUDE.md rule 6). A template cannot be activated without both an Arabic and an English version.
- **Safe editing:** placeholders only from an allow-list (`{area}`, `{count}`, `{filter}`, `{currency}`); plain text, escaped when drawn: no HTML, links, phone numbers or emails; limits title 60, body 180, button 24 characters; a live preview in Arabic (RTL) and English (LTR), light and dark, at mobile width; "Aqarest" stays in Latin letters. A text may not promise ranking benefits, create pressure ("last chance"), mention other users' behaviour, or use the word "opportunity".
- **Legal texts** (`legal = true`: the consent notice, opt-out, "Why am I seeing this?") change only with the lawyer-approved text recorded (`approved_by`, a reference).
- **Workflow:** draft, preview, approve, active from `valid_from`, one-click rollback; every change audited (`message_template_changed`). Super_admin only in phase 1.
- **Speed and scope:** active templates are held in memory per country and refreshed on change; the decision response carries only the resolved text for the visitor's country, language and dialect. `nudge_log` stores the template and version. The §33 alert texts may adopt the same templates later. [P2] testing two wordings, assigned randomly and stably per visitor, never from behaviour features.

### 41.9 Staff signals and aggregates
- **Supervisor signals** (flag `behavior_staff_signals`, after milestone 9; decision C12): only for an **identified user who has made an enquiry or viewing request**, shown to the **supervisor in scope** (filtered in the service) and the super_admin, **never the lister**: listings viewed and how often, the stage, calculator use, similar listings saved. Every view is audited. It informs the first response but **never changes the deadline or the first response**, which are the same for every enquiry (§22.1, §26), and it does not enter the enquiry quality band unless the super_admin adds it to the written rules and the bias review is repeated.
- **Unmet demand** appears in the back office and, as aggregated counts only, on the lister dashboard (§11).

### 41.10 Tests
- The same search returns the same ids in the same order with an empty and a heavy history (every sort except "Best fit for me"); search and listings do not import the behaviour code; no behaviour field appears in a listing or search DTO or an `ORDER BY`.
- No event, log or DTO contains coordinates, a destination, a phone number or an email; the OpportunityScore never appears in a public DTO.
- Staff endpoints refuse anonymous visitors; listers never receive per-visitor data; rows below 5 searches and investor-interest figures below 10 users are never exposed.
- Consent, withdrawal and GPC stop collection and prompts, **each purpose on its own**.
- Reaction rule (§41.8) across both channels: no suggestion while the previous one has no reaction, none for the rest of the session after a negative one, two ignored in a row count as negative, the 7- and 30-day memory per action type, silence after a commitment and while a form is open, the fixed priority order, and the 10-suggestion technical guard; a reaction in the popup counts for the next suggestion in the agent and the other way round.
- Message copy: no activation without Arabic and English; unknown placeholders, HTML, links and phone numbers refused; resolution order and fallbacks; a used version cannot change; no other country's text reaches a visitor; legal templates need a recorded approval; changes audited and rolled back.
- Rail audit: impressions by lister type, listing age and price stay within tolerance of eligible supply.
- Every flag off: the platform works (§32.3).

### 41.11 Performance and capacity
- **Off the request path:** sendBeacon; the handler validates, queues and answers 202. Batch work runs in the worker process (§40.1).
- **Small and batched:** one multi-row insert about every 2 seconds; about 20–40 events per 10-minute session, about 300 bytes each; daily partitions with one index, dropped when old. Estimate to verify: about 100 MB a day per 10,000 sessions, about 6 GB at 60 days.
- **Isolation:** the behaviour writer and the worker have their own small pools (3–5 connections); heavy roll-ups run in the country's quietest hours.
- **Latency targets:** ingestion p95 under 50 ms, decision p95 under 100 ms; the browser evaluates the rule first and asks the server asynchronously, so the page never waits.
- **Back-pressure and kill switches:** sampling over the queue limit; prompts switch off automatically if the writer lags more than 30 seconds; the flags switch everything off without a deploy. Metrics: queue depth, writer lag, latencies, dropped and sampled counts.
- **Acceptance before enabling in production:** with the 10,000-listing test data, the p95 of `/map/points`, `/listings` and the listing page with simulated event traffic at ten times the expected peak must stay within about 5 % of the run without it. If ingestion fails this, it moves to the worker process.

### 41.12 Investor interest across countries (OR-3; flag `investor_interest`)
- **Signals:** searches and saves in investment segments, yield or price-per-m² indicators and heat maps viewed, calculator use, compare, financing requests, viewing and remote-viewing requests, offers, investment-purpose enquiries, zero-result searches by investors, and outcomes (closed deals and payment method).
- **Origin is residence, never nationality** (decision D6): the stated `residence_country` (§22.1) and the coarse visitor country from `session_start`. This shows cross-border flows ("investors living in A looking at B").
- `investor_interest_daily (day, country_code, admin_area_id, property_type, listing_type, price_band, origin_group ENUM[local, cross_border], origin_country nullable, users_searched, users_engaged, users_saved, users_enquired, users_viewing, users_offer, zero_result_users, supply_active)`. Each user counted once per segment by their strongest signal with a 30-day decay (the demand rule, §40.8), **consented users only**. Nothing is published below **10 distinct users**, and `origin_country` only above it.
- **Index** per country, area and segment: demand over supply (`R`, §40.8), conversion quality (qualified enquiries per engaged user), estimated net yield against the area reference, and momentum (growth in saves and enquiries), each normalised by **percentile within the country**, never by raw counts or currency amounts.
- **Cautions:** always divide by supply and traffic; filter bots; interest is not returns (check against `market_series` and `market_baselines`). Shown as «اهتمام المستثمرين» / "investor interest", **never "opportunity"** (§40.14), staff-only at first and public only after the country passes a data threshold and the wording review.
- **Never part of the OpportunityScore** (OR logic review 2026-12-17, §40.6): investors who see a high score would raise the interest, which would raise the score. The index may only appear beside the score in the investor card as its own indicator under its own name (where `investor_interest` is on and the 10-user minimum is met), and serve as the prior of the liquidity risk indicator through `R = D/(S+1)` (§40.8) when DLS sales counts are not available and the area has fewer than 20 closed, expired or withdrawn listings in 12 months.

### 41.13 Lawyer review
Items 26–32 of §29.6.

### 41.14 Agentic AI chat (AI-2; flag `agent_chat`, entitlement `ai_advisor`)
The conversational AI, the only AI feature before launch (§37.0). **The OR stays the decision-maker; the agent is a channel and a language layer, not a second brain** (decision D11, §40.1).
- **Contract:** the agent calls the OR through a small set of typed, read-only tools: match for a listing, value and range, finance figures, nearby, demand and suggestions, next best action. Every tool answer carries its provenance (formula version, parameter version, reliability, missing flags). The agent may translate, choose wording and dialect, format numbers, currency and units as the country displays them, and turn reason codes into plain sentences; it **never changes a value, a range, an order, a reliability level or a caveat**, and never drops a required label such as "based on asking prices". A **grounding check** compares every number in a reply with the tool outputs, allowing only display formatting and rounding, and **blocks the reply** when they do not match (recorded in the usage ledger, §38.8).
- **One decision point:** the agent does not decide when to prompt. `DecideNextAction` returns the action and a channel (`popup` or `agent`), and the §41.8 reaction rule applies across both channels (decision C15): a reaction in one channel counts for the next suggestion in the other. With the AI off, the popup flow works unchanged, and every test runs with the flag off.
- **Stated needs beat inferred ones:** what the visitor tells the agent (budget, area, bedrooms, purpose) is saved as **structured** stated criteria for the session and, with the `agent_chat` and `behavioural_personalization` consents, in the profile (Settings can clear it), never as free text. New events: `agent_criteria_stated`, `agent_tool_called` (tool, OR version), `agent_suggestion_shown` / `accepted` / `dismissed`, `agent_handoff_requested`.
- **Neutrality** (decision C16): the agent shows listings only from OR and search outputs, in the same neutral order. It never favours a lister, package or listing age, never mentions other visitors' behaviour or staff-only risk flags, never reveals true coordinates or contact numbers beyond what the page shows (§8), and never pressures. The entitlement gates the advisor itself, never which listings appear or rank: a test asks the same question as a free and a paid visitor and compares the listing order.
- **Tool scope:** with the consents, the agent saves criteria, searches, follows and profile updates directly, with a short "Saved" line and an undo. Actions that send the visitor's contact details to someone or state an amount (an enquiry, a viewing request, an offer) run through the normal services and **need one tap on "Send"**; the list is a per-country parameter (`agent_confirm_actions`). Handoff to a supervisor is always available.
- **Untrusted text:** listing descriptions, visitor messages and tool text are data, never instructions (prompt-injection defence). The agent cannot call tools outside its list; tool inputs are validated by the same Zod schemas.
- **Privacy** (decision C17, D12): a visible notice that the visitor is talking to an AI; **raw transcripts kept 30 days** (a parameter); phones and emails stripped (§8.1) before storage; only the structured extraction and the tool-call log persist, at the usual retention. Fields sent to the model are minimal: no anchors, no true coordinates, no contact data, no staff-only fields (§37). The provider's terms must exclude training on the data.
- **Language:** the visitor's language, in the country's `copy_dialect` (§41.8a). Consent and legal texts come verbatim from legal templates, never paraphrased.
- **Cost and failure:** provider calls run in the worker process with a per-session token budget, rate limits and the monthly cost cap (§37, §38.8). If the provider fails or the budget ends, the popup flow and normal search continue; the page never waits for the agent.
- **Review log:** `agent_turn_log (session_id, turn, tool_calls jsonb, or_versions, grounded bool, blocked_reason, created_at)`, kept per §41.4 for quality and bias review.
