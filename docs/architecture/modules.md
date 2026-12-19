# Aqarest modules — modular monolith plan (milestone M-arch)

**Status: approved (decisions in §8). Moves in progress, one PR at a time (§7). Done: 0a (tooling), 0b-1 (server kernel `server/kernel/` with its entry, composition root `server/app/`), 0b-2 (app kernel `app/kernel/` with its entries `index.ts` / `shared.ts` / `index.server.ts` / `map.ts` (plus `phone.ts`, the phone field, added with the phone-countries fix), `RootData`, the notification-kind registry; kernel-imports-module 0), 1 (intelligence: `server/modules/intelligence/` with its entry and the snapshot tests), 2 (organizations & licences: today's agents files in `server/modules/organizations/` and `app/modules/organizations/`, entries `index.ts` / `shared.ts` / `index.server.ts`, its own back-office router), 3 (geo: `server/modules/geo/` with its entry, the boundary importer and the address-field reader), 4 (moderation & supervisors: `server/modules/moderation/` and `app/modules/moderation/` with their entries; the cross-module writes to `properties` still go through the shared table until the ports and events PR), 5a (listings & the deals skeleton: `server/modules/listings/`, `app/modules/listings/`, `server/modules/deals/`, `app/modules/deals/` with their entries; the files move only), 5b-(a) (the eight listings write functions in `server/modules/listings/services/listingWriteService.ts`, exported from the entry; moderation's 12 writes to `properties` and `price_history` go through them; 5b-(b) (the `StaffDirectory` port `server/kernel/ports.ts`, implemented by moderation in `server/modules/moderation/services/staffDirectory.ts` as a thin adapter, registered once in `createServer` and in the DB test setup and the seeds; the supervisor SQL itself stays in the kernel's `scopeService` for now (see §3.3); `whereListingInScope` and `isOwnListing` moved to `server/modules/listings/services/listingScope.ts`; the `listing.submitted` event is 5b-(c)), 5b-(c) (`server/kernel/events.ts`: `emit(trx, "listing.submitted", payload)`, `registerEventHandler`, `DomainEventRejected(code)`; `submitDraft` emits it where it called `assignOnSubmit`, and moderation's `onListingSubmitted` handles it in the same transaction; registered in `createServer`, the DB test setup `server/db/test/registerWiring.ts` and the seed), 6 (search & map: `server/modules/search/` and `app/modules/search/` with their entries; see §1.5), 7 (identity: `server/modules/identity/` and `app/modules/identity/`; see §1.2), 8 (public content: `app/modules/content/`; see §1.13), enforcement (the per-violation allow-list, CI, the bite check; §5, §5.1).** SPEC §15 summarises it; §18 schedules M-arch first.

**Goal:** one server and one database, split into **modules with strict boundaries**, so that a change in one module can't break another and each module is tested on its own. No microservices, no second database, no message broker: the same Express process, the same PostgreSQL, the same deployment (SPEC §0).

**Numbers in this document** come from the code on `main` at `28fc656` (after #32), measured by a throwaway script. It parses every `import` / `export … from` / `import()` in `app/`, `server/` and `scripts/` (tests excluded) and resolves `~/` and relative paths. For tables, it matches `db("table")` and SQL `FROM / JOIN / INTO / UPDATE table` in services, API routers and `*.server.ts` loaders. The first enforcement PR replaces the script with the dependency-cruiser config in §5, which regenerates this report in CI. PRs #33 (map) and #34 (snapshots) are open; their files are listed where they land.

---

## 1. Module map

Thirteen modules, plus the shared kernel and the composition root.

- **"Today"** lists files on `main`; `(s)` = `server/`, `(a)` = `app/`.
- **"Tables"** is the proposed owner of each table. Every table has exactly one owner.
- **"Later"** lists the milestones (SPEC §18) that add to the module.

### 1.0 Composition root (not a module)

The place where modules are wired together. It is the **only** code that may import every module's entry, and nothing imports it except `app/routes.ts`, which React Router reads.

- **Today:** (s) `index.ts`, `createServer.ts`, `loadContext.ts`, `api/index.ts`; (a) `root.tsx`, `routes.ts`, `routes/lang.tsx`, `routes/backoffice.tsx` (back-office layout), `routes/backoffice-home.tsx` (dashboard that shows every module's counts). 9 files.
- **Why separate:** today 6 kernel files import types from `app/root.tsx` (`typeof rootLoader`), and `server/app/api.ts` / `createServer.ts` import every router and service. Counting those as kernel would make the kernel depend on every module.

### 1.1 Shared kernel

Infrastructure and cross-cutting rules every module needs. **The kernel imports no module.** Kept deliberately small: adding to it needs a reason in the PR.

| Area | Today | Tables |
|---|---|---|
| **db** | (s) `db/knex.ts`, `db/devTruncate.ts`, all migrations (they stay in one folder; ownership is recorded below, §1.14), `concurrency.ts` (advisory locks) | — |
| **auth / sessions** | (s) `authService.ts` (sessions, login and refresh mechanics), `authCookies.ts`, `tokenService.ts`, `passwordService.ts`, `middleware/*` (authenticate, origin check, password gate, rate limit, request log); (a) `utils/auth.server.ts` (`requireUser`, `requireRole`), `hooks/useAuth.ts` | `refresh_tokens` |
| **i18n** | (a) `i18n/*`, `ar.json`, `en.json` | — |
| **config / settings** | (s) `env.ts`, `launchChecks.ts`, `countryService.ts`, `settingsService.ts`; (a) `shared/constants.ts`, `countries.ts`, `locales.ts`, `brand.ts`, `companyLegal.ts`. **7g:** the country activation service with a **readiness-check registry** (SPEC §2.1): each module registers its checks (geo: boundaries and address fields; moderation: an active supervisor in scope; deals: commission rules, from 10b), like the notification kinds | `countries` |
| **audit / status_history** | (s) `auditService.ts` (`recordAudit`, `recordStatusChange`) | `audit_log`, `status_history` |
| **scope** | (s) `scopeService.ts` — area scope only after the split (§3.3): `scopeAreaIds(actor)`, `isAreaInScope`, `whereAreaInScope(column)` | `supervisor_scopes` |
| **feature flags** | — (milestone 7f-flags, SPEC §32) | `feature_flags` |
| **entitlements** | — (milestone 9c, SPEC §38): the feature catalog (`app/kernel/shared/entitlements.ts`) and the service `can(user, feature)` / `limit(user, feature)`. It reads subscriptions and memberships through the ports `SubscriptionDirectory` (payments) and `OrganizationDirectory` (organizations & licences). Every module checks entitlements only here | — |
| **notification channels** | (s) `notificationService.ts` (`notify`); (a) `routes/account-notifications.tsx`, `utils/notifications.server.ts` | `notifications`, later `notification_channel_consents` |
| **files and crypto** | (s) `storageService.ts`, `privateStorage.ts`, `cryptoService.ts`, `imageService.ts` (moves here from listings: agents use it too, §3.3), `rateLimitService.ts`, `healthService.ts`, `api/health.ts` | — |
| **design tokens / UI kit** | (a) `app.css` tokens, `components/ui/*`, `components/layout/*`, `components/backoffice/parts.tsx` (back-office UI kit), `utils/backoffice.server.ts` (`requireStaff`), `hooks/useTheme.ts`, `useMediaQuery.ts`, `utils/format.ts`, `revalidate.ts`, `theme.server.ts`, `routes/theme.ts`, `routes/not-found.tsx`; **map UI kit**: `components/map/mapStyle.ts`, `pins.ts`, `mapSetup.ts` (used by search *and* the listing forms) | — |
| **pure helpers** | (a) `shared/geo.ts`, `polyline.ts`, `digits.ts`, `normalizeText.ts`, `phone.ts`, `nextPath.ts`, `contactLinks.ts`, `schemas/routeParams.ts`, `schemas/theme.ts` | — |

Today the kernel holds 88 files by this map, including the 24 migrations.

### 1.2 identity

Accounts: registration, login/logout pages, password change, profile and settings, the dev quick login. Email verification, reset, export and deletion come later.

- **Moved (M-arch 7):** `server/modules/identity/` (`api/auth.ts`, `api/devQuickLogin.ts`, `services/devQuickLoginService.ts`, their DB tests; entry `index.ts`: `authRouter`, `devQuickLoginRouter`, `stagingCaller`) and `app/modules/identity/` (`routes/login.tsx`, `register.tsx`, `logout.ts`, `account-password.tsx`, `components/AuthCard.tsx`, `DevQuickLoginPanel.tsx`, `schemas/auth.ts` with `changePasswordSchema`, `devQuickLogin.ts`, `devQuickLogin.server.ts`; the isomorphic entry `shared.ts` exports the auth schemas and the quick-login types; no UI or loader entry, nothing outside imports them). **Sessions, tokens, cookies, `authenticate` and `authService` stay in the kernel** (§8 decision 2); the kernel's 9 reads of `users` in `authService` wait for a `UserDirectory` port or a read builder.
- **Tables:** `users`.
- **Later:** 8 (profile, settings, time zone), 9 (buyer readiness profile, SPEC §22.1), 15 (email verification, reset, export, account deletion).

### 1.3 geo

Areas, boundaries, address fields, the pin → area lookup; nearby places later.

- **Today (moved, M-arch 3):** `server/modules/geo/` — `services/areaService.ts`, `services/locationService.ts` (+ test), `services/addressFieldService.ts` (`getCountryAddressFields`, moved from the kernel's `countryService`), `boundaries/importBoundaries.ts` and `transliterate.ts` (+ tests). Entry `server/modules/geo/index.ts` (the importer is tooling and is not exported: `scripts/import-boundaries.ts` and the seeds import it by path). `scripts/fetch-osm-boundaries.ts` stays a script. No app side yet.
- **Tables:** `admin_areas`, `address_fields`, `country_address_fields`.
- **Later:** 7g (boundaries viewer, address-field settings), 12c (`places`, `listing_nearby_places`, coverage), 12d (area polygons for heat maps).

### 1.4 listings

> **Scope helpers (5b-(b)):** `whereListingInScope` (built on the kernel's `whereAreaInScope`) and `isOwnListing` live in `services/listingScope.ts`; no kernel code uses them. The area scope itself (`isAreaInScope`, `whereAreaInScope`, `getStaffAccess`) stays in the kernel.
> **Write functions (5b-(a)):** `setListingAssignee`, `markReviewReminded(trx, ids)`, `markOverdueReassigned`, `applyReviewDecision` (publish / reject / return; writes the `status_history` row from the status read under the row lock — moderation keeps its audit entry and notification), `setListingType`, `recordPriceChange`, `applyAcceptedPrice`, `touchListing`. All take the caller's transaction. Which listings are due for a reminder is decided by moderation (the deadline is a `countries` column), so listings never reads `countries`.

Taxonomy, the submit wizard, the listing page, images, identifiers and the DLS parcel, views, the public contact.

- **Today (moved, M-arch 5a):** `server/modules/listings/` — `services/` (`listingService`, `submissionService`, `identifierService`, `dlsService`, `viewService`, `contactService`, `buildingService`), `api/listing.ts` and `api/myListings.ts` and their tests; entry `server/modules/listings/index.ts` (`export *` of the routers and services). `app/modules/listings/` — `routes/` (`listing`, `listing-new`, `listing-edit`, mounted by `app/routes.ts`), `components/form/*` and `components/listing/*`, the isomorphic files (`propertyTypes`, `contactDetails`, `listingUrl`, `schemas/listingForm`, `schemas/address`), the loader helpers (`listing.server`, `submission.server`); entries `index.ts` (UI), `shared.ts` (isomorphic; `contactDetails.fixtures.ts` is test data and is not exported) and `index.server.ts`. 50 files with the deals skeleton.
- **Tables:** `properties`, `listings` (SPEC §40.1a: the offer, with its own ids since OR-0c PR 4; `properties` has no offer column since PR 5a; a listing and its property are written through `services/listingColumns.ts`, `insertListing` / `updateListing`, the offer to `listings` and the asset to `properties`), `property_images`, `property_identifiers`, `property_identifier_dls_checks`, `price_history`, `property_views`, `saved_properties`, `contact_numbers`, `location_groups` (buildings, SPEC §4.3; `buildingService.ts`), `listing_payment_plans` and `listing_finishes` (listing intake, SPEC §7; `submissionService.ts`), `listing_assistant_runs` (listing assistant runs for its limits, SPEC §37.3; `assistantService.ts`). From OR-0c (SPEC §40.1a): a property has at most one active lister; the uniqueness index on `listings (property_id, transaction_kind)`, the one-lister exclusion constraint (`lister_key`), the **match function** (exact, then approximate; run at create, submit, edits of location / type / area / identifiers and approval) and the write functions for joining the same lister's properties (`property_merged`) and for a **listing transfer** live here. The match check raises the `duplicate_match` flag through the risk module's entry; moderation calls the match function at approval (single and bulk) and the merge / transfer functions from its existing staff screens (the duplicate-match screen, the detailed-review list in the review queue, the transfer / dispute action).
- **Later:** 7g (contact-number settings), 8 (My Listings, archive, primary language, machine-translated flags, followed listings), 12b (`finishing`, `view`), 14 (image fingerprints).

### 1.5 search & map

The map page, points and cards, text search, the breadcrumb.

- **Moved (milestone 6):** `server/modules/search/` (`api/search.ts`, `services/searchService.ts`, entry `index.ts`: `searchRouter`, `applyFilters`, `filtersFromQuery`, `selectCards`, `toCard`, `CardRow`, `ListingCard`); `app/modules/search/` (`routes/map.tsx`, `components/*` without the map UI kit, `useMapUrlState.ts`, `mapUiStore.ts`, `schemas/mapSearch.ts`, `mapSearch.server.ts`; the isomorphic entry `shared.ts` exports the search schema and the map payload types, which listings and the server import). The route is `modules/search/routes/map.tsx` in `app/routes.ts`. Owns no tables; its SQL still reads `properties`, `property_images` and `admin_areas` (7 table-ownership warnings, unchanged until listings and geo export read builders). Listings still imports `searchService` for similar listings (§2.2 B).
- **Tables:** none of its own; it reads listings and geo through their query builders (§3.2).
- **Later:** 8 (`saved_searches` and alerts could live here — proposed owner: search), 12c (nearby filter), 4c (natural-language parser), 12d (heat-map layers).

### 1.6 moderation & supervisors

Review queues and decisions, assignment, supervisor accounts, availability (leave, cap, overdue job), staff edit and price proposals, the settings screen.

- **Today (moved, M-arch 4):** `server/modules/moderation/` — `services/` (`moderationService`, `assignmentService`, `availabilityService`, `supervisorService`, `staffAccess`, `staffEditService`), `api.ts` (the back-office router, mounted by the composition root) and its tests; entry `server/modules/moderation/index.ts` (the router, `assignOnSubmit` / `AssignmentError`, `staffBlock`, the lister's price-proposal functions, the availability scheduler). `app/modules/moderation/` — `routes/` (the back-office listing, supervisor, availability and settings pages and the lister's price-proposal page, mounted by `app/routes.ts`), `components/` (review parts, availability, listing tools, notification kinds), `schemas/backoffice.ts`; entries `index.ts` (UI: the notification kinds), `shared.ts` (the schemas) and `index.server.ts` (loader helpers). 31 files.
- **Tables:** `supervisor_profiles`, `supervisor_leaves`, `listing_price_proposals`.
- **Later:** 7g (users screen, audit browser — or kernel, since the audit log is kernel), 9 (visit badge and checklist, SPEC §22.4).

### 1.7 organizations & licences (today's "agents & licences")

Agent and broker registration, review, office licences and reminders, private documents; from milestone 7h the **organizations** with their members (flat: no roles, no invitations, no owner; staff add and remove members, SPEC §3.1). Folders `server/modules/organizations`, `app/modules/organizations` (named for the target, so 7h needs no rename).

- **Today (moved, #2):** (s) `server/modules/organizations/`: `index.ts` (entry), `api.ts` (applicant routes), `backofficeApi.ts` (registrations and licences in the back office, mounted at `/backoffice` before moderation's router), `services/agentService.ts`, `agentReviewService.ts`, `licenseService.ts`, `documentService.ts`; (a) `app/modules/organizations/`: `index.ts` (UI), `shared.ts` (licence rules, schemas), `index.server.ts` (loader helpers), `routes/account-agent.tsx`, `backoffice-agent(s).tsx`, `components/AgentForms.tsx`, `notificationKinds.ts`, `license.ts`, `schemas/agents.ts`, `agents.server.ts`.
- **Still open (table-ownership 32):** reads of `users` and `admin_areas` (identity, geo) wait for those modules' read builders (geo is the next move, identity later); reads of `countries`, `audit_log` and `status_history` (grace days, the review history) wait for kernel readers.
- **Tables:** `agent_applications`, `agent_application_documents`, `organizations` (7c's `companies`, renamed in 7h), `organization_members` (7h).
- **7h (built):** `services/membershipService.ts` (`addMember` / `removeMember`, the back-office list and detail, the member's own organization, `organizationCards`), `organizationsApi.ts` (`/api/v1/backoffice/organizations…`, `/api/v1/my/organization`). A member's listings move through the domain events `organization.member_added` / `organization.member_removed`, handled by listings (`organizationListings.ts`), which owns `properties`; role changes go through the kernel's `UserDirectory` port (`account`, `setListerRole`, `findListers`), implemented by identity.
- **Later:** 7h (organizations with flat, staff-managed membership, SPEC §3.1: no roles, no invitations and no organization ownership transfer; implements `OrganizationDirectory` for the entitlement service; `org_seats` from 9c), 10b (brokers as organizations of one, declarations), 12a (`partner_offices` link to organizations — the offices themselves are intelligence's).

### 1.8 risk & compliance

Listing risk flags; the AML/CFT side later.

- **Today (7e-risk):** `server/modules/risk/` (entry `index.ts`: `syncAutoFlags`, `raiseStaffFlag`, `decideFlag`, `resolveOpenFlags`, `openFlagsOf`, `openFlagsByListing`, `listingFlags`) and `app/modules/risk/` (entries `shared.ts`: types, levels, schemas; `index.ts`: the review screen's flag panel). It imports **only the kernel**: the modules that own the facts compute the conditions and call it in their own transaction — listings (`services/riskChecks.ts`: location, DLS area and pin, duplicate parcel, same building, licence, price below the DLS administrative value; on submit, edit and DLS check) and moderation (approval confirmations, type correction, staff flags after its scope check, the 15-minute job). So the module never joins the listings ↔ moderation cycle.
- **Tables:** `listing_risk_flags` (7e-risk); later `compliance_flags`, `compliance_cases`, CDD records (11, 11b).
- **Later:** 7e-risk (the table and the moved checks), 12b (price flags), 14 (image duplicates), 11/11b (CDD, AML flags, cases, compliance officer).

### 1.9 enquiries & viewings

Enquiries, viewings and remote viewings, feedback, introductions, the visit badge's requests.

- **Today:** none.
- **Tables (9):** `enquiries`, `buyer_profiles` (or identity — decided in 9), `viewing_appointments`, `viewing_feedback`, `introductions`.
- **Later:** 9, 10 (an offer starts an introduction).

### 1.10 payments

Invoices, the payment provider layer (eFAWATEERcom, mock), reconciliation; from 9c packages and subscriptions (SPEC §38).

- **Today:** none.
- **Tables:** `invoices`, `payment_events` (9b); `packages`, `package_features`, `subscriptions` (9c).
- **Later:** 9b, 9c (packages, subscriptions, the short-term packages; implements `SubscriptionDirectory` for the kernel's entitlement service), 11 (commission invoices), and the AI advisor's package after launch.

### 1.11 deals & commission

Offers, deals and stages, commission rules, collections, subscriptions, the terms version.

- **Today (moved, M-arch 5a):** `server/modules/deals/services/commissionService.ts` (entry `server/modules/deals/index.ts`) and `app/modules/deals/terms.ts` (entry `app/modules/deals/shared.ts`): a skeleton, no tables.
- **Tables:** later `offers`, `deals`, `deal_checklist_*`, `commissions`, `commission_payments`, `approval_requests`, `commission_refunds`, `commission_rules` (platform commission and supervisor share, versioned; replaces the planned `country_commission_rules`), `listing_consents`, `supervisor_earnings`. The short-term subscription tables are replaced by payments' packages (SPEC §19.3, §38).
- **Later:** 10b (the commission rules designer and simulator, consent), 10, 11.

### 1.12 intelligence

Snapshots, baselines, reference deals, indicators, methodology, heat-map data.

- **Today:** `server/modules/intelligence/index.ts` (the entry, nothing exported yet) and `indicatorSnapshots.db.test.ts`; migration `…_listing_indicator_snapshots` (#34; trigger only, no service yet; migrations stay in the kernel's folder); `docs/intelligence/*.csv` (data for 12b).
- **Tables:** `listing_indicator_snapshots`; later `area_indicator_snapshots`, `market_baselines`, `market_series`, `market_transactions`, `market_transaction_batches`, `partner_offices`.
- **Later:** 12a, 12b, 12d.

### 1.13 messaging & social; public content

- **messaging & social** — today none. Tables (13b): `social_channels`, `social_posts`, `social_messages`. Later: 13b; WhatsApp sending after launch (the channel itself is the kernel's notification layer).
- **public content** — the terms pages, home, the legal components. **Moved (M-arch 8):** `app/modules/content/` — `routes/home.tsx`, `lang-home.tsx`, `terms-commission.tsx`, `components/LegalDocument.tsx`, `legal/commissionTerms.ts`, `legal/markdown.ts` (+ test); no server side, no entries (nothing outside imports it; `CompanyLegalDetails` is the kernel's). Its only outgoing edge is the terms loader (`loadCommissionTerms` from listings' `index.server.ts`). Tables: none. Later: 12b (methodology page), 13 (area hub pages, calculators, guides).

### 1.14 Table owners (one list, enforced)

Migrations stay in `server/db/migrations/` (one Knex directory keeps the global order; `knex_migrations` stores only names). Ownership is a map in code, `server/kernel/db/tableOwners.ts`, used by the lint rule in §5:

| Owner | Tables |
|---|---|
| kernel | `countries`, `audit_log`, `status_history`, `notifications`, `refresh_tokens`, `supervisor_scopes`, `feature_flags` |
| identity | `users` |
| geo | `admin_areas`, `address_fields`, `country_address_fields` |
| listings | `properties`, `listings`, `property_images`, `property_identifiers`, `property_identifier_dls_checks`, `price_history`, `property_views`, `saved_properties`, `contact_numbers`, `location_groups`, `listing_payment_plans`, `listing_finishes`, `listing_assistant_runs` |
| moderation & supervisors | `supervisor_profiles`, `supervisor_leaves`, `listing_price_proposals` |
| organizations & licences | `agent_applications`, `agent_application_documents`, `organizations`, `organization_members` (7h) |
| intelligence | `listing_indicator_snapshots`, `official_sources`, `official_market_stats`, `official_source_files`, `partner_offices`, `market_transaction_batches`, `market_transactions` (+ view `market_transactions_approved`) |
| risk & compliance | `listing_risk_flags` (7e-risk) |

**Planned owners of the new tables** (SPEC §2.1, §3.1, §19.2, §38): `organization_members`, `organization_invitations` → organizations & licences (7h); `packages`, `package_features`, `subscriptions` → payments (9c); `commission_rules` → deals & commission (10b). Country activation writes only `countries` (kernel) and the kernel's audit and status history; `country_legal_settings` and its history → kernel (7g, with `countries`).

---

## 2. Today's dependency graph

805 internal imports; **508 cross a module line** under the map above. Every one breaks the target rule "import only another module's entry", because no module has an entry yet. The others are listed below because they need more than a path change.

### 2.1 Module graph (imports, files → files)

```mermaid
flowchart LR
  moderation -- 27 --> listings
  listings -- 3 --> moderation
  moderation -- 7 --> agents
  agents -- 2 --> moderation
  listings -- 8 --> search
  search -- 6 --> listings
  listings -- 4 --> deals
  listings -- 2 --> agents
  agents -- 1 --> listings
  identity -- 3 --> agents
  identity -- 2 --> moderation
  moderation -- 1 --> identity
  listings -- 2 --> geo
  search -- 2 --> geo
  content -- 1 --> listings
  kernel -. 18 .-> modules[(modules)]
```

Every module also imports the kernel (listings 94, moderation 74, search 53, agents 47, identity 47, content 10, geo 3); these stay, through the kernel's entry. The composition root imports every module by design.

### 2.2 Breaks that need more than a path change

**A. The kernel imports modules (18 imports, rule "the kernel imports no module"):**

| Kernel file | Imports | Fix |
|---|---|---|
| `i18n/useT.ts`, `hooks/useAuth.ts`, `hooks/useTheme.ts`, `components/ui/ThemeToggle.tsx`, `layout/UserMenu.tsx`, `layout/Footer.tsx` | `typeof rootLoader` from `root.tsx` (type only) | A `RootData` type in the kernel; `root.tsx` returns `satisfies RootData` |
| `layout/Footer.tsx` | `legal/CompanyLegalDetails.tsx` (content) | That component moves to the kernel (it shows env settings, not content) |
| `hooks/useAuth.ts`, `authService.ts` | `schemas/auth.ts` (identity, type) | The `ClientUser` / login input types move to the kernel's auth area |
| `constants.ts` | `propertyTypes.ts` (listings, type) | The type moves with the constant that needs it, into listings |
| `utils/backoffice.server.ts` (`requireStaff`) | `availabilityService.ts`, `components/backoffice/availability.tsx`, `schemas/backoffice.ts` (moderation) | A **port**: the kernel declares `StaffDirectory.isActiveStaff(userId)`; moderation implements it; the composition root injects it |
| `components/backoffice/parts.tsx` | `schemas/backoffice.ts` | The shared field-error type moves to the kernel UI kit |
| `account-notifications.tsx` | `components/backoffice/moderation.tsx` | The notification text builders move to the kernel (or each module registers its notification kinds — preferred, so new modules add kinds without editing the kernel) |
| `launchChecks.ts` | `shared/terms.ts` (deals) | `assertLaunchReady` takes the version as an argument (it already does); `server/index.ts` passes it |
| `countryService.ts`, `settingsService.ts` | `schemas/address.ts` (listings), `schemas/backoffice.ts` (moderation), types | The settings schemas move to the kernel (settings are kernel) |

**B. Module cycles (two modules importing each other):**

| Cycle | Edges | Fix |
|---|---|---|
| moderation ↔ listings | moderation → listings 27 (wizard steps, detail parts, `submission.server`); listings → moderation 3: `api/myListings.ts` → `staffEditService` (the lister's price-proposal routes), `dlsService` → `staffAccess`, `submissionService` → `assignmentService` | Keep moderation → listings. The lister's proposal routes move to moderation's router. `staffAccess` (who may act on a listing) moves to listings' entry. **Submit → assign becomes an in-process domain event** (`listing.submitted`, handled in the same transaction by moderation; §3.4) |
| moderation ↔ agents | moderation → agents 7 (licence checks, agent review API mounted in the back-office router); agents → moderation 2 (back-office UI parts) | Keep moderation → agents (the licence flag on reviews). Agents mounts its own back-office router in the composition root. The UI parts are kernel UI kit |
| listings ↔ search | listings → search 8 (`PinMap`/`DetailMap` use `mapStyle`/`pins`; `listingService` → `searchService` for similar listings; map types); search → listings 6 (`ListingCard`, `propertyTypes`, `contactDetails`) | The map UI kit moves to the kernel. Similar listings move into listings (it is a listing-page feature) or search exposes `similarListings` and listings stops importing search. Keep search → listings |
| listings ↔ agents | listings → agents 2 (`submissionService` → `licenseService` submit block); agents → listings 1 (`documentService` → `imageService`) | `imageService` moves to the kernel. Keep listings → agents |
| identity ↔ moderation | identity → moderation 2 (`changePasswordSchema` in `schemas/backoffice.ts`); moderation → identity 1 (the supervisor schemas use identity's `emailSchema` and password limits) | **Done (M-arch 7):** `changePasswordSchema` moved into identity's `schemas/auth.ts` with its tests; only moderation → identity is left |

> **The one remaining module cycle: `listings ↔ moderation ↔ search` (after M-arch 7; `check:architecture` reports it as one cycle).** Its edges are listings → moderation 2 (`dlsService` → `staffBlock`; `api/myListings.ts` → the price-proposal functions `decideProposal`, `getProposalForLister`, `StaffEditError`) and listings → search 4 (`listingService` → the card helpers for similar listings; the wizard and `ListingCard` import the `AreaSummary` and `ListingCard` types from search's `shared.ts`); the reverse edges are moderation → listings 23 and search → listings 8, which stay. **Separate later step, not part of any move PR so far:** (1) move similar listings into listings (a listing-page feature, §2.2 B) and move the map payload types the wizard and `ListingCard` use (`AreaSummary`, `ListingCard`) to the listings side or the kernel's shared code, so listings stops importing search; (2) cut the two listings → moderation imports: `staffBlock` becomes a listings function (it is about listing status), and the lister's price-proposal routes move to moderation's own router (or go through a port). After both, `module-cycle` is 0.

**C. Tables read or written outside their owner (60 uses in 18 files):**

| Module | Foreign tables | Files |
|---|---|---|
| moderation | `properties`, `property_images`, `price_history` (listings); `users`; `companies`; `admin_areas`; `countries`, `audit_log`, `status_history`, `supervisor_scopes` (kernel) | `moderationService`, `assignmentService`, `availabilityService`, `staffEditService`, `supervisorService` |
| listings | `users`; `companies`; `supervisor_profiles`; `admin_areas`, `address_fields`; `countries` | `listingService`, `submissionService`, `contactService`, `dlsService`, `identifierService` |
| agents | `users`; `admin_areas`; `countries`, `audit_log`, `status_history` | `agentService`, `agentReviewService`, `licenseService` |
| search | `properties`, `property_images`; `admin_areas` | `searchService` |
| kernel | `properties`, `agent_applications`, `supervisor_profiles`, `supervisor_leaves`, `admin_areas`, `users`; `address_fields`, `country_address_fields` | `scopeService`, `countryService`, `authService` |
| identity | six tables of four modules | `devQuickLoginService` (descriptions) |

Most of these are **read joins** (a listing with its area path and owner name; a queue with the area). Writes outside the owner are fewer: moderation writes `properties` (status, assignment, staff edits, price) and `price_history`.

---

## 3. Target rules

### 3.1 One public entry per module
- Each module has **one server entry** `server/modules/<name>/index.ts` and **two app entries**:
  - `app/modules/<name>/index.ts`: UI (components, hooks), client-safe;
  - `app/modules/<name>/shared.ts`: isomorphic (types, Zod schemas, config such as the property taxonomy), no React and no server code. The server may import only this one from `app/`.
- Other modules import **only those entries**. Deep imports (`…/modules/listings/services/x`) are errors.
- Page route files stay where React Router finds them (`app/modules/<name>/routes/*.tsx`, listed in `app/routes.ts`); they are internal to their module.

### 3.2 Each module owns its tables
- A module **writes only its own tables**. Another module's data changes only through the owner's functions (e.g. moderation calls `listings.setStatus(trx, …)`, which writes the listing, `status_history` and the snapshot trigger fires).
- A module **reads only its own tables directly**. Others' data through the owner's functions — **including read-only query builders the owner exports for joins** (e.g. `geo.areaPathJoin(qb, "p.admin_area_id")`, `identity.userNameColumns("u")`, `listings.publicListingsQuery(db)`).
  - **Why builders, not only functions:** search and the queues need one SQL query with joins and paging. Forcing them through per-row function calls would mean N+1 queries or loading whole tables. A builder keeps one query and keeps the table names inside their owner.
- Kernel tables are used only through kernel functions: `recordAudit`, `recordStatusChange`, `notify`, `scopeAreaIds`, the country settings readers. Nobody writes `audit_log` or `status_history` with raw SQL.
- **Transactions cross modules:** every owner function takes the caller's `trx`, so one decision stays one transaction (as today).

### 3.3 The kernel imports no module

> **Port done, SQL move pending (5b-(b)):** `server/kernel/ports.ts` declares `StaffDirectory` with six read-only methods (`isActiveSupervisor`, `workContact`, `assignable`, `canTake`, `findAssignee`, `availability`; an `AssignmentTarget` is a listing or an agent application). Moderation implements it (`moderationStaffDirectory`); `registerStaffDirectory` runs once in `createServer` (and in `server/db/test/registerWiring.ts` and the seed); `staffDirectory()` throws if nothing was registered. The registry is on `globalThis` because the build and Vite's dev server each load their own copy of the kernel. Callers: `getStaffAccess` (kernel), listings (`workContact`, `assignable`), organizations (applications), identity's dev quick login (`availability`); moderation still calls the kernel functions directly. **Not moved yet:** the supervisor SQL (assignee choice, availability, application assignees) still lives in `scopeService`, because moving it into moderation would carry its reads of `admin_areas`, `users`, `properties`, `supervisor_scopes` and `agent_applications` into moderation's table-ownership count (63 → 81, which the baseline forbids). It moves in a follow-up once the owners export those read builders.
- **Ports and adapters** where the kernel needs a module's knowledge: the kernel declares an interface; a module implements it; the composition root injects it. Examples:
  - `StaffDirectory.isActiveStaff`, for `requireStaff`;
  - the supervisor availability used by `findAssignee` / `canBeAssigned`. Assignment moves to moderation (the module that owns profiles and leaves). The kernel's `scopeService` keeps only area scope (`scopeAreaIds`, `isAreaInScope`, `whereAreaInScope(column)`). Module-specific scope helpers live in the module: `listings.whereListingInScope`, `agents.whereApplicationInScope`.
- **Notification kinds are registered** by each module with the kernel's notification layer (text builders per kind). The kernel never lists another module's kinds.

### 3.4 In-process domain events (where a call would make a cycle)
> **Done for `listing.submitted` (5b-(c)):** `server/kernel/events.ts` owns the event map (`DomainEvents`) and the dispatcher. Payload `{ listingId, listerId, resubmit, chosenSupervisorId }`; the handler reads area and owner from the locked row. Handlers run one after the other in registration order, in the publisher's transaction; registering the same function twice is ignored. An event marked as required (`listing.submitted`) throws if nothing is registered. A handler refuses with `DomainEventRejected(code)`; `submitDraft` maps `supervisor_unavailable` and `supervisor_change_used` to `SubmissionError`, so the lister sees the same codes and the listing stays a draft. The handler store is on `globalThis`, like the ports. Listings no longer imports moderation for this.
- A small kernel dispatcher: `events.emit(trx, "listing.submitted", payload)`. Handlers are registered by the composition root and run **synchronously in the same transaction**, so behaviour and atomicity stay exactly as today. No queue, no broker.
- **First uses:** `listing.submitted` → moderation assigns; `listing.published` / `listing.closed` → social publishing (13b) and the risk flags. 12b re-checks indicators on these events without listings knowing.
- Use it only to break a cycle or for fan-out. A direct call to an entry stays the default.

### 3.5 Client and server parts
- The existing guards stay and apply per module. ESLint `no-restricted-imports` keeps server code out of `app/` except `*.server.ts(x)`, the Vite build guard does the same at build time, and `check:client` checks the built files.
- `app/modules/<name>/*.server.ts` loaders import their own `server/modules/<name>` entry (or another module's server entry, never its internals).
- The server imports from `app/` only `app/modules/<name>/shared.ts` and `app/kernel/shared/*`.

---

## 4. Folder layout

```
app/
  root.tsx, routes.ts              # composition (client)
  kernel/                          # i18n, ui, layout, map-kit, hooks, shared helpers, auth guards (*.server.ts)
    index.ts, shared.ts
  modules/<name>/
    index.ts                       # UI entry (components, hooks)
    shared.ts                      # isomorphic entry (types, schemas, config)
    routes/*.tsx                   # page routes (listed in app/routes.ts)
    components/, hooks/, *.server.ts
server/
  app/                             # composition: index.ts, createServer.ts, loadContext.ts, api.ts (router mounting), events.ts (handler wiring)
  kernel/                          # db, auth/sessions, audit, scope, flags, notifications, files, crypto, settings
    index.ts
    db/migrations/                 # all migrations (one Knex directory), db/tableOwners.ts
  modules/<name>/
    index.ts                       # server entry
    api.ts                         # its Express router (mounted by server/app/api.ts)
    services/*.ts, jobs/*.ts
    *.test.ts, *.db.test.ts        # the module's own tests, next to the code
scripts/, e2e/                     # tooling and Playwright journeys
```

**Why this layout and not one folder per module across client and server:**
- React Router's typegen and route discovery expect route modules under `app/`.
- The existing server-only guards are path-based (`app/` vs `server/`, `*.server.ts`). Keeping `server/` separate keeps those guards simple and keeps the client bundle check meaningful.
- The cost is two folders per module. The module's name is the same in both, and the lint rule (§5) checks each module's two sides against the same map.

---

## 5. Enforcement

- **`npm run check:architecture`** (`scripts/architecture/check.ts`, built in PR 0a).
  - **How it works:** imports are resolved by **dependency-cruiser** (MIT): TypeScript paths including `~/`, type-only and dynamic imports. The rules are applied by our own code, from **one module map**, `scripts/architecture/moduleMap.ts` (file → module, entries, tables, tests).
  - **Why not dependency-cruiser's own rule file:** module-level cycles and per-module counts aren't expressible there.
  - **The rules:**
    - `deep-import`: from module A, a file of module B other than B's entries (the composition root counts too);
    - `kernel-imports-module`: the kernel imports a module;
    - `module-cycle`: a group of modules that import each other;
    - `server-imports-app`: `server/` imports an `app/` file other than `app/modules/*/shared.ts` or `app/kernel/shared/*`;
    - `table-ownership`: below;
    - `properties-offer-column` (OR-0c, SPEC §40.1a; named `properties-offer-read` until PR 4): a **read or write** of an offer column of `properties` (`OFFER_COLUMNS`) or of its old search index `search_tsv` / `search_norm`, in server code (`scripts/architecture/offerColumns.ts`): `properties.<col>` or `<alias>.<col>` in a string, the alias bound to `properties` in the file or `p` of the read builder `listingsWithProperty`, and columns named in a Knex chain on `properties`. Since PR 5a those columns no longer exist (migration `…_properties_drop_offer_columns`), so a use would also fail at run time; the check keeps them from coming back and names the file before any test runs, and the contract check (`listingContract.ts`) fails if one is added back to the table. There is no allow-list and no exempt file: any use fails. (From PR 3b to PR 4 its runtime twin was the "poison" DB test, which filled the columns with junk; it went with the columns.)
  - **Also:** every test file must be in exactly one module's list (a hard failure). `--graph` prints the module graph as Mermaid, `--details` lists every violation.
- **ESLint rule `aqar/table-ownership`** (`eslint-rules/table-ownership.ts`): the table names in Knex calls and in SQL (`FROM|JOIN|INTO|UPDATE <name>`) must belong to the file's module, per the module map. Migrations, seeds and tests are exempt. It uses the same scanner as the check (`scripts/architecture/tables.ts`).
- **CI and the allow-list (M-arch enforcement):**
  - `.github/workflows/ci.yml` runs `npm run check:architecture` and then `npm run check:architecture:bites` on every pull request and every push to `main` (job "Typecheck, lint, test, build").
  - **`check:architecture` exits 1** on (a) any violation that is not in `docs/architecture/violations.json` — the `allowed` section lists each violation by identity, without line numbers: an import edge (`from -> to [module]`), a table use (`file table [owner]`, with how many times), a module cycle (its members); so fixing one violation never makes room for another elsewhere; (b) any count above the `counts` section, in any module; (c) a test file in no module's list or in several. Deep imports and module cycles are therefore hard errors against the allow-list; `kernel-imports-module` and `server-imports-app` have none allowed (a new one always fails); a new table-ownership site fails the check, while the ESLint rule `aqar/table-ownership` stays a **warning** on the existing sites.
  - **`check:architecture:bites`** (`scripts/architecture/bite.ts`) proves the check bites: it writes a deliberately bad temporary file for each rule (deep import, new table use, kernel → module, server → app, a growing cycle), expects exit 1 with the right message, and removes the files again. `scripts/architecture/check.test.ts` covers the same on hand-made edges, including "one fixed, another added" at an equal count.
  - **How to lower a count:** fix the violation (use the owner's entry or read builder), run `npm run check:architecture`, then `npm run check:architecture -- --update` and commit `violations.json`. `--update` only writes a smaller list: it refuses if any violation or count would be added. A file that moves changes its allow-list key (the path): update the path in `violations.json` in the same PR (search and replace) — the counts stay the same.
  - **Branch protection:** the check only blocks a merge if the CI job is a required status check on `main`. That is a GitHub repository setting, not code (see the PR that introduced this).
  - History: from PR 0a both rules were warnings with per-module counts only; the baseline at 0a was deep-import 471, kernel-imports-module 18, server-imports-app 89, table-ownership 178, module-cycle 1.

### 5.1 Road to zero (follow-up PRs, in order; none done yet)

Counts on `main` after the last move (M-arch 8): deep-import 2, kernel-imports-module 0, server-imports-app 0, table-ownership 160, module-cycle 1. Each PR lowers `violations.json` by what it removes; the last one deletes the file.

| # | PR | Removes | Notes |
|---|---|---|---|
| 1 | **geo read builders** (`areaPathJoin`, the area-ancestors CTE `up AS (…)`, area name columns) | table-ownership 36 (`admin_areas` 35, `address_fields` 1): kernel 8, listings 10, organizations 9, moderation 5, search 3, identity 1 | geo owns `admin_areas` |
| 2 | **listings read builders** (the open-listings count per supervisor, `publicListingsQuery`, the card query, `property_images` reads) | table-ownership 29 (`properties` 27, `property_images` 2): moderation 21, search 4, kernel 3, identity 1 | listings owns `properties` |
| 3 | **identity read builders** (`userNameColumns`, the active-supervisor user join, or a `UserDirectory` port for the kernel's `authService` and `scopeService`) | table-ownership 56 (`users`): moderation 20, organizations 18, kernel 13, listings 5 | the biggest group; the kernel's 13 may go through a port instead of a builder |
| 4 | **kernel read functions** (`countries` settings and review deadline, the supervisor-scope join, audit and status-history readers) | table-ownership 26 (`countries` 14, `supervisor_scopes` 6, `status_history` 4, `audit_log` 2): moderation 16, organizations 5, listings 4, identity 1 | kernel owns these tables |
| 5 | **organizations read builders** (open applications count, `companies`) | table-ownership 4 | small |
| 6 | **move the supervisor SQL into moderation** (`findAssignee`, availability, application assignees out of the kernel's `scopeService`, behind the existing `StaffDirectory` port; uses fragments 1–5) | table-ownership 9 (`supervisor_profiles` 6, `supervisor_leaves` 3: kernel 7, identity 2) | must come after 1–5, otherwise moderation's own count rises (63 → 81, learned in M-arch 5b-(b)) |
| 7 | **move similar listings into listings**, and the map payload types the wizard and `ListingCard` use (`AreaSummary`, `ListingCard`) to the listings side or the kernel | the 4 listings → search imports; the cycle shrinks to `listings ↔ moderation` | module-cycle stays 1 |
| 8 | **cut the two listings → moderation imports**: `staffBlock` becomes a listings function; the lister's price-proposal routes (`decideProposal`, `getProposalForLister`, `StaffEditError`) move to moderation's router or go through a port | the 2 listings → moderation imports | module-cycle 1 → 0 |
| 9 | **the 2 deep imports**: `moderation/routes/backoffice-listing.tsx` → listings' `PinMap` (use the listings UI entry, which already exports it) and `app/root.tsx` → `app/app.css` (treat a stylesheet as an asset, not a module import) | deep-import 2 (moderation 1, composition 1) | |
| 10 | **strict**: run the check with `--strict`, ESLint `aqar/table-ownership` to `error`, delete `violations.json` and the `--update` path | everything left (0) | the original "enforcement → errors" step |


## 6. Tests

### 6.1 Core journeys (Playwright, in CI) — moved from milestone 14 (SPEC §1, §18)

`@playwright/test` (Apache-2.0; `playwright` is already a dev dependency), `e2e/*.spec.ts`. Each run:
- creates its own database `aqar_e2e_test` (the `_test` rule of `testDb.ts`), migrates it and seeds it with `TEST_SEED`;
- starts the dev server on its own port with `DEV_QUICK_LOGIN=true` and `PUBLIC_BASE_URL=http://localhost:<port>`, so logins are one click (the localhost rule holds);
- uses Chromium and runs as its own CI job next to the existing one.

**Built in PR 0a:** `npm run test:e2e` (`playwright.config.ts`, `e2e/`). Five spec files run the six journeys in order (journeys 3 and 4 share a file: the approval uses the submitted listing), on port 3299, in about 2 minutes. Locally it needs Docker PostGIS and no running `npm run dev` (Vite's HMR port). `E2E_SERVER_LOG=1` shows the server's log.

| # | Journey | Checks |
|---|---|---|
| 1 | **Map search** | `/ar/jo/map` and `/en/jo/map` load. Pins drawn = list total (`data-map-pins` / `data-map-total`, #33) on load, after a filter, after a pan and a zoom-out with search-as-I-move off (the stale prompt shows), and after "Search this area". The breadcrumb names the area at the centre |
| 2 | **Listing page** | From a card to `/…/property/<id>-<slug>`. Title, price, gallery, the approximate circle and the supervisor's number are shown. No exact point or lister phone in the HTML |
| 3 | **Submit wizard to pending** | Quick login as `owner2`. Type → pin (area detected) → details → photo upload → review with the terms checkbox → submit. The listing is `pending` and assigned to the area's supervisor |
| 4 | **Supervisor approve** | Quick login as `sup.amman`. Open the listing from journey 3 in the queue → approve. It is published, and it appears on the map and in the list |
| 5 | **Login and dev quick login** | The password form logs in `owner1` (dev password). Logout. The quick-login panel signs in `admin` and the header shows the user |
| 6 | **Back-office queue** | Quick login as `admin`. The queue shows the overdue and flagged rows from the seed. Bulk approve skips the flagged ones and gives their reasons. `sup.regions` doesn't see Amman listings (scope) |

The journeys are the safety net for the moves: **every move PR must pass them unchanged.**

### 6.2 Each module's tests on their own
- Tests stay next to the code, so moving a module moves its tests.
- `vitest.config.ts` and `vitest.db.config.ts` get one **project per module** (plus `kernel` and `composition`), each with its own `include` globs:
  - `npm test -- --project listings` runs listings' unit tests;
  - `npm run test:db -- --project listings` runs its database tests (they still seed the whole test database, which imports every module through the seed — tooling, outside the rules).
- CI runs all projects as today. A PR that touches one module also prints that module's run time, so a slow module is visible.

---

## 7. Move plan

One module per PR, in this order. **No behaviour change in a move:**
- existing tests pass unchanged (only their imports move);
- the Playwright journeys pass;
- `check:client` and `check:dev-hydration` pass;
- the API responses and loader data are byte-identical (a snapshot of a few responses before/after in the PR description).

Each PR:
- adds the module's entries;
- moves its files with `git mv` (history kept);
- rewrites imports with a codemod (`ts-morph`, MIT) rather than by hand;
- fixes the module's items from §2.2;
- lowers its warning count (§5).

**Before/after snapshot** (each move PR's description), `scripts/architecture/snapshot.ts`:
- It seeds its own database, runs the app in-process and records 18 responses: API (map points, listings, text search, areas, listing detail, the lister's own listing and notifications, the back-office queue, review and supervisors) and loader data (`.data` for the map, listing, login, back-office queue and notifications pages).
- Timestamps and waiting times are normalised, then each body is hashed.
- `--root <checkout>` records another checkout (the PR's base); `--compare` prints the table.
- Two runs of the same code give identical hashes.

**Two preparatory PRs come before the order you set, because every module depends on them:**

| PR | Content | Size | Risk |
|---|---|---|---|
| **0a — tooling** | dependency-cruiser + `aqar/table-ownership` as warnings, `violations.json` baseline, vitest projects (by today's paths), `@playwright/test` + the 6 journeys in CI. No file moves | S–M (config, ~6 specs, CI job) | Low (adds checks only); journeys may need flake hardening |
| **0b-1 — server kernel and composition root** | Server kernel files → `server/kernel/` (with `index.ts`); composition → `server/app/`; the server-side kernel → module breaks (`StaffDirectory` and `UserDirectory` ports, settings schemas, the launch-check argument); `imageService` → kernel; the domain-event dispatcher (empty) | M–L (≈45 files moved, imports rewritten by the codemod) | Medium: wide but mechanical; the journeys and the full suites catch wiring mistakes |
| **0b-2 — app kernel** | App kernel files → `app/kernel/` (with `index.ts`/`shared.ts`); `RootData`; the UI kit (incl. the map kit and back-office parts); the notification-kind registry; `CompanyLegalDetails` to the kernel | M–L (≈45 files moved) | Medium: UI wiring; the journeys and `check:dev-hydration` catch it |

Then the modules, least coupled first:

| # | Module | What moves / changes | Size | Risk |
|---|---|---|---|---|
| 1 | **intelligence** | Skeleton (`server/modules/intelligence`), the snapshot tests from #34, `tableOwners` entry. No services yet | XS | Very low |
| 2 | **organizations & licences** (today's agents & licences; folders `modules/organizations`) | 13 files; `imageService` → kernel; agents mounts its own back-office router; `whereApplicationInScope` from `scopeService`; reads of `users` / `admin_areas` through identity / geo builders | M | Low–medium: the licence block is used by listings and moderation (through the entry) |
| 3 | **geo** | 6 files + scripts; exports `areaPathJoin`, `findAreaForPoint`, address-field readers; `countryService`'s address-field part moves here | S | Low |
| 4 | **moderation & supervisors** | 22 files; assignment + availability rules from `scopeService`; implements `StaffDirectory`; handles `listing.submitted`; the lister's proposal routes move in; writes to `properties` go through `listings.*` functions (the biggest change: status, assignment, staff edit, price) | L | **High**: the most cross-module writes; the journeys 3, 4, 6 and the moderation/availability DB suites guard it |
| 5 | **listings** (+ **deals** skeleton: `commissionService`, `terms`) | 34 files; emits `listing.submitted`; exports `staffAccess`, `whereListingInScope`, write functions used by moderation, read builders used by search; similar listings decided (§2.2 B) | L | **High**: the central table; everything reads it |
| 6 | **search & map** | 21 files (+ #33's loader); uses listings / geo builders only; no own tables | M | Medium: pins/list agreement (journey 1 and `check:dev-hydration` guard it) |
| 7 | **identity** | 12 files; `users` writes only here; `userNameColumns` builder for others; the password schema moves in | S–M | Medium: auth flows (journey 5) |
| 8 | **public content** | 7 files | XS | Low |
| — | **enforcement → errors** | Both rules become errors; `violations.json` deleted | XS | Low |

**Estimated total:** 12 PRs (0b split in two). Approved; 0a is the tooling PR.

## 8. Decisions (approved 2026-12-05)

1. **Supervisor tables:** profiles and leaves belong to **moderation & supervisors**; `supervisor_scopes` stays in the **kernel**. Availability and assignment move from the kernel's `scopeService` to moderation, behind a port.
2. **Auth split:** sessions, tokens, cookies and guards are **kernel**; `users` and the account pages are **identity**. The kernel reads users through a **`UserDirectory`** port.
3. **Read builders** for cross-module joins (§3.2): accepted.
4. **Domain events**, in-process and synchronous in the same transaction (§3.4): accepted.
5. **Preparatory PRs:** accepted, with 0b split in two so each stays reviewable:
   - **0b-1:** the server kernel and the composition root;
   - **0b-2:** the app kernel (`RootData`, the UI kit, the notification-kind registry).
6. **Owners decided:** `saved_searches` → **search & map**; `buyer_profiles` → **enquiries & viewings**.

**Working rules for the moves:**
- One PR at a time, in this order: 0a → 0b-1 → 0b-2 → intelligence → organizations & licences (agents) → geo → moderation & supervisors → listings (+ deals skeleton) → search & map → identity → public content → enforcement as errors.
- After each PR: open it, check CI, and wait for the merge before the next one.
- Staging updates after each merge.
- Each PR description has the before/after snapshot of API responses and loader data (`scripts/architecture/snapshot.ts`).
