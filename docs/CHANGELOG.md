# Changelog

One short entry per milestone (see `docs/SPEC.md` §18). New entries are written in `docs/changelog/unreleased/<branch-name>.md` and moved here by `npm run changelog:collect` when a release is cut — don't edit this file in a PR.

## Milestone 1 — Scaffold (2026-11-25)

- Removed the Replit prototype (`client/`, `server/`, `server/schema.sql`); it is preserved under the git tag `legacy-replit`.
- Added `docs/SPEC.md`, `CLAUDE.md` and this changelog. The spec now records hosting decisions: GoDaddy Node.js Hosting (Node 22), managed PostgreSQL + PostGIS (Supabase or Neon) in production, and object storage (Cloudinary or Cloudflare R2) for production images.
- Scaffolded React 19 + React Router v7 (framework mode, SSR) + TypeScript (strict) + Vite 8 + Tailwind CSS v4, served by Express 5 (`server/index.ts`). Port from `process.env.PORT`; `engines.node` is `>=22.12 <23`.
- Routing: `/:lang/:country/map`, with `lang` ∈ {ar, en} and `country` validated (Zod) against the active-country list (`jo` only). `/` and `/:lang` redirect to the map; anything else returns a localized 404. `<html lang dir>` is set server-side.
- i18n: `app/i18n/{ar,en}.json` with `t()` supporting interpolation (Western digits) and plurals via `Intl.PluralRules`, including all six Arabic forms.
- Layout shell: header with logo, country badge, language switcher and theme toggle (dark default; cookie-backed so SSR renders without a flash). Theme tokens from SPEC §14 (light palette is provisional). Self-hosted Cairo / DM Sans fonts.
- API: `/api/v1` router; `GET /api/v1/health` returns `{status}` only in production and adds env/node/uptime/DB status in development.
- Database: Knex (`knexfile.ts`, `db:migrate`/`db:rollback`/`db:seed`), first migration enables PostGIS, `docker-compose.yml` for `postgis/postgis:16-3.4`, published on host port `DB_PORT` (default 5433, so it does not clash with a local PostgreSQL on 5432). Verified: container healthy and the PostGIS migration applies.
- ESLint 10 flat config (`eslint.config.ts`): `@eslint/js` + `typescript-eslint` recommended, `react-hooks`, and a local rule `aqar/no-physical-direction` that rejects left/right Tailwind utilities (`pl-`, `mr-`, `left-`, `text-right`, `border-l`, `rounded-tl`, …) in `className`/`class` and `cn`/`clsx`/`cva`/`twMerge` calls, suggesting the logical equivalent; `rtl:`/`ltr:` variants are allowed. Utilities with no logical form (`translate-x-*`, `bg-linear-to-l/r`/`bg-gradient-to-l/r` incl. diagonals, angled `bg-linear-45`/`bg-linear-[25deg,…]`, `origin-*-left/right`) and arbitrary properties/values containing left/right (`[margin-left:…]`, `[background-position:left]`) are also flagged, with a logical property where one exists (`[margin-inline-start:…]`) or else an explicit `ltr:`/`rtl:` mirrored pair. CSS is linted with `@eslint/css` + `tailwind-csstree`: the same rule checks `@apply`, and `css/prefer-logical-properties` flags left/right properties and values (`margin-left`, `right`, `text-align: left`); block-axis/size properties and viewport units are allowed.
- Vitest: 140 tests covering Arabic/English plurals, ar/en key parity, route-param validation, the health endpoint and the RTL lint rule.
- Repo hygiene: `.gitattributes` (LF), extended `.gitignore` (`.env`, `node_modules`, build output, `uploads/`), `.env.example`, `.nvmrc`.

### Known gaps
- CSS is parsed in `tolerant` mode (needed for Tailwind `@apply` syntax such as `!mr-2`), so CSS syntax errors are not reported by lint. `css/prefer-logical-properties` still flags `resize: horizontal|vertical` (the rule cannot allow-list it).
- Conic gradients (`bg-conic-*`) and gradients set through CSS variables (`bg-linear-(--x)`) are not checked.
- `react-router typegen`/`build` print a deprecation warning (`envFile` → `envDir: false`) from React Router's own Vite config, not from this repo.
- Node 22 not verified locally (dev machine runs Node 24); all dependencies declare Node 22.12+ support.

## Milestone 2 — Database (2026-11-26)

- Migrations (`server/db/migrations`): countries and per-country settings, the address field catalog with per-country `visibility`, `admin_areas` (PostGIS `geography`, `source` = osm/generated/manual, `name_en_reviewed`), companies/users, refresh tokens, `properties` (status/precision/currency CHECKs, currency taken from the country by trigger, `point` + stored `display_point`), `property_identifiers` (never public), images, contact numbers, saved listings, and the P2 tables phase 1 writes to (`price_history`, `property_views`).
- Services: phone encryption + keyed hash (`cryptoService`) of the country-normalized E.164 number (`normalizePhone(input, countryCode)` in `app/shared/phone.ts`: local formats for JO/KW/SA/AE or `+`/`00`; prefixes checked against `countries.phone_prefix`), index on `properties.owner_phone_hash`, scrypt password hashing at N=2^17, r=8, p=1 (older hashes still verify; `needsRehash()` for upgrade on login), location (stored privacy offset, pin → deepest area with the 5 km nearest-centroid fallback and `needs_location_review`, area path), identifier normalization/matching and address field handling.
- Boundary import (`npm run db:import-boundaries -- JO`): reads `data/boundaries/JO/manifest.json` and upserts `admin_areas` in one transaction — 12 OSM governorates, 4 cities built from their OSM districts, and ~147 Amman neighbourhood cells (nearest-point cells clipped to Amman; Dabouq keeps its OSM polygon; Jubeiha placed by hand). Re-runs keep ids and slugs, never touch `manual` rows, and keep an English name marked reviewed unless the repo curates a replacement (manifest override, union group or manual point); missing English names are transliterated and flagged for review. OSM data is committed with sources and ODbL attribution in `data/boundaries/JO/SOURCES.md`; `scripts/fetch-osm-boundaries.ts` refreshes it.
- Dev seed (`server/db/seeds/01_dev_data.ts`, refuses to run in production, deterministic): 1 admin, 2 agents in a verified company, 3 owners; 40 published listings across Amman areas and other cities, 3 pending (one pinned just across the border, flagged for location review), 2 sold; exact/approximate mix, price history, property identifiers and contact numbers.
- Database tests (`npm run test:db`, `vitest.db.config.ts`): recreate a `*_test` database, check migrations roll back and forward, CHECK constraints match `app/shared/constants`, and cover the boundary import (re-run stability, reviewed/manual protection, pin lookup) and the seed. `npm test` excludes them. CI runs them against a PostGIS service with throwaway keys.
- Runtime moved to **Node 24 LTS** now that hosting is a VPS: `engines.node` `>=24 <25`, `.nvmrc` `24`, `@types/node` ^24, CI, CLAUDE.md and SPEC §0 updated. esbuild's install script is approved in `allowScripts` (pinned to the installed version).

### Known gaps
- Generated Amman neighbourhood cells are approximations until admins redraw them (admin boundary editing is P2). The 21 Greater Amman municipal districts are recorded but not imported.
- An OSM `name:en` change does not replace a name already marked reviewed; curate it in `manifest.json` to force it.
- Each password hash or verify uses ~128 MiB and a few hundred ms. (Milestone 3: at most 2 run at once, and login is rate-limited.)
- (Done in milestone 3: dummy hash for unknown emails, `needsRehash()` on login.)

## Milestone 3 — Auth (2026-11-27)

- **Sessions** (SPEC §13): 15-minute HS256 access JWT (`sub`, `role`, `sid`) + opaque 256-bit refresh token, in httpOnly SameSite=Lax cookies (`Secure` + `__Host-` over https). Every API and page request re-reads the user and checks the session is active, so suspension, role changes and logout apply at once. Refresh tokens are stored as HMAC-SHA256, rotated on use (pages and API) with a 30 s grace window for concurrent requests; reuse after that revokes the whole family. Lifetime: 30 days idle / 90 days absolute, admins 1 day / 7 days (new column `refresh_tokens.family_started_at`; the cap follows the user's current role).
- **Auth service** (`server/services/authService.ts`): register (always `owner`, optional phone normalized for the country), login (dummy scrypt hash for unknown emails, one error for wrong email or password, "suspended" only after the right password, `needsRehash` re-hash, `last_login_at`, expired tokens pruned), session resolution, logout. scrypt runs at most 2 at a time.
- **API** `/api/v1/auth`: `POST register | login | refresh | logout`, `GET me` — Zod-validated, explicit response fields, error codes with 400/401/403/409/429. `requireAuth` / `requireRole` middleware; `requireUser` / `requireRole` for loaders and actions.
- **CSRF**: origin check on every POST/PUT/PATCH/DELETE (API and page actions, including `/theme`) against `PUBLIC_BASE_URL` (`Origin` → `Sec-Fetch-Site` → `Referer`; none → 403). Logout is POST only; `?next=` accepts same-site paths only.
- **Rate limits** (`rate-limiter-flexible`, in memory): 100/min per IP on `/api/v1`, 5/min per IP for login + register (API and forms share it), 10 failed logins per email per 15 min; 429 with `Retry-After`. `trust proxy` = loopback in production (Caddy).
- **Pages**: `/:lang/login`, `/:lang/register` (forms with translated field errors, RTL/LTR checked), logout button and user name in the header (`useAuth()`); the root loader passes only `{ id, name, role }`.
- **Phones**: Jordanian landlines `0[2356]XXXXXXX`, mobiles typed without the leading 0 (JO, SA, AE), and Jordanian mobiles limited to 077/078/079 (also for `+962…` input).
- **Env**: `JWT_SECRET`, `REFRESH_TOKEN_SECRET` (32 bytes base64, different) required at startup; `PUBLIC_BASE_URL` validated. CI generates throwaway keys.
- New dependencies (MIT/ISC, no install scripts): `jose`, `rate-limiter-flexible`, `cookie`.
- Tests: 318 unit (tokens, cookies, origin check, `next` paths, limits, semaphore, schemas, phones, role middleware) and 88 database/HTTP (register/login, dummy hash, re-hash, suspension, rotation, grace, reuse, idle/absolute caps incl. admin and promotion, logout, API status codes and field allow-lists, CSRF, 429s). A 22-step end-to-end run against the dev server (forms, cookies, rotation, logout, leak check of page HTML, rate limit) passed.

### Known gaps
- Rate-limit counters live in memory: they reset on restart and do not work across several processes (fine for one VPS process).
- No email verification or password reset (needs sending email; not in phase 1). No "log out on all devices" yet.
- Registration is for Jordan only (`DEFAULT_COUNTRY`) until other countries go live.
- Old `refresh_tokens` rows are pruned per user on login; there is no scheduled cleanup yet.

## Milestone 4 — Map search (2026-11-27)

- **Map** (`app/components/map/MapView.tsx`, client-only): MapLibre GL 6 + OpenFreeMap tiles, no API key. `dark` basemap for the dark theme (default) and `positron` for light, both muted so the pins stand out; the basemap swaps with the theme. Basemap labels show one language (`name:ar` / `name:en`, falling back to `name`). **Arabic is shaped by MapLibre 6 itself**: the RTL text plugin is deprecated there and replaces the built-in support, so it is not loaded. "© OpenStreetMap contributors" is always visible (never collapsed, also on mobile) next to OpenFreeMap's own credit. Controls mirror in RTL (`controlPosition()`).
- **Drill-down**: governorate / city / neighbourhood outlines and labels appear from each level's `map_min_zoom` (6 / 9 / 12 for Jordan); clicking an area zooms to it. The full address path of the area in view (e.g. الأردن › عمان › عمان › عبدون) updates while panning and zooming; each part zooms back out. Governorate and city dropdowns jump to an area. No external geocoding.
- **Pins and clusters**: short prices (`85K`, `1.2M`, `450/mo`, translated suffix) in sale gold / rent teal / exchange purple from the theme tokens, a ring for featured listings, clusters that zoom in on click. Hovering a card highlights its pin; clicking a pin scrolls to its card (desktop) or opens a mini card (mobile).
- **Search**: filters of SPEC §5.3, sort, pages of 20, "search as I move" (300 ms debounce) or "Search this area", draw-to-search (terra-draw) with "Clear area". All of it lives in the URL (`useMapUrlState`), so every view is shareable; map moves update the URL without re-running loaders (`shouldRevalidate`).
- **Client cache**: points are fetched for the view padded by 25 %; zooming in or small pans inside it with the same filters do not refetch. A 429 shows a gentle message and retries after `Retry-After`.
- **API**: `GET/POST /api/v1/map/points` (cap 3,000 + `truncated`; adds `rent_period` to the SPEC's point properties), `GET /api/v1/listings` (cards in the page language), `GET /api/v1/areas/tree | outlines | at`. One Zod schema for URL, loader and API (`app/shared/schemas/mapSearch.ts`); published listings and `display_point` only, explicit fields (no phone, true point, address or identifiers — tested). Self-crossing polygons are refused (400).
- **Rate limits**: `/map/points` has its own 60/min per IP and is not counted in the general 100/min; listings and area calls stay under 100/min.
- **Page**: server-rendered first paint (results, count, address path); desktop split view with the list on the start side; mobile full-screen map with a three-position bottom sheet, filters sheet and a bottom nav with Map and the account link only (Saved/Add/Profile come with milestones 6 and 8).
- **RTL lint rule** extended: physical keys/values in JSX `style` objects, MapLibre `addControl(…, "top-left")` corners and left/right `Popup`/`Marker` anchors.
- **Theme**: new token `--color-on-accent` for text on gold/teal/purple (pins, badges); the gold buttons now use it, fixing light-on-gold text in the light theme.
- Fixed while testing in a browser: MapLibre 6's worker is now served as a bundled asset (`setWorkerUrl`) — without it the map failed to load in both dev and the production build; pin images use `setMissingStyleImageResolver` (the `styleimagemissing` event only served the first tile, so most pins were invisible); the map container is sized explicitly (MapLibre's CSS overrides `position`).
- New dependencies (BSD/MIT, no install scripts): `maplibre-gl`, `terra-draw`, `terra-draw-maplibre-gl-adapter`, `zustand`.
- Tests: 359 unit (search schema/URL round-trip, polyline, geometry, price labels and formatting, points cache, basemap label rewrite and theme swap, control positions, new lint rule cases) and 102 database/HTTP (published-only, display point never the true point, every filter, polygon search, invalid input, paging/sorting/language fallback, area tree/outlines/path per zoom, the separate 60/min limit). Browser check in Edge (headless) against the dev server and the production build: ar/en × dark/light, drill-down path, no refetch on zoom-in, URL state, filter refetch, mobile sheet and nav, worker and attribution.

### Known gaps
- Listing cards are not links yet: the detail page arrives in milestone 5. There are no photos until the submit wizard (milestone 6), so cards show a category icon.
- The map chunk is ~1.2 MB (≈320 kB gzipped) plus a ~550 kB worker, loaded only on the map page.
- The overlay panels (address path, jump-to, tools) can cover pins near the top of the map on small screens.
- The site has no favicon yet (`/favicon.ico` → 404; not new).
- Vite's dev live-reload socket fails when another dev server already uses its port (24678) — development only.

## Hotfix — dev server (2026-11-27)

- **Symptom:** `npm run dev` answered every page with "App services are not set (provideServices must run first)".
- **Cause:** a dev server process started before pulling milestones 3–4. `tsx` does not reload `server/index.ts`, but Vite reloads `server/app.ts` and the routes from disk on every request, so new route code ran inside the old Express app, which never set the services. A freshly started `npm run dev` worked (Windows, Node 24).
- **Fix:** `npm run dev` now runs `tsx watch`, so the server restarts when server code changes (e.g. after `git pull`). The React Router handler and its `getLoadContext` are now created in `server/createServer.ts` for both modes (dev: Vite's `virtual:react-router/server-build`; production: React Router's default `build/server/index.js`) and close over this process's services, so `provideServices`/`res.locals.services` and `server/app.ts` are gone.
- **Test:** `server/createServer.db.test.ts` builds the real development setup (Vite middleware, React Router, auth) against the test database and renders `/ar/jo/map`, `/en/login` and `/`.

## Milestone 5 — Listing detail page (2026-11-27)

- **Page** `/:lang/property/{id}-{slug}` (server-rendered): gallery, title, price and price per m², type/category badges, breadcrumb from the area hierarchy (each step opens the map there) plus the address fields the listing allows (§4.3), features grid (land hides rooms/floors), amenity chips (fixed tag list `AMENITY_TAGS`), description, location map (pin for exact listings, a ~300 m circle for approximate ones, loaded when scrolled near), proxy contact (call / WhatsApp, sticky bar on mobile), save, share (native share where available, copy link, WhatsApp), view count, owner/agent card (initials avatar, member since, company + verified badge; never a phone or email; individuals — owners and admins — show their **first name only**, agents their full name with the company, in the page and the API), similar listings. Title, meta description and canonical link (JSON-LD, Open Graph and hreflang are milestone 9). A missing or wrong slug redirects (301) to the canonical URL.
- **Visibility:** `published`, `reserved`, `sold` and `rented` are public; reserved/sold/rented show a status banner, and sold/rented show no contact number. `draft`, `pending`, `rejected` and `archived` are 404, except for the owner and admins, who get a preview with a banner, `<meta name="robots" content="noindex">`, `X-Robots-Tag: noindex` and `Cache-Control: private, no-store` (page and API).
- **Gallery** (own component, no new dependency): native scroll-snap swipe that mirrors in RTL, arrow keys in reading direction (in Arabic ← is next) plus Home/End, thumbnail strip, full-screen lightbox (`<dialog>`, Esc closes), only the current photo and its neighbours loaded.
- **Contact** (`contactService.resolveContactNumber`, SPEC §8): property → area and each ancestor → country → global, active numbers only. **`properties.contact_number_id` is dropped** (migration `20261128000100`, existing values carried over first): a listing's own number is a `contact_numbers` row with `scope = 'property'`.
- **Views** (`viewService`): the page reports a view from the browser after it loads (bots and prefetches don't count); at most once per visitor per listing per rolling 24 h; never the owner or admins; only public listings. The visitor is an HMAC of a first-party httpOnly `aqar_vid` cookie (or of the IP without cookies); raw ids are never stored. `POST /api/v1/listings/:id/view` has its own limit (30/min per IP, not counted in the general 100/min) and always answers 204.
- **Similar listings:** published only, same category and type, nearest 4 within 5 km (`ST_DWithin`), the rest filled from the same city, newest first.
- **API:** `GET /api/v1/listings/:id`, `GET /api/v1/listings/:id/similar`, `POST /api/v1/listings/:id/view`, `PUT`/`DELETE /api/v1/listings/:id/save` (signed in; public listings only). One public serializer (`listingService.getListingDetail`) with an explicit field list for the page loader and the API.
- **Map:** result cards (and the mobile mini card) link to the detail page; cards carry `slug`.
- **Seed:** listing photos are SVG placeholders generated locally into `UPLOAD_DIR/seed` (nothing downloaded); listings now have amenities and apartment numbers (`admin_only`).
- `publicOrigin` (from `PUBLIC_BASE_URL`) is passed to loaders through the load context for absolute URLs; MapLibre's one-time setup moved to `app/components/map/mapSetup.ts` (shared by both maps).
- Tests: 371 unit (listing URLs, contact links, circle ring, visitor ids/hashes/cookie, public owner name) and 129 database/HTTP. New: the API and the **rendered page HTML** never contain the owner's phone (in any written form), the true point of approximate listings, property identifiers, `admin_only` fields, `exact_only` fields of approximate listings, or an individual owner's full name (or surname); visibility and preview headers; contact resolution order; view counting (dedupe, rolling 24 h across midnight, owner/admin, statuses, 429); similar listings; save/unsave; slug redirect and 404s. Browser check in Edge (headless) on the dev server: ar/en × dark/light, desktop and mobile, gallery keys/swipe/lazy loading/lightbox, approximate circle, save toggle, card links.

### Known gaps
- No photos are uploaded yet (milestone 6); listings without photos show a placeholder panel.
- Similar listings fill up from the listing's `city` level; a listing with no city in its path only gets nearby ones.
- The view count shown is the stored counter as of the page render (it does not update live).
- Pre-existing, seen while testing: `/en/login?next=…` logs a React hydration warning because the header's language/login links encode `next` differently on the server and in the browser.

## Spec update — missing features and revenue model (2026-11-27, docs only)

- **Text search** (SPEC §5.6, new milestone **4b**, scheduled right after milestone 6): bilingual free-text search over titles, descriptions and area names with Arabic normalization (`أ/إ/آ → ا`, `ة → ه`, `ى → ي`, diacritics removed) and typo tolerance, location autocomplete over `admin_areas`, and "near me" (browser location on user action only). PostgreSQL only: full-text search + `pg_trgm`.
- **Milestone 7 additions** (§9): agent applications (approval sets `role = agent` and links/verifies the company), enquiry log (caller data encrypted; listers see counts only; enquiries let a deal be traced to AQAR), append-only `audit_log` for every admin action, real-phone view, commission change and failed login.
- **Milestone 8 additions** (§11): agent dashboard and owner statistics.
- **Revenue model** (new §19, §0): commission on concluded deals, paid by the lister (agent or owner), 1 % by default and configurable per country, stored per deal; terms accepted at submission (milestone 6); final price captured when marking sold/rented (milestone 8, admin correction in 7); `commissions` table, admin commission screens and invoices (milestone 7), "My commissions" for listers (milestone 8); manual collection in phase 1. Brokerage licensing and the terms need legal review. Open questions listed (exchange deals, deals outside AQAR enquiries, sales tax/invoicing).
- **Launch readiness** (new §20, milestone **11**): free-tier email provider, email verification, password reset, new-device login notice, personal-data export and account deletion (Jordan PDPL). No SMS OTP in phase 1. **Deployment** becomes milestone **12** (§18).
- **Phase 2** (§12): price insights, home/discovery page, CSV bulk upload, follow agents/companies, admin broadcasts, daily interest notifications, email notifications, ownership documents, "Get directions", online commission payment, compare up to 4 (to decide), PWA with push, SMS OTP as a later option.
- Related updates: roles (§3), listing fields and status rules (§4.1–4.2), submission step 5 (§7), security notes (§13), email variables in the environment example (§16).
- **Closing a listing** (§4.1–4.2, §9, §19): archiving a published or reserved listing asks for a reason (`close_reason`: sold/rented through AQAR, elsewhere, or no longer available; stored with `closed_at` and audited). "Through AQAR" goes to the final-price step and ends as `sold`/`rented` with a commission record, like marking sold/rented directly. The admin commissions screen (milestone 7) lists archived listings that had enquiries, for follow-up.
- **Decisions:** unverified accounts cannot submit listings once email verification exists (milestone 11; until then submission is allowed). Exchange deals carry no commission at launch (revisit later).
- Fixed §4.1: `properties.contact_number_id` (dropped in milestone 5) is removed from the field list; a listing's own proxy number is a `contact_numbers` row with `scope = 'property'` (§8).

## Design refresh (2026-11-27, before milestone 6)

- **Brand files** in `public/brand/` (logo, mark, favicon SVGs in light and dark versions, plus a preview image). The header shows `aqar-logo.svg` in light mode and `aqar-logo-dark.svg` in dark mode, and only the mark below 400 px wide; alt text "عقار – AQAR" (i18n key `header.logoAlt`).
- **Fonts:** IBM Plex Sans Arabic (Arabic) and IBM Plex Sans (Latin), weights 400/500/600/700, self-hosted via `@fontsource` (OFL). Cairo and DM Sans are removed.
- **Palette** (SPEC §14): new light and dark tokens; the token names are kept and new ones added (`border`, `primary-hover`, `on-primary`, `secondary`, `secondary-hover`, `on-secondary`, `accent`, `warning`, `sale`, `rent`, `exchange`, `pin-outline`). **Light is now the default theme** (dark stays available via the toggle); the `users.theme` column default follows (migration `20261128000200`).
- **WCAG AA:** dark `primary` (#A04A5A) and `error` (#B3261E) are too dark for text on the dark backgrounds (≈2.7:1 and 2.4:1), so text in those colours uses new `primary-text` / `error-text` tokens (light: the same colours; dark: #E0949F and #F2827A, ≥ 5.9:1). Form-control borders use `muted` (≥ 3:1, WCAG 1.4.11) instead of the decorative `border`. Primary buttons darken to `primary-hover` on hover. `app/theme.contrast.test.ts` checks every token pair the UI uses in both themes.
- **Map pins:** sale #7A3542, rent #3E586E, exchange #6C6251 with white labels (≥ 6:1), a light outline that keeps them readable on the dark basemap and between overlapping pins, and an accent ring for featured listings (the hovered pin gets a ring in the text colour). Outlines, drawn areas and the approximate-location circle use the AA-visible brand tint.
- **Icons:** `npm run icons` (`scripts/generate-icons.ts`, sharp, a new dev dependency) generates `favicon.ico` (16/32/48, PNG inside ICO), `apple-touch-icon.png` (180, opaque), `icon-192.png`, `icon-512.png` and `site.webmanifest` (brand colours) from `aqar-favicon.svg`; the outputs are committed. The root route links them and sets `<meta name="theme-color">` per theme. This closes the missing-favicon gap.
- Docs: SPEC §14 (palette table, contrast rules, fonts, logo, icons) and the §5.2 pin colours; CLAUDE.md (light default, text/border tokens, fonts).
- Tests: 393 unit (+ contrast guard for both themes, ICO writer, committed icons/manifest) and 129 database/HTTP. Browser check in Edge (headless) against the dev server: map, listing detail (exact and approximate), login (with errors), register and 404 in ar/en × light/dark × desktop/mobile (48 combinations), each run through axe-core (`color-contrast`, `image-alt`, `link-name`, `button-name`, `label`, `document-title`, `html-has-lang`) with no violations; fonts, logo switching and map pins/circle checked on screenshots.

### Known gaps
- axe cannot measure text drawn inside the map canvas (pins, area labels); pin contrast is checked on the token values and screenshots.
- The 404 page (root error boundary) has no header or logo (unchanged).

## Milestone 6 — Submit wizard (2026-11-28)

- **Pages:**
  - `/:lang/listings/new`: step 1 creates the draft; it also lists the lister's drafts to continue or delete, and today's remaining submissions. Works without JavaScript.
  - `/:lang/listings/:id/edit?step=type|location|details|photos|review`: the wizard. Owner-only (others get 404), `Cache-Control: private, no-store`, `noindex`.
  - `/:lang/terms/commission`: placeholder terms in Arabic and English, rate from `countries.commission_rate`, marked "draft — pending legal review".
  - Entry points: "Add listing" in the header (a "+" icon on narrow screens) and "Add" in the mobile bottom navigation. Visitors log in first; admins are told they can't list.
- **Owner API** `/api/v1/my/listings` (Zod everywhere, always `private, no-store`): create, get, save one step (`PATCH`), delete a draft; upload, reorder and delete photos; submit.
- **Location step:**
  - Governorate/city jump, then click to place and drag to move the pin. A click from far out zooms in.
  - The server looks up the area path on save; a pin more than 5 km outside every area is refused (`out_of_area`), and the fallback flags it for review.
  - **Every listing is shown publicly as an approximate area (business decision).** There is no exact/approximate choice. The public point is computed once per pin move and stored. The lister sees their exact pin and the ~300 m public-preview circle.
  - Owners and admins may see and drag the true pin in the editing flow only (CLAUDE.md rule 2 exception).
  - The country's typed address fields and identifiers come from its settings, each labelled with its visibility. `exact_only` fields are now never public: they are shared at the viewing, in a later milestone. Invalid fields are reported and not saved, while the rest of the step is saved.
- **Details step:** price checked against the currency's decimals; features adapt to the category (land hides rooms and floors); amenities; Arabic and English title and description.
- **Photos:**
  - Resized in the browser first (≤ 2000 px; the canvas re-encode drops EXIF), then uploaded with `multer` (in memory, ≤ 10 MB, one file per request).
  - The server checks the format from the content with sharp: JPEG, PNG and WebP only, so SVG, GIF, TIFF and renamed files are refused. A 50 MP pixel limit guards against decompression bombs.
  - Re-encoded to WebP ≤ 2000 px plus a 400 px thumbnail, with all metadata (including GPS) removed. At most 2 images are processed at a time.
  - ≤ 20 per listing; reorder by drag-and-drop or the earlier/later buttons; the first is the cover.
  - Stored through the new `storageService` (`LocalDiskStorage`, `UPLOAD_DIR/listings/{id}/{random}.webp`; keys are generated, checked and never overwritten). Deleting a photo or a draft deletes its files.
  - **At least one photo is required, except for land** (optional, with a warning).
- **Drafts and autosave:** a step saves 1.2 s after the last change (choices and the pin at once). Saves run one at a time, failed saves are retried, and pending changes are saved before changing step or submitting. At most 10 drafts per user.
- **Review and submit:**
  - Missing items link back to their step. A summary, offers visibility, and the phone shown **masked** (`+962 •••••••67`) with "use a different number" — a new number goes only into the submit request and is never sent back.
  - The required **commission-terms** checkbox, version `2026-11-draft`.
  - Submit runs in one transaction: it locks the lister, re-validates everything, stores the phone encrypted (or copies the profile phone's ciphertext), and records `commission_payer_type` (from the submitter's role), the terms version and the acceptance time, the slug (category-type-area, no personal data) and the first price-history row. The status becomes `pending`.
- **Limits (business decision):** **no limit on active listings** (the 5-listing owner limit is removed). Instead, `SUBMISSIONS_PER_DAY` (default 10) submissions per user per rolling 24 h, counted in the database so restarts don't reset it; 429 with `Retry-After`. Photo uploads: 30/min per user.
- **Migration** `20261128000300`:
  - Existing exact listings get an approximate public point (computed once), and a CHECK keeps `location_precision = 'approximate'`.
  - Commission fields on `properties`; `countries.commission_rate` (default 0.01); an index on `(owner_id, status)`.
- **Docs:**
  - SPEC: §0, §2.3, §3, §4.1, §4.3, §4.4 (photo rule), §7, §10, §12, §13, §16, §17; milestone 11 now says the server must refuse to start in production while the terms version is a draft.
  - CLAUDE.md rule 2 (editing-flow exception; only `public` address fields are ever public); `.env.example` (`SUBMISSIONS_PER_DAY`).
- Dependencies: `sharp` moved to runtime dependencies; `multer` (MIT) added. Neither has an install script.
- **Tests:** 413 unit and 152 database/HTTP.
  - Unit tests:
    - The step schemas and the completeness rules, including photos except land.
    - Decimals and masked phones.
    - Image processing: EXIF/GPS removed after orientation; GIF/TIFF/SVG/non-images refused; size and pixel limits.
    - Storage keys: no path traversal, no overwrite.
  - Database/HTTP tests:
    - Owner-only access and 404s; the draft limit; no active-listing limit.
    - The submission rate and its window.
    - Pin and area, with the public point stored once per pin move; out-of-area pins.
    - Address and identifier validation; price decimals.
    - Photos: WebP without EXIF, reorder, delete, 20 max, the per-user upload limit; files removed with the draft.
    - Submit errors (incomplete, terms, outdated terms, phone) and the full submit, with no phone echoed.
    - The pages: login redirect; private headers; masked phone with no full number in the HTML; the no-JavaScript form; the terms page.
  - Existing privacy tests now assert that every listing is approximate and that no `exact_only` field is public.
- **Browser check** in Edge (headless), on a separate throwaway database:
  - The full flow (log in → type → pin → address → details → 2 photos → reorder → review → refused without terms → submit) in English light desktop and Arabic dark mobile.
  - axe-core (contrast, labels, names, ARIA) on every step and on the terms page: no violations.
  - Found and fixed: duplicate ids in the details step, and the terms version reading backwards in Arabic (now isolated as LTR).

### Known gaps
- Editing rejected or published listings (resubmission; back to pending on price, pin or photo changes) comes with milestone 8, as agreed.
- The terms text is a placeholder pending legal review. The startup check that refuses a draft version in production is milestone 11.
- An animated WebP or APNG upload keeps only its first frame (sharp decodes one frame).
- The narrow-mobile header is crowded (logo, add, language, theme, name, log out); a profile menu comes with milestone 8.
- Pre-existing: the `/en/login?next=…` hydration warning (unchanged).

## Spec update — business model v2 (2026-11-28, docs only)

- **Roles** (§3): `super_admin` (replaces `admin`), `supervisor` (AQAR employees, created only by the super_admin, each with a geographic scope of one or more areas, possibly across countries; they see only data in scope), `agent` (brokers and companies), `owner`, `financier` [P2]; visitors. Agent registrations need approval by the area's supervisor (`submitted → under_review → approved | rejected | info_requested`); owners self-register; suspend/reactivate by the super_admin; status history.
- **Listings** (§4): assigned on submission to the supervisor whose scope contains the area (deepest match; else the super_admin's queue; reassignable). New status **`returned`** (returned for changes). Price/pin/photo edits → re-review. "Sold through AQAR" now opens a deal for the supervisor. No location choice: every listing is public as an approximate area; the exact location is shared by the supervisor at a confirmed viewing. `offers_visibility` removed.
- **Contact** (§8): the public number is the assigned supervisor's work mobile (`contact_numbers` as fallback). All communication goes through the supervisor; listers never receive buyers' details. Supervisors see the lister's phone for listings in scope (audited).
- **Back office** (§9, was "Admin panel"): one back office for the super_admin and supervisors, scope-filtered.
- **New sections:** Offers (§21; per-country minimum, default 80 %; supervisor review and relay; the public sees only the count and the highest approved amount), Enquiries & viewings (§22), Deals (§23; asking, accepted and final prices kept separately; only verified final prices feed analytics), Currency display (§24; "≈", no margin), Financing (§25; calculator in phase 1; licensed banks/brokers [P2], no fee to AQAR, a clearly labelled "AQAR customer benefit"), Workflows, status history & reminders (§26; fixed workflows, `status_history`, 48 h overdue reminders), Later phases (§27).
- **Revenue** (§19): commission per country, overridable per agreement; due when a deal completes; supervisor share from confirmed collections only; payments recorded with proof by the supervisor and confirmed by the super_admin; super_admin approval for waivers, downward price corrections, refunds and deal cancellations; cancellation refund = collected commission − 10 % administrative fee (configurable).
- **Build order** (§18): 7 back office & supervisor model, 8 profile, 9 enquiries & viewings, 10 offers, 11 deals/commission/collections, 12 currency display & financing calculator, 13 SEO, 14 hardening, 15 launch readiness, 16 deployment; then [P2]/[P3]. References to the old milestone numbers in the SPEC are updated.
- **CLAUDE.md:** rule 1 (lister phone to the super_admin/supervisor in scope; buyers' details), rule 2 (who sees the exact pin; sharing at a confirmed viewing), rule 4 (`returned`; status history), rule 5 (display conversion), new rule 10 (roles and scope; super_admin approvals).

## Design v2 + brand update (2026-11-28)

- **Brand:** platform "AQAR" / "عقار" (titles, manifest); operating company "شركة الذكاء العقاري – Aqar Intelligence" in the new footer and on the terms page (i18n `brand.company`). New logo/mark/favicon files; old preview image removed; icons regenerated (manifest name "AQAR", theme colour #154E75; `<meta name="theme-color">` follows the header).
- **Header:** navy `header` token (#154E75 / dark #0F2A3D), white controls, translucent country chip, amber "أضف إعلانك / Add listing"; `aqar-logo-dark.svg` in both languages, mark below 400 px; alt "AQAR – شركة الذكاء العقاري". Filter bar on `card` with a bottom border.
- **Palette** replaced (names kept; new `accent-hover`, `header`, `on-header`, `map-water`, `map-green`). AA tints where needed: dark `primary-text` #E8A0AE, dark `on-secondary` #121519. Contrast test updated (white on header, ink on amber/exchange).
- **Map:** callout pins with tail, white 2px outline, soft shadow, larger when hovered, amber ring for featured; exchange pins amber with dark ink. Clusters in primary with white count, ring and halo, darker on hover. Area hover and drawn area: primary 2px, 8 % fill. Basemap water/green tinted (light and dark). Layer colours are re-applied after a theme switch (they used to keep the previous theme's colours).
- **Cards:** image on top (4:3; type-colour gradient with a category icon when there is no photo), large primary price, solid type badge, facts with `lucide-react` icons (ISC), lift on hover; two-column results grid; 4-column similar listings.
- **Seed:** colourful per-category SVG placeholders (`server/db/seedPlaceholders.ts`).
- **Mobile filter row:** under the header on the map page, the listing-type chips (All / For sale / For rent / Exchange, scrolling sideways) and the filters button with a count badge (moved out of the map overlay).
- **Motion:** 150–200 ms transitions; global `prefers-reduced-motion` rule.
- Docs: SPEC §14 and §5.2, CLAUDE.md conventions.
- Tests: 420 unit (incl. contrast guard, basemap tint, pin stretch zones, placeholders) and 152 database/HTTP. Browser check (throwaway database): map, listing, login, register, 404 × ar/en × light/dark × desktop/mobile — axe-core: no violations; pins, cluster hover, card ↔ pin, theme switch and water tint checked on screenshots.

### Known gaps
- Pins are drawn without a visible size animation (the hovered pin is redrawn larger).

## Milestone 4b — Text search (2026-11-28)

- **Search bar** on the map page (desktop filter bar; mobile row above the type chips): one bilingual free-text box (`q`, ≤ 100 characters), an ARIA combobox with **location autocomplete** (`GET /api/v1/areas/suggest`, up to 8 areas of every level with their path, e.g. "عبدون، عمان"; choosing one flies the map there instead of filtering by text), and **"near me"** (browser location only when pressed, rounded to 3 decimals; radius 1/2/5/10 km, default 2; the radius circle is drawn on the map).
- **Scope** (decision): `q` searches the whole country and the map fits to the results (`bbox` of all matches on the points response); "Search this area" limits it to the view (`in=view`), "Search all of Jordan" goes back; a drawn polygon or near me limits `q`; near me and a polygon are mutually exclusive. New sort "Best match" (`relevance`, the default with `q`). Result counts read "N properties found" for country-wide and near-me searches.
- **PostgreSQL only:** `pg_trgm`; `aqar_normalize_ar()` (diacritics, tatweel, alef forms, ة/ى, Arabic-Indic/Persian digits, lower case; TS twin `app/shared/normalizeText.ts`); trigger-kept `properties.search_tsv` (`arabic`/`english`/`simple`, titles A, area path B, descriptions C/D; GIN) and `search_norm` (normalized titles + area path; GIN trigram), refreshed when an area on the path is renamed or moved; `admin_areas.search_norm` (generated; GIN trigram). Every query word must match by full-text or by trigram word similarity (0.6, the pg_trgm default — tuned in tests: typos like "عبدوم"/"abdon" match, "عمان" matches exactly the Amman listings); stop words are skipped; only published listings.
- **Rate limits:** `/areas/suggest` has its own 120/min per IP (not counted in the general 100/min).
- **Privacy:** request logs redact `near`, `lat` and `lng` (`server/middleware/requestLog.ts`); the location is never stored.
- **Contact details in listing text** (new business rule, SPEC §8.1, CLAUDE.md rule 1): shared detector `app/shared/contactDetails.ts` (phones in any digit form and separator, +962/00962/07, emails, links incl. bare domains and `wa.me`/`t.me`, `@handles`, WhatsApp/Telegram/Instagram/Facebook mentions in Arabic and Latin). This milestone: **masked as `•••` in all public output** (result cards, listing title/description incl. meta tags) and **never indexed** (`aqar_strip_contacts()`, built from a snapshot of the detector's patterns; a database test checks SQL and TS agree). The moderation-queue flag and its audit entry come with milestone 7; OCR of photos is [P2].
- Test configs exclude `.claude/**` (Claude Code worktrees with their own `node_modules` were being collected and failing).
- Seed: one listing has a phone number and "واتساب" in its description, to show the masking.
- Docs: SPEC §0 (production needs `postgresql-contrib`), §5.6 (decisions), new §8.1, §9, §12, §13, §18 (milestones 7 and 16); CLAUDE.md.
- Tests: 477 unit (detector fixtures and clean texts, normalization, search state, log redaction) and 175 database/HTTP (SQL normalization/stripping parity, index triggers, text search variants/typos/area path/stop words, masking, near-me radius, suggest ranking and rate limit). Server-rendered check on a throwaway database: country-wide, in-view and near-me pages in `/ar` and `/en`, masking on the listing page, redacted log lines.

### Known gaps
- No interactive browser check of the search box, suggestions and near me this time (the browser extension was not connected); typecheck, lint and server-rendered pages are clean.
- Detection is pattern-based: numbers spelled out in words and deliberately obfuscated addresses ("name at gmail dot com") are not caught; very long digit runs (e.g. a written price range "150000-200000") are masked as phones.
- Renaming an area bumps `updated_at` on the listings under it (their search columns are refreshed).

## Milestone 7a — Supervisor model (2026-11-28)

First part of milestone 7 (split agreed: 7a supervisor model, 7b moderation, 7c agent registrations, 7d settings/users/reminders, 7e boundary viewer and counts).

- **Roles:** `super_admin` replaces `admin` (existing rows migrated), plus `supervisor` and the reserved `financier` [P2]. Staff and financiers: 1 day idle / 7 days absolute sessions.
- **Supervisors** (super_admin only, always new accounts): `supervisor_profiles` (public AQAR work mobile in E.164, WhatsApp, titles, active flag) and `supervisor_scopes` (admin areas, descendants included). Back-office screens to list, create and edit them: profile, area-tree scope picker, deactivate/reactivate with a required reason, password reset.
- **One-time passwords:** generated by the server (4×5 unambiguous characters), shown once in the create/reset response, never stored in plain text, logged or audited (`password_issued` only). `users.must_change_password`: until changed, pages redirect to the new minimal `/:lang/account/password`, other page actions and APIs return 403 `password_change_required`. Changing the password clears the flag and ends the user's other sessions (`POST /api/v1/auth/password`).
- **Session revocation:** database triggers revoke all refresh-token families when a user's role or status changes, or a supervisor profile is (de)activated; a password reset revokes them too.
- **Scope:** `scopeService` is the one place for scope rules — `whereListingInScope`, `isAreaInScope`, `getStaffAccess`, and the self-review guard `isOwnListing` (staff never act on their own listing). Supervisors preview unpublished listings in their scope; listings without an area are the super_admin's only.
- **Assignment** (SPEC §4.2): on submit, the deepest matching scope wins; ties → fewer open listings (`pending`, `published`, `reserved`; `returned` joins in 7b), then lowest id; inactive/suspended supervisors and the listing's owner are skipped; no match → the super_admin's queue. Reassignment by the super_admin with a required reason (`POST /api/v1/backoffice/listings/:id/assignment`; the UI comes with 7b), only to a supervisor whose scope contains the listing. Deactivating a supervisor moves their open listings to the next match; a scope change moves listings that left the scope and picks up queued listings inside it.
- **Public contact** (SPEC §8): the assigned supervisor's work mobile (active profile and account), then the existing AQAR `contact_numbers` chain. A test walks every step and checks no lister, owner or agent phone is ever returned.
- **Status history and audit log** (SPEC §26, §9): append-only tables (triggers reject UPDATE, DELETE and TRUNCATE; no schema bypass). Submissions write `draft → pending`; assignments, reassignments, supervisor changes and password events are audited with an IP hash, personal values stored as `"[changed]"`. Dev seed and tests clean them through `truncateForDev` (`session_replication_role`, superuser only, refuses production); the production DB role must not be a superuser (SPEC §13, §18 milestone 16).
- **Seed:** `admin@aqar.test` is the super_admin; `sup.amman@aqar.test` (Amman city) and `sup.regions@aqar.test` (the other 11 governorates) with work mobiles; seeded listings assigned by the real rule (the rest of Amman governorate → super_admin queue).
- Header "Back office" link for staff; i18n for all new screens (ar/en, Arabic plural forms); Gulf country names added.
- Docs: SPEC §13 (one-time passwords, revocation, append-only), §18 (7a done; deployment role), CLAUDE.md layout notes.
- Tests: 486 unit (gates, audit sanitising, one-time passwords, back-office schemas) and 205 database/HTTP (append-only, role/profile triggers, revocation, scope isolation, assignment rules, reassignment/deactivation with reasons, contact chain, supervisor API incl. one-time-password flow, pages incl. the must-change gate, migration rollback guard). Browser check (headless Edge, throwaway database): back-office overview, supervisors list, supervisor page and create form in `/ar` and `/en`, light and dark, desktop and mobile — no overflow, no app console errors.

### Known gaps
- Reassign button, moderation queue, "show phone", audit-log browser: 7b. Agent registrations: 7c. Users screen (suspend/reactivate), settings, overdue reminders: 7d. Boundary viewer and counts: 7e.
- No accessibility (axe) run this time; the browser check was visual only.
- The work-mobile country is not stored; editing a profile assumes Jordan unless another country is chosen (international `+` input works for any country).

## Fix — choosing an area filters results (2026-11-28)

- **Bug:** choosing الزرقاء in the governorate dropdown only flew the map to Zarqa's bounds; with no `area=` in the URL the list and pins used the viewport rectangle, which covers east Amman (36 results incl. إسكان ماركا).
- **Now** (SPEC §5.2 "Jump to location = area filter"):
  - The jump dropdowns, the filters' "only in" select and an area suggestion in the search bar all set `area=<id>` **and** fit the map to the area.
  - While `area=` is set, the list, the count and the pins only include that area and its descendants (area ∩ viewport while "search as I move" is on).
- **Chip:** a removable area chip ("الزرقاء ×") sits next to the search bar, on its own row on mobile. Removing it clears `area=`. The dropdowns and the filter select reflect the same value.
- **Outline:** the selected area keeps its outline highlighted (primary 2 px, 8 % fill), at any zoom. Clicking an outline on the map stays zoom-only.
- **Shared links:** a link with `area=` and no map position opens fitted to the area. The server-rendered first paint uses the area's bounds (`viewForBBox`).
- **New:** `GET /api/v1/areas/:id?country=` returns an area with its ancestors (`getAreaWithPath`), for the chip, the outline and the dropdowns when `area=` comes from a link or Back/Forward.
- **Also fixed:**
  - The jump tree returned areas in database order, so the "governorate" dropdown could list the four cities. It now lists the top level first.
  - `useMapUrlState` built updates on the last rendered URL, so a map move right after a filter change could drop that filter (seen when choosing an area fits the map). Updates now build on the latest requested URL.
- **Tests:**
  - 491 unit: `area=` URL ↔ state round trip and `viewForBBox`.
  - 209 database/HTTP: a listing inside Zarqa's bounding box but outside Zarqa is excluded from pins, list and count; `/areas/:id`; jump-tree order; the server-rendered chip in `/ar` and `/en`.
  - Browser check (headless Edge, throwaway database): choose الزرقاء → `area=` set, map fitted, only Zarqa listings, outline drawn, chip removal restores viewport results. Shared-link pages in `/ar` and `/en`, light and dark, desktop and mobile: no overflow, no app console errors.

## Legal & tax update (2026-11-28)

- **Terms 2026-12-v1:**
  - The final preliminary listing & commission terms are committed at `docs/legal/commission-terms.md` (moved from `docs/Legal/`).
  - `/:lang/terms/commission` renders that file itself: a small tested Markdown-subset reader (`app/shared/legal/markdown.ts`) produces React elements only, with no HTML pass-through.
  - Arabic is authoritative and the English is a translation; each page shows its own language first and the other below, with an "Arabic prevails" note. Latin tokens such as the version are isolated in the Arabic text.
  - `COMMISSION_TERMS_VERSION = "2026-12-v1"` (no longer a draft). A test checks that the file carries that version.
  - The placeholder `2026-11-draft` paragraphs are removed. Earlier listings keep the version they accepted.
- **Production launch guard** (`server/launchChecks.ts`, called in `server/index.ts`): the server refuses to start in production while the terms are a draft or any company legal setting is missing. Problems name the env variable, never a value.
- **Company legal settings** (env, `.env.example`):
  - **Variables:** `COMPANY_LEGAL_NAME_AR/EN`, `COMPANY_CR_NUMBER`, `COMPANY_TAX_NUMBER`, `COMPANY_SALES_TAX_REGISTERED` (true/false) and `COMPANY_DLS_LICENSE_NUMBER`.
  - **Display:** shown in the footer through `CompanyLegalDetails`, the component invoices/statements will use (milestone 11). Missing values are left out in development.
- **Commission rate:**
  - `countries.commission_rate_max` (Jordan 5 %); the country rate must be > 0 and ≤ the cap (CHECK).
  - `properties.commission_rate` is stored at submission with the accepted terms version (CHECK: set exactly when the terms are). Earlier submitted listings were backfilled with the country default they were shown.
  - The rate is validated server-side (`commissionService`) and shown in the review step before submitting. Agreements (super_admin, audited) come with milestone 11.
- **SPEC:**
  - **§19:** the terms content (12-month protection incl. relatives to the second degree, 7-day notification, 14-day payment, no late-payment interest, suspension for non-payment) and rate agreements (> 0, ≤ country cap, default 1 %, stored on the listing, changed only by a recorded agreement).
  - **§19 tax and invoicing:** net commission + general sales tax (Jordan 16 %, when registered), with base/tax rate/tax amount/total stored per commission. Invoices go through JoFotara: phase 1 issued manually on the portal, with the invoice number and QR recorded on the commission; phase 2 API (UBL 2.1). Credit notes for refunds; 4-year retention.
  - **§19, payer and supervisor:** the payer's national ID / tax number is stored encrypted and visible to the super_admin only; the supervisor share is a payroll bonus.
  - **§20:** the launch guard. **§4.1, §7:** the stored rate. **§16:** env.
- **Tests:**
  - 495 unit: Markdown subset, terms file ↔ version, ten sections/clauses and key terms, launch guard, env parsing, rate rules.
  - 207 database/HTTP: rate CHECKs, rate stored on submit, the rendered terms page in `/ar` and `/en` (no `**`, indexed, no draft banner).
- **Browser check** (headless Edge, throwaway database): terms page in `/ar` and `/en`, light and dark, desktop and mobile; footer with sample company settings; review step showing the rate. No overflow, no app console errors.

### Known gaps
- Sales tax, JoFotara references, credit notes, payer tax IDs and agreements are specified, not built: they need the commission records of milestone 11.
- Company legal settings are env values by decision: they are not editable in the back office, and changing them needs a restart.

## Dev seed — real areas, other governorates, realistic photos (2026-11-28)

- **Fixture** `server/db/seeds/data/jo-listings.json` (built by `npm run seed:fixture -- <csv>`; the CSV stays outside the repo):
  - **106 listings from the CSV** in real areas, mostly west Amman. Only a kind, our admin-area path and image keywords are kept: no source ids, URLs or ad text, and our own ids (`a001`…).
  - **Area matching:** `aqar_normalize_ar` plus a Latin fold (brackets, "nr", al-/el-, umm→um) and an alias table for transliteration variants. Landmarks for places without their own polygon: 1st/4th/7th Circle (incl. Al-Sabe'/Al-Saabe'), Sports City (City Sports/Al-Madina al-Riyadiya), Deir Ghbar, Marj Al-Hamam.
  - **Approximate mappings** (no polygon in our data): Dahiet Al-Amir Rashed → Khalda, Dahiet Al-Nakheel → Al-Jubeiha, Istiqlal suburb → Al-Ameir Hmza.
  - **Skipped (3):** "(not stated)", "University St / Nifeen junction" (a junction, not an area) and "Al-'Adsiyah (as written)" (unknown place).
  - **84 synthetic listings** (`s001`…) in the other 11 governorates, roughly by population and around real towns, with a type mix per place.
- **Seed:**
  - **Scenario listings:** the 45 are kept, because the tests and demo cases use them (identifiers, pending/sold, location review, masking, the property contact number).
  - **Fixture listings:** published, priced by area tier, and going through the normal pipeline (area from the pin, stored approximate point, encrypted phone, terms version and rate, supervisor assignment). Amman goes to `sup.amman`; the 11 other governorates go to `sup.regions`.
  - **Text:** generated Arabic/English titles and descriptions.
  - **Seeding:** refuses production as before. `seed(knex, options)` takes `TEST_SEED` (scenario listings only, placeholders) in the database tests.
- **Photos** (dev only, `server/db/seeds/support/photos.ts`):
  - **Sources:** Pixabay API (`PIXABAY_API_KEY`, optional in `.env.example`), then Openverse (CC0/public domain), then the local placeholders. Downloaded at seed time, never committed or hotlinked; the CSV's loremflickr URLs are not used.
  - **Selection:** 3–6 photos per listing, by type and room. People and off-topic or un-Jordanian scenes are filtered by tags; there is a deterministic pick per listing and no reuse within 5 km while other photos remain.
  - **Processing and cache:** every photo goes through `processImage` (WebP, resized, EXIF stripped) into the storage. The gitignored `.seed-cache/` holds searches (filtered on load), downloads and a credits file. Downloads run 4 at a time; searches are throttled (Pixabay 0.7 s, Openverse 3.5 s; 429 → `Retry-After`).
- **Seed time** (dev database, 235 listings): 5 min 24 s for the first seed with 702 downloads, then about 10–30 s from the cache. Offline/placeholder seed in the tests: well under 2 minutes.
- **Tests:**
  - **Unit:** fixture hygiene (no URLs or source ids, keys, counts and spread), deterministic generation, price tiers, text without contact details, photo filters, picks, offline fallback, Pixabay → Openverse fallback through the pipeline (WebP, no EXIF), cache reuse without network, credits.
  - **Database:** the seed with the fixture — every listing in its area with a 150–300 m public point, assignment per governorate, terms/rate/phone/photos, and the price order by tier.
- **Fixes after review:**
  - **Realistic points.** A governorate or large city/district is no longer sampled anywhere in its polygon; the 45 scenario listings now get realistic points too.
    - **Built types** (apartments, studios, villas, houses, offices, shops) sit within ~2.5 km of the main town or the listing's town.
    - **Land, farms and chalets** sit 1–5 km out.
    - **Neighbourhood cells** are sampled as before.

    The Aqaba apartment and villa that were in the desert near Muneishir are now in town. Every governorate was checked on the map, and a test checks the distance to a town for all listings outside cells.
  - **Photos for every listing.** All 235 listings have 3–6 photos, including pending ones (previously about a quarter of the scenario listings had none by design).
    - **Fallback:** broader searches (Pixabay, then Openverse CC0/PD), and placeholders only when offline.
    - **Reporting:** the seed log reports listings with placeholders (0 in the dev seed) and those that needed broader searches (0).

## Fix — map pins and results list always agree (2026-11-28)

- **Reported:** on `/ar/jo/map?lat=29.53835&lng=35.0112&z=13` (Aqaba, no area, "search while moving the map" on) the map showed 4 pins and the list said "لا توجد عقارات في هذه المنطقة".
- **Reproduced** (headless Edge, throwaway database). The direct URL, zooming/panning from the Jordan view, and choosing العقبة then clearing the chip all agreed. The mismatch came from two causes:
  1. **Stale cached pins:** pins are cached for the view padded by 25 % and reused while the view stays inside it; the list is re-queried on every move. When the data changed in between (a reseed), a small pan gave **4 pins / 0 results**, and it stayed that way.
  2. **Pins dropped while tiles load:** `MapView` pushed new pins to the map only when `isStyleLoaded()`, which is false while tiles load after a zoom/fly. The new pins were skipped, so the old ones stayed while the list showed the new search (flying to Aqaba: **0 pins / 4 results**).
- **Fix:**
  - **Reconciliation:** pins and list are reconciled for the same search (filters, text, area/bounds). When the list's total and the cached pins in view disagree, the pins are refetched; fresh pins that disagree with an older list refetch the list — at most once per search, so it cannot loop (`pinsDisagree`, `useMapSearch`).
  - **Pin updates:** `MapView` updates the pins whenever its source exists.
  - **Errors:** a failed list request now shows "تعذّر تحميل النتائج." with a "حاول مجددًا" retry button (list and mobile sheet), not "no results" or stale cards.
- **Tests:**
  - **Unit:** `pinsDisagree`.
  - **API:** the points count equals the cards total for 13 search states (bounds, filters, area, text, in-view text, near me, drawn polygon).
  - **Browser check** (headless Edge, not in CI): the list updates after pan/zoom; pins and list agree during and after a reseed and after a fly-to; a failed list request shows the error and retry, and retry recovers.

## Responsive polish — map page on phones and tablets (2026-11-29)

- **Jump/draw tools:**
  - **Where it collapses:** below md, and in the narrow split view (lg–xl), the jump dropdowns and draw / "search as I move" controls collapse into one map-tools button with a small menu (Escape or an outside click closes it).
  - **What stays visible:** prompts — the draw hint, Cancel / Clear area and "Search this area".
  - **Elsewhere:** tablets (md–lg) and ≥ xl keep the full panel.
- **Breadcrumb:**
  - **Duplicates:** consecutive duplicate names collapse ("الأردن › عمان › عمان › خلدا" → "الأردن › عمان › خلدا"), on the map and on the listing page.
  - **Phones:** below md the map breadcrumb shows only the last two parts, with a back button to the part before them.
- **Map padding:** the map is padded below the overlays (where the tools are compact) and above the results sheet (below lg), so fits and the centre keep pins clear of them. MapLibre adds this padding to `fitBounds`.
- **Header:**
  - On the map page, "+ أضف إعلانك" and "تسجيل الدخول" are hidden wherever the bottom nav (Add, Account) shows (below lg).
  - The header is 3.5 rem below md (4 rem from md).
- **More map height on phones:** a slimmer type-chips row and filters button, and a compact sheet peek (56 px). At 400×681 the map canvas grew to 478 px (about 424 px visible above the sheet, vs about 380 before).
- **Zoom buttons:** the +/− buttons are hidden on touch-only devices (no hover, coarse pointer) on the map, listing and wizard maps, and kept with a mouse.
- **Form fields:** every form control has a unique id (`useId` where a control renders twice, e.g. the desktop filter bar and the mobile sheet) and a meaningful `name`, with `<label for>` or `aria-label`. The headless audit found 15 such fields on the map page (with the filters sheet open) and 15 in the wizard; it now finds 0 on all audited pages.
- **Tests:** breadcrumb collapse (unit), and server-rendered pages (map ar/en, login, register, new listing, the 5 wizard steps, back office, password page) where every control has an id or name and ids are unique.

## Milestone 7b — Moderation (2026-11-29)

Second part of milestone 7. Supervisor availability (leave, workload cap, overdue job) is split out as 7b-2.

- **Migration** `…_moderation`:
  - **Status `returned`** (returned for changes). Like a draft it is being edited by the lister, so the title/price/pin completeness checks exempt it; resubmitting re-validates it in full.
  - **`rejection_reason` → `status_reason`**, required for `rejected` and `returned`.
  - **`returned_fields` and `returned_snapshot`:** what the lister must change, and fingerprints of those fields when it was returned (hashes only, no values).
  - **`supervisor_changed_by_lister`.**
  - **`notifications`** (in-app).
  - **Queue index.**
  - **Rollback:** returned listings go back to `pending`.
- **Queues** (`/:lang/backoffice/listings`, `GET /api/v1/backoffice/listings`):
  - **Supervisors:** "Assigned to me", and "In my areas" (read-only for listings assigned to others).
  - **Super_admin:** "All pending" with a supervisor filter, "Unassigned" and "Assigned to me".
  - **Each row:** oldest first, with thumbnail, title, price, submitter, area, supervisor, submitted at (submission or resubmission), waiting time, an overdue badge (> 48 h), "resubmitted", the location-review flag and the contact-details flag.
- **Review screen** (`/:lang/backoffice/listings/:id`, `GET …/listings/:id`), staff in scope only (others get a 404) and `private, no-store`:
  - photos, every field, and titles and descriptions with detected contact details highlighted;
  - the exact pin next to the public circle;
  - all address fields labelled by visibility, and identifiers;
  - the submitter, and "show phone" (`GET …/listings/:id/contact`, audited `listing_contact_viewed`);
  - the full history: statuses with reasons, requested fields and reviewer notes, supervisor changes and contact-detail detections.
- **Decisions** (`POST …/approve | reject | return`, and the page actions):
  - **Who decides:** only the assignee or the super_admin; staff never decide on their own listing (`own_listing`, the super_admin included).
  - **One transaction:** the listing is locked and must still be pending (409 otherwise). The update, `status_history`, `audit_log` and the lister's notification are saved together or not at all.
  - **Reasons and notes:** reject and return need a reason (shown to the lister). Return also needs at least one field (11 fixed fields, each linked to its wizard step). An optional note for the next reviewer stays with staff.
  - **Confirmations before approving:** "location checked" for listings flagged for location review (the flag is then cleared), and "publish anyway" for contact details in the text (they stay masked publicly).
  - **Reassign:** the button on the review screen (super_admin). Assigning is not reviewing, so the super_admin may route their own listing to a supervisor ("needs another reviewer"); a supervisor never gets their own listing.
- **Lister side:**
  - **Returned listings** open in the submit wizard, with a banner (reason, requested fields as links to their steps) and the steps flagged. Resubmitting is refused until every requested field changed (`requested_unchanged`, listing what is unchanged). A resubmission does not count against the daily submission limit, and keeps the accepted terms unless the version changed.
  - **Choosing the supervisor:** the review step offers the available supervisors in scope (name and title only), validated with `canBeAssigned`; without a choice, assignment is automatic. On resubmit the listing stays with its supervisor, and the lister may change it once (`supervisor_change_used` after that). Audited: `listing_supervisor_chosen` and `listing_supervisor_changed_by_lister`.
  - **Rejected listings** can't be edited or resubmitted.
  - **Contact details in the text** are audited on submit and resubmit (`contact_details_detected`: field, kind and position, never the text).
  - **Notifications:**
    - **Header bell:** shows the unread count; the root loader passes only the count.
    - **Page:** `/:lang/account/notifications` marks them read with a POST once opened.
    - **API:** `GET /api/v1/my/notifications` and `POST …/read`, each user's own only.
    - **Kinds:** published, rejected (with the reason), returned (with the reason and the fields).
- **Seed:**
  - **New examples:** one returned listing (owner1, with its fingerprints) and one rejected listing (owner2), each with history, audit entries and notifications.
  - **Pending listings:** they now have submission times (one is overdue), and one has a phone number in its description.
  - **Count:** 47 scenario listings in total.
- **Docs:**
  - **SPEC §4.2:** decision rules, A (lister's choice) and B (availability, 7b-2: leave, cap default 30 per supervisor, overdue job).
  - **SPEC §9:** what 7b built; edit any field, bulk approve, identifier warnings and the audit browser go to 7d.
  - **SPEC §18 and §20 notes for milestones 14–16:** first map load, anonymising deleted accounts, two database roles.
  - **CLAUDE.md:** layout notes.
- **Tests:**
  - **Unit:** fingerprints change only for the edited field, contact findings, decision schemas.
  - **Database/HTTP:**
    - queues per role and scope;
    - the review view (true pin, contact spans, no phone, read-only for non-assignees, 404 out of scope);
    - each decision with its history, audit and notification;
    - the rollback when the last step fails;
    - the confirmations;
    - the self-review guard;
    - return, then resubmit with unchanged fields refused, then changed;
    - the lister's choice and the one change;
    - contact numbers following the assignee;
    - "show phone" audited;
    - notifications isolated per user.
  - **Pages (ar/en):** queue, review (true pin and highlighted contact details for staff in scope, 404 outside), returning through the page, the bell, notifications page, wizard banner; every form control has an id or name.

### Known gaps
- Supervisor availability (leave, workload cap, overdue reminders and reassignment) is 7b-2.
- Staff editing of listing fields, bulk approve, identifier warnings and the audit-log browser are 7d.
- Edits to published listings (re-review on price/pin/photo changes) come with milestone 8.

## Milestone 7b-2 — Supervisor availability (2026-11-29)

Section B of SPEC §4.2, split out of 7b.

- **Migration** `…_supervisor_availability`:
  - **Workload cap:** `supervisor_profiles.max_open_listings`, default **30** (the dev seed gives its two supervisors 300, see below).
  - **Review deadline:** `countries.review_deadline_hours`, default **48**.
  - **`supervisor_leaves`:** dates, backup, who recorded it, when its listings moved, cancellation.
  - **Overdue job markers:** `properties.review_started_at` (submission or resubmission), `review_reminded_at` and `overdue_reassigned_at`. Waiting listings are backfilled.
- **Availability rules** (only in `scopeService`):
  - **Who can take a listing:** not on leave today (Jordan time) and under their cap. A listing already assigned to a supervisor is not counted against them, so a resubmit stays put.
  - **Where the rules apply:** automatic assignment, the lister's choice (offered list and server check) and the reassign picker.
  - **Super_admin exception:** the super_admin's own reassignment may exceed a cap, but never assigns to someone on leave.
- **Leave** (super_admin on the supervisor page; supervisors on "My availability"):
  - **Rules:** from today at the earliest, no overlaps, and a backup whose scope covers the supervisor's.
  - **When it starts:** today's leave moves the open listings at once; later leave is started by the job, once. Each listing goes to the backup when they can take it, otherwise to normal assignment. Each move is audited with reason `leave`.
  - **Contact numbers** follow the new assignee.
  - **After it ends,** only new listings come back.
  - **Cancelling** keeps moved listings where they are.
- **Workload cap:** the super_admin sets it per supervisor (audited `supervisor_capacity_changed`).
- **Seed:** the two seeded supervisors get a cap of 300 (they hold the whole seed, about 150 open listings in Amman), so new dev listings still reach them; supervisors created in the back office start at 30.
- **Overdue job** (`runAvailabilityJob`, every 15 minutes in the server process; first run after 30 s):
  - **Concurrency:** one transaction under `pg_try_advisory_xact_lock`, so a second instance skips it.
  - **Steps:**
    1. starts leaves;
    2. at 1× the deadline, one in-app reminder to the assignee and every active super_admin;
    3. at 2×, one reassignment to another available supervisor in scope, or the super_admin's queue, audited with reason `overdue`, and the new assignee is notified.
  - **Idempotent:** each step marks its rows.
- **Back office:**
  - **Supervisors list:** an availability column (available / on leave until … / at capacity / inactive) and open/cap and overdue counts.
  - **Supervisor page:** the same badge and counts, a cap form and the leave panel.
  - **Supervisors** get a "My availability" page.
  - **Overdue badge:** the queue's badge uses the country deadline.
  - **Notifications:** staff get `review_overdue` and `review_reassigned`, linked to the review screen.
- **Tests:**
  - **Database/HTTP:**
    - leave moves listings to the backup and hides the supervisor; contact numbers follow;
    - after the leave, new listings come back and moved ones stay;
    - a backup at the cap means normal assignment;
    - backup, date and overlap checks, self-service only for oneself;
    - a future leave is started by the job once;
    - the cap skips and hides the supervisor and the super_admin may override it;
    - the lister's choice is refused when on leave, at the cap or out of scope;
    - the job reminds once at 1× and reassigns once at 2× (or to the queue);
    - two job runs at once do the work once;
    - availability in the supervisors API.
  - **Pages:** availability on the supervisors list and page, the cap form, "My availability" (ar/en, supervisors only).

### Known gaps
- The review-deadline setting has no edit screen yet (7d settings); it is changed in the database.
- Reminders are in-app only; the daily email comes with milestone 15.

## Fix — server-only code and the client bundle (2026-11-29)

- **Finding:** the dev server logged `(client) dependency optimized: jose / sharp` (also `dotenv/config`, `cookie`) and then "optimized dependencies changed. reloading". No client module imported them, and the production client build was clean (checked: no server modules, markers or `.env` values). The cause is in development only. While rendering a page, React Router's dev CSS crawl walks the route's server import graph through the client resolver, and the client dependency optimizer registers every bare import it meets, even behind `.server` modules.
- **Routes:** 7b/7b-2 route modules imported `server/` directly. They now go through `app/utils/notifications.server.ts` and `app/utils/backofficeServices.server.ts`, which also provides `mapStyles()`, like the other pages.
- **Guards, all from one list** (`scripts/serverOnly.ts`):
  - **ESLint:** app modules other than `*.server.ts(x)` may not import `server/`, server-only packages or `node:` builtins.
  - **Vite dev:** `optimizeDeps.exclude` for those packages, so they are never pre-bundled for the browser (no more spurious reloads).
  - **Build:** `serverOnlyGuard()` fails the client build if a chunk contains a `server/` or `.server` module or a server-only package.
  - **CI:** `npm run check:client` runs after the build and scans `build/client` for server markers and `.env` values.
- `tsconfig`: `allowImportingTsExtensions`, so `vite.config.ts` imports `./scripts/serverOnly.ts` with its extension (for Vite's native config loader).

## Milestone 7c — Agent registration and office licences (2026-11-30)

SPEC §3 (registration, office licence), §9 (agent registrations), §13 (private files), §26 (reminders).

- **Migration** `…_agent_registration`:
  - **`agent_applications`** reworked: `kind` (registration / renewal), office type (company / individual), DLS licence number and expiry, commercial registration number, encrypted contact mobile (+ hash), requested fields and their fingerprints, assignment and review timestamps.
  - **`agent_application_documents`:** one row per private file (licence, commercial registration, other, logo), with size, SHA-256 and soft removal.
  - **`companies`** gains `kind`, `commercial_registration_number`, `license_expires_on`, `license_verified_by` / `_at`, `license_reminded_on` and `office_admin_area_id`; licence number unique, case-insensitive.
  - **`countries.license_grace_days`** (default 15) and `users.agent_signup_at`.
- **Private files** (`privateStorage.ts`, `documentService.ts`):
  - Stored under `PRIVATE_UPLOAD_DIR` (must be outside `UPLOAD_DIR`, checked at startup), encrypted with AES-256-GCM, server-generated keys.
  - Images re-encoded to WebP; PDFs checked by file signature and stored as-is; 10 MB each.
  - Read only through the audited back-office endpoint: `private, no-store`, `nosniff`, a sandboxing CSP; PDFs always `Content-Disposition: attachment`.
- **Applying** (`agentService.ts`, `/api/v1/my/agent-application`, page `/:lang/account/agent-application`):
  - "I'm a real-estate agent / brokerage" on the register form, or an existing owner applying later; one open application per user.
  - Required: office name, DLS licence number and a future expiry date, office area, contact mobile, a licence copy; commercial registration number and copy for a company office.
  - **Routing:** the supervisor whose scope contains the office area (deepest, available, fewer open applications), else the super_admin's queue; the assignee is notified.
  - **More information:** the answer is refused until every requested item changed (fingerprints), and goes back to the same reviewer.
- **Review** (`agentReviewService.ts`, `/api/v1/backoffice/agent-applications`, pages `/:lang/backoffice/agents` and `/agents/:id`):
  - Queues by scope (mine / all / unassigned for the super_admin), 48 h overdue badge; out of scope is a 404; opening a submitted application starts the review.
  - Approve (with "licence checked with DLS"), reject (reason), request more information (items + message), reassign (super_admin, reason), "show phone" (audited), document views (audited).
  - **Approval** creates the verified company or links the one with the same licence, sets `role = agent` (sessions end once) and publishes the logo. Earlier listings of an owner stay owner listings.
  - Every decision writes `status_history`, `audit_log` and a notification in one transaction.
- **Office licence** (`licenseService.ts`):
  - Agents inherit the office's licence status. During the grace period they can still submit; the supervisor sees the flag in the queue and on the review screen and must confirm "renewal checked" to approve (audited).
  - After the grace period submit and resubmit are refused (`SubmitBlockNotice` in the wizard); drafts are kept. A pending agent registration blocks submitting the same way.
  - **Renewal:** any agent of the office submits a later expiry with a copy, through the same queue; approval updates the office and ends the block.
  - **Reminders** in the availability job: every 2 days from 7 days before expiry, once per day per office (`license_reminded_on`), to every agent of the office.
  - Back office "Licences" list of the offices in scope with their status.
- **Seed:** an office whose licence expires in 5 days, applications in each state (submitted in the Amman queue, info requested in Irbid, rejected, and an overdue one in the super_admin's queue).
- **Tests:**
  - **Unit:** licence status and grace dates, PDF signature and document preparation, private storage (encryption, separate directories), crypto helpers.
  - **Database/HTTP:** registration and routing, field and document checks (refused requests leave no files), scope queues and 404s, document and phone views audited, request-info round trip, approval (company, role, sessions, logo, earlier listings), reject and re-apply, reassignment, grace / block / resubmit, renewal, reminders (two instances at once), and no licence/registration numbers, document keys or office phones in public listing output.
  - **Pages:** the application page and the back-office queue and review (ar/en).

### Known gaps
- The grace period has no settings screen yet (7d); suspend / reactivate users is 7d.
- Reminders are in-app only; email comes with milestone 15.
- The licence is checked against DLS by hand; there is no DLS API.
- Whether listing during the grace period is allowed is an open legal question (SPEC §29.6 item 10).

## Fix — dev map page never hydrated (2026-11-30)

- **Bug:** in dev the map page never hydrated: "The requested module '/node_modules/cookie/dist/index.js' does not provide an export named 'parse'". PR #23 put `cookie` in `SERVER_ONLY_PACKAGES`, so `vite.config.ts` excluded it from the dev optimizer. But React Router imports `cookie` in the browser, and it is CommonJS, so it must be pre-bundled. Production was not affected (the client build tree-shakes it out, and the guards passed).
- **Fix** (`scripts/serverOnly.ts`):
  - `BROWSER_DEPENDENCY_PACKAGES` (`cookie`) lists the server-only packages that a client dependency imports. They stay in the ESLint rule, the build guard and `check:client`, but are left out of `optimizeDeps.exclude` (`OPTIMIZE_DEPS_EXCLUDE`).
  - None of the other excluded packages is imported by a client dependency (checked).
  - `OPTIMIZE_DEPS_INCLUDE` (`lucide-react`, `zod`, `zustand`) pre-bundles the packages found only on the first map visit. On a cold cache they caused 504 "Outdated Optimize Dep" and a full reload (SPEC §18 item 14).
- **Found by the new check: a pins ↔ list refetch loop.**
  - **Symptom:** after hydration, the map page sometimes kept refetching `/map/points` and `/listings` until the 60/min points limit returned 429.
  - **Cause 1, the guard:** pins and list reconcile "once per search", but the tag included the list's refetch tick. Each refetch therefore got a new tag, and while the two disagreed they refetched each other forever. The tag is now the search without the ticks (`listSearchKey` in `useMapSearch`).
  - **Cause 2, the disagreement:** the bbox filter used a geography envelope. Its edges are great circles, which bow towards the pole on wide views (country zoom). The list (geodesic) and the pins counted in the view (a flat rectangle, `countInView`) differed near the edges: 201 vs 199 on the dev seed.
  - **Fix:** the server filters a flat lng/lat rectangle (`display_point::geometry && ST_MakeEnvelope(…)`), the rectangle the map shows. It is served by a new expression index (migration `…_display_point_planar_index`).
  - **Test** (`search.db.test.ts`): the list total equals the client's pin count in the view for a listing just inside the old geodesic edge. It fails on the old filter.
- **Regression checks:**
  - **Unit** (`scripts/serverOnly.test.ts`): no client dependency, transitively, depends on a package excluded from pre-bundling. Without the fix it reports `react-router → cookie`.
  - **Dev hydration** (`npm run check:dev-hydration`, also in CI): deletes `node_modules/.vite`, starts the dev server on its own port and opens `/ar/jo/map` and `/en/jo/map` in headless Chromium (Playwright, new dev dependency). It fails on a missing map canvas, console errors, page errors, failed module requests from our server, or more than 8 points or listings requests for one page load (a refetch loop). External tile/font errors (OpenFreeMap rate limits) are warnings only. It refuses to run while a dev server holds the HMR port.

## Property taxonomy (2026-11-30)

Every property type in the Jordanian market, before milestone 7d (SPEC §4.1).

- **Config** (`app/shared/propertyTypes.ts`): one source for the DB value lists, the wizard, filters, search, cards and the seed.
  - **Groups → types:** residential (apartment, villa/palace, house, townhouse, residential building, hotel apartment/suite, room/student housing), leisure/agricultural (chalet, farm), commercial (shop, office, clinic, showroom, warehouse/store, commercial building/complex, mixed-use building, hotel), industrial (factory), land.
  - **Rules per type:** listing types (rooms are rent only), short-term rent (chalets, farms, hotel apartments, furnished apartments), which detail fields it has, `ownPlot` (land area), `unit` (floor number and the DLS apartment/unit part), photos required, SEO slug, and the words that name it in a text search.
- **Migration** `…_property_taxonomy`:
  - `properties.category` → `property_type` (19 types, CHECK).
  - New nullable fields: `land_zoning` (land only), `apartment_style` (studio/duplex/roof, apartments only), `land_area_sqm`, plus `needs_type_review`.
  - `rent_period` gains `daily` and `weekly`.
  - **Existing rows:** house, apartment and villa keep their type. Land gets zoning `other` and commercial becomes `shop`; both are flagged for review. `down` maps back to the five categories.
- **Wizard:**
  - **Type step:** group, then type. The listing and rent options follow the type; without JavaScript every type is shown under its group.
  - **Details step:** only the type's fields, plus zoning (land), apartment style and land area.
  - **Server:** saving a field the type lacks gives `not_applicable`, and changing the type clears those fields. Submit needs the zoning for land, and a daily/weekly apartment rental must be furnished.
- **Map and search:**
  - **Filters:** group chips plus a multi-select of the group's types (`g`, `pt`). Old `cat=` links are read and rewritten.
  - **API:** pins carry `property_type`; cards and the detail page carry `propertyType` (the detail page also has zoning, style and land area).
  - **Display:** per-type icons on cards, and per-period price suffixes (/day, /week, /month, /year).
  - **Text search:** type words ("شقق", "villas", "شقق فندقية") become a type filter. An explicit filter wins; pins and list still agree.
- **Back office:** a queue flag and a "property type" card on the review screen. The assignee or the super_admin corrects or confirms a flagged type and zoning (`POST /api/v1/backoffice/listings/:id/type`, audited `listing_type_corrected`, 409 `type_conflict` when the listing or rent type doesn't suit the new type).
- **Seed:**
  - The fixture covers every type: `EXTRA_LISTINGS` in code adds the types the CSV has no rows for.
  - Penthouses and studios become apartments with style roof/studio, and chalets and farms are their own types.
  - Land gets a zoning by area tier, and types on their own plot get a land area.
  - Chalets, farms and hotel apartments include daily and weekly rents.
  - Placeholder photos have five looks mapped from the types. The scenario listings keep five types (`shop` instead of `commercial`).
- **SPEC:** §4.1 (taxonomy, business sales not accepted), §5.3–5.6, §6 (SEO slugs per type and group), §7, §10, §14, §17, §18, §28.1 (baselines keyed by type, zoning).
- **Tests:**
  - **Unit:** the config (groups, fields, plot, short-term rent), type words, filters with old `cat` links, the form rules.
  - **DB:** the migration mapping and CHECKs, wizard rules and field clearing, submit rules (zoning, furnished daily rent), type correction (scope, 409, audit), type words in text search (list and pins agree), the API field names, and the fixture seed per type.

### Known gaps
- Listings flagged for type review show the flag in the pending queue and on the review screen. A list of flagged published listings comes with 7d's staff edit.
- The listing purpose (sale / annual lease / investment lease / short-term) and its commission come with the commission model (milestone 11).

## Spec — lister types, commission model v2, social publishing (2026-11-30)

Spec and docs only; no code.

- **Terms `2026-12-v2`:** committed as `docs/legal/commission-terms-2026-12-v2.md`.
  - The live file (`docs/legal/commission-terms.md`, rendered on `/terms/commission`) stays `2026-12-v1` until milestone 10b. The page and the recorded consent (`COMMISSION_TERMS_VERSION`) must always match, so 10b swaps them together.
  - Listings that accepted v1 stay on it.
  - Only the separator between the Arabic and English texts was changed (two rules, as the renderer needs); the text is as written.
- **SPEC §3, §19.1 lister types:**
  - direct owner (developers treated as owners);
  - real-estate company (7c);
  - **broker**: unlicensed, registers without licence documents, identity and reputation verified by staff with who/when/what recorded, enabled per country.
  - Owner-consent and true-commission declarations.
- **§19.2 commission on deals:**
  - owners and developers pay 1 % of a sale, 3 % of the first year of an annual lease, 1 % of the first year of an investment lease;
  - companies and brokers pay 25 % of their declared commission, at least 0.5 % of the final price;
  - no commission on renewals or exchanges;
  - the lister always pays, never the client; 16 % sales tax when registered;
  - concealed deals or under-declared commission: due in full on the documents (clause 5.11);
  - all per-country settings, stored when they apply. This replaces the single agreed rate and the planned commission agreements.
- **§19.3 short-term subscription:**
  - JOD 5 / 10 / 20 / 50 by number of listings (per-country table);
  - paid in advance with tax and an invoice; pay the difference to move up a tier;
  - reminder at −7 days, 7-day grace, then listings hidden, not deleted;
  - no refund after the first listing.
- **§19.4 purpose and explicit consent:**
  - the wizard asks the purpose and, for companies and brokers, their commission;
  - a commission box shows what AQAR will charge;
  - the consent checkbox is unticked by default, submit is disabled without it, and the server refuses with `terms_consent_required`;
  - `listing_consents` stores the version, the rule, the expected amount, the time and the user;
  - consent resets when the inputs change, and resubmission or a new terms version needs fresh consent.
- **§19.5 supervisor share:** employees 0.5 % and collaborators 5 % of AQAR's share, only from confirmed collections, none from subscriptions; `supervisor_profiles.supervisor_type`.
- **§30 social publishing and inbox (new milestone 13b):**
  - Facebook Page and Instagram per country; an async queue with retries that never blocks approval; post ids per listing and channel; updates and deletions on later status changes; allow-listed content with UTM links;
  - Meta webhooks turn comments and DMs into enquiries for the supervisor (unmatched ones go to the super_admin), with replies within the 24-hour window and standard public replies;
  - encrypted, staff-only and audited; needs Meta verification and app review.
- **Other sections:**
  - **§0:** the revenue model and social publishing rows.
  - **§4.1, §7:** purpose, declared commission, consent (10b).
  - **§9:** settings.
  - **§11:** My subscription.
  - **§18:** new 10b (lister types and commission at listing, before 11); 11 now has the deal commission, subscription and shares; new 13b.
  - **§29.6:** the lawyer question on unlicensed brokers.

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
