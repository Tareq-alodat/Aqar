/**
 * The module map (docs/architecture/modules.md §1): which module each source file, test file and table
 * belongs to. One source for the architecture check (`npm run check:architecture`), the ESLint rule
 * `aqar/table-ownership` and the vitest projects (`npm test -- --project <module>`).
 *
 * Paths are today's paths. Each move PR (M-arch) moves a module's files into `server/modules/<name>/` and
 * `app/modules/<name>/`, simplifies its patterns here, adds its entries, and lowers its counts in
 * docs/architecture/violations.json.
 *
 * Plain data and functions only: imported by eslint.config.ts and vitest configs (no server or app imports).
 */

export const MODULES = [
  "kernel",
  "identity",
  "geo",
  "listings",
  "search",
  "moderation",
  "organizations",
  "risk",
  "enquiries",
  "payments",
  "deals",
  "intelligence",
  "social",
  "content",
] as const;
export type ModuleName = (typeof MODULES)[number];
/** Not modules: the composition root wires modules together; tooling (scripts, seeds, configs) is outside the rules. */
export type Area = ModuleName | "composition" | "tooling";

interface ModuleDef {
  /** Source files (not tests), today's paths; the first matching area in AREAS wins. */
  paths: RegExp[];
  /** Public entries other modules may import (none until the module moves). */
  entries: string[];
  /** Tables the module owns (docs/architecture/modules.md §1.14). */
  tables: string[];
}

const re = (s: string) => new RegExp(s);

/** In match order: composition and the specific modules before the kernel's catch-all. */
export const AREAS: Array<[Area, ModuleDef]> = [
  ["tooling", { paths: [re("^(scripts|eslint-rules|e2e)/"), re("^server/db/(seeds|test)/"), re("^server/db/seedPlaceholders\\.ts$"), re("^[^/]+\\.(ts|cjs|mjs)$")], entries: [], tables: [] }],
  [
    "composition",
    {
      // server/index.ts stays the process entry (deploy units, npm scripts and dev tools start it); the rest is in server/app/.
      paths: [re("^server/index\\.ts$"), re("^server/app/"), re("^app/(root\\.tsx|routes\\.ts|notificationKinds\\.ts)$"), re("^app/routes/(lang|backoffice|backoffice-home)\\.tsx$")],
      entries: [],
      tables: [],
    },
  ],
  [
    "identity",
    {
      paths: [re("^(server|app)/modules/identity/")],
      entries: ["server/modules/identity/index.ts", "app/modules/identity/shared.ts"],
      tables: ["users"],
    },
  ],
  [
    "geo",
    {
      paths: [re("^(server|app)/modules/geo/")],
      entries: ["server/modules/geo/index.ts"],
      tables: ["admin_areas", "address_fields", "country_address_fields"],
    },
  ],
  [
    "search",
    {
      paths: [re("^(server|app)/modules/search/")],
      entries: ["server/modules/search/index.ts", "app/modules/search/shared.ts"],
      tables: [],
    },
  ],
  [
    // Moderation & supervisors (docs/architecture/modules.md §1.6): review queues and decisions, assignment, supervisor accounts and availability, staff edits and price proposals, the country settings screen.
    "moderation",
    {
      paths: [re("^(server|app)/modules/moderation/")],
      entries: ["server/modules/moderation/index.ts", "app/modules/moderation/index.ts", "app/modules/moderation/shared.ts", "app/modules/moderation/index.server.ts"],
      tables: ["supervisor_profiles", "supervisor_leaves", "listing_price_proposals"],
    },
  ],
  [
    // Organizations & licences (today's agents & licences; organizations and members from milestone 7h).
    "organizations",
    {
      paths: [re("^(server|app)/modules/organizations/")],
      entries: ["server/modules/organizations/index.ts", "app/modules/organizations/index.ts", "app/modules/organizations/shared.ts", "app/modules/organizations/index.server.ts"],
      tables: ["agent_applications", "agent_application_documents", "organizations", "organization_members", "organization_countries"],
    },
  ],
  // Deals & commission skeleton (docs/architecture/modules.md §1.11): the commission calculation and the listing terms version; offers, deals and the commission rules designer come with milestones 10, 10b and 11.
  ["deals", { paths: [re("^(server|app)/modules/deals/")], entries: ["server/modules/deals/index.ts", "app/modules/deals/shared.ts"], tables: [] }],
  [
    "listings",
    {
      paths: [re("^(server|app)/modules/listings/")],
      entries: ["server/modules/listings/index.ts", "app/modules/listings/index.ts", "app/modules/listings/shared.ts", "app/modules/listings/index.server.ts"],
      tables: ["properties", "listings", "property_images", "property_identifiers", "property_identifier_dls_checks", "price_history", "property_views", "saved_properties", "contact_numbers", "location_groups", "listing_payment_plans", "listing_finishes", "listing_reports", "listing_assistant_runs"],
    },
  ],
  ["intelligence", { paths: [re("^(server|app)/modules/intelligence/")], entries: ["server/modules/intelligence/index.ts", "app/modules/intelligence/index.ts", "app/modules/intelligence/shared.ts", "app/modules/intelligence/index.server.ts"], tables: ["listing_indicator_snapshots", "official_sources", "official_market_stats", "official_source_files", "partner_offices", "market_transaction_batches", "market_transactions", "market_transactions_approved"] }],
  // Public content (docs/architecture/modules.md §1.13): home, the terms pages and the legal document parts. No tables; no entries (nothing outside imports it).
  ["content", { paths: [re("^app/modules/content/")], entries: [], tables: [] }],
  // Risk & compliance (docs/architecture/modules.md §1.8): listing risk flags (7e-risk). Imports only the kernel; listings and moderation call it.
  ["risk", { paths: [re("^(server|app)/modules/risk/")], entries: ["server/modules/risk/index.ts", "app/modules/risk/index.ts", "app/modules/risk/shared.ts"], tables: ["listing_risk_flags"] }],
  ["enquiries", { paths: [], entries: [], tables: [] }],
  ["payments", { paths: [], entries: [], tables: [] }],
  ["social", { paths: [], entries: [], tables: [] }],
  // Everything else under app/ and server/ (§1.1): db, auth/sessions, i18n, settings, audit, scope, notifications,
  // files and crypto, UI kit (incl. the map kit and the back-office parts), helpers.
  [
    "kernel",
    {
      paths: [re("^(app|server)/")],
      // Entries: server (0b-1); app UI, isomorphic, loader helpers and the map kit (0b-2).
      entries: ["server/kernel/index.ts", "app/kernel/index.ts", "app/kernel/shared.ts", "app/kernel/index.server.ts", "app/kernel/map.ts", "app/kernel/phone.ts"],
      tables: ["countries", "country_legal_settings", "country_legal_settings_history", "audit_log", "status_history", "notifications", "refresh_tokens", "supervisor_scopes", "feature_flags", "knex_migrations", "knex_migrations_lock"],
    },
  ],
];

const DEFS = new Map(AREAS);

export function areaOf(file: string): Area | null {
  const f = file.replace(/\\/g, "/");
  for (const [area, def] of AREAS) if (def.paths.some((p) => p.test(f))) return area;
  return null;
}

export const entriesOf = (area: Area): string[] => DEFS.get(area)?.entries ?? [];

/** table → owning module. */
export const TABLE_OWNERS: ReadonlyMap<string, ModuleName> = new Map(
  AREAS.flatMap(([area, def]) => def.tables.map((t) => [t, area as ModuleName] as const)),
);

/**
 * Test files per area (today's paths; tests are named by topic, so this is an explicit list until each module
 * moves and its tests sit in its folder). Every *.test.ts(x) must be in exactly one list (checked).
 */
export const TESTS: Record<Area, string[]> = {
  kernel: [
    "server/kernel/events.test.ts",
    "server/kernel/ports.test.ts",
    "app/kernel/i18n/translate.test.ts",
    "app/kernel/i18n/brandName.test.ts",
    "app/kernel/utils/format.test.ts",
    "app/kernel/routes/theme.test.ts",
    "app/kernel/components/backoffice/parts.test.ts",
    "app/kernel/components/backoffice/density.test.ts",
    "app/kernel/components/layout/layout.test.ts",
    "app/kernel/components/ui/propertyCard.test.ts",
    "app/kernel/components/ui/primitives.test.ts",
    "app/kernel/notifications/describe.test.ts",
    "app/kernel/shared/geo.test.ts",
    "app/kernel/shared/nextPath.test.ts",
    "app/kernel/shared/phone.test.ts",
    "app/kernel/shared/routing.test.ts",
    "app/kernel/shared/featureFlags.test.ts",
    "app/kernel/shared/countryChoice.test.ts",
    "app/kernel/hooks/usePageCountry.test.ts",
    "server/kernel/featureFlags.db.test.ts",
    "app/kernel/shared/schemas/admin.test.ts",
    "app/theme.contrast.test.ts",
    "server/kernel/api/health.test.ts",
    "server/kernel/launchChecks.test.ts",
    "server/kernel/middleware/originCheck.test.ts",
    "server/kernel/middleware/passwordChangeGate.test.ts",
    "server/kernel/middleware/requestLog.test.ts",
    "server/kernel/middleware/requireAuth.test.ts",
    "server/kernel/services/auditService.test.ts",
    "server/kernel/services/authCookies.test.ts",
    "server/kernel/services/authService.db.test.ts",
    "server/kernel/services/concurrency.test.ts",
    "server/kernel/services/cryptoService.test.ts",
    "server/kernel/services/passwordService.test.ts",
    "server/kernel/services/privateStorage.test.ts",
    "server/kernel/services/rateLimitService.test.ts",
    "server/kernel/services/storageService.test.ts",
    "server/kernel/services/tokenService.test.ts",
    "server/kernel/db/migrations.db.test.ts",
    "server/kernel/db/queries.db.test.ts",
    "server/kernel/services/imageService.test.ts",
    "server/kernel/staging.test.ts",
    "server/kernel/staging.db.test.ts",
    "server/kernel/administration.db.test.ts",
  ],
  composition: ["server/app/createServer.db.test.ts", "server/app/entryCountry.db.test.ts", "server/app/featureFlagsOff.db.test.ts", "server/app/systemStatus.db.test.ts", "server/app/propertiesPoison.db.test.ts", "server/app/listingIds.db.test.ts"],
  identity: ["app/modules/identity/schemas/auth.test.ts", "server/modules/identity/api/auth.db.test.ts", "server/modules/identity/api/devQuickLogin.db.test.ts", "server/modules/identity/usersAdmin.db.test.ts"],
  geo: ["server/modules/geo/areaMatchService.db.test.ts", "server/modules/geo/boundaries/importBoundaries.db.test.ts", "server/modules/geo/addressSettings.db.test.ts", "server/modules/geo/boundaries/transliterate.test.ts", "server/modules/geo/services/locationService.test.ts"],
  listings: [
    "app/modules/listings/contactDetails.test.ts",
    "app/modules/listings/commissionClause.test.ts",
    "app/modules/listings/listingUrl.test.ts",
    "app/modules/listings/listingLinks.test.ts",
    "server/modules/listings/listingCountry.db.test.ts",
    "app/modules/listings/propertyTypes.test.ts",
    "app/modules/listings/components/form/wizardControls.test.ts",
    "app/modules/listings/schemas/address.test.ts",
    "app/modules/listings/schemas/assistant.test.ts",
    "app/modules/listings/schemas/intake.test.ts",
    "app/modules/listings/schemas/listingForm.test.ts",
    "server/modules/listings/api/assistant.db.test.ts",
    "server/modules/listings/api/intake.db.test.ts",
    "server/modules/listings/api/listing.db.test.ts",
    "server/modules/listings/api/reports.db.test.ts",
    "server/modules/listings/reportsFlag.test.ts",
    "app/modules/listings/notYet.test.ts",
    "app/modules/listings/components/listing/priceIndicator.test.ts",
    "server/modules/listings/api/myListings.db.test.ts",
    "server/modules/listings/listingPage.db.test.ts",
    "server/modules/listings/listingTriggers.db.test.ts", "server/modules/listings/oneLister.db.test.ts", "server/modules/listings/duplicateMatch.db.test.ts",
    "server/modules/listings/administration.db.test.ts",
    "server/modules/listings/services/buildings.db.test.ts",
    "server/modules/listings/assistant/assistant.test.ts",
    "server/modules/listings/intakeFlag.test.ts",
    "server/modules/listings/services/identifierService.test.ts",
    "server/modules/listings/services/listingService.test.ts",
    "server/modules/listings/services/listingSplit.db.test.ts",
    "server/modules/listings/services/listingWriteService.db.test.ts",
    "server/modules/listings/services/listingWriteService.test.ts",
    "server/modules/listings/services/viewService.test.ts",
    "server/modules/listings/services/riskChecks.test.ts",
  ],
  search: [
    "app/modules/search/components/MapChrome.test.ts",
    "app/modules/search/components/DiscoveryHero.test.ts",
    "app/modules/search/components/areaPathLoader.test.ts",
    "app/modules/search/components/FilterPanel.test.ts",
    "app/modules/search/components/hoverTarget.test.ts",
    "app/modules/search/components/buildingCard.test.ts",
    "app/modules/search/components/buildingLabel.test.ts",
    "app/modules/search/components/mapClient.test.ts",
    "app/modules/search/components/overlayInsets.test.ts",
    "app/modules/search/areaJump.test.ts",
    "app/modules/search/countrySwitch.test.ts",
    "app/modules/search/listPlace.test.ts",
    "app/modules/search/mapSize.test.ts",
    "app/modules/search/discoveryFilters.test.ts",
    "app/modules/search/polygonBounds.test.ts",
    "app/modules/search/schemas/mapSearch.test.ts",
    "server/modules/search/api/mapBreadcrumbPins.db.test.ts",
    "server/modules/search/api/search.db.test.ts",
    "server/modules/search/neutrality.test.ts",
    "server/modules/search/api/textSearch.db.test.ts",
    "server/modules/search/textSearch.db.test.ts",
  ],
  moderation: [
    "app/modules/moderation/schemas/backoffice.test.ts",
    "server/modules/moderation/availability.db.test.ts",
    "server/modules/moderation/backoffice.db.test.ts",
    "server/modules/moderation/moderation.db.test.ts",
    "server/modules/moderation/listingWritePaths.db.test.ts",
    "server/modules/moderation/listingSubmitted.db.test.ts",
    "server/modules/moderation/reviewTools.db.test.ts",
    "server/modules/moderation/staffDirectory.db.test.ts",
    "server/modules/moderation/backofficePages.db.test.ts",
    "server/modules/moderation/services/moderation.test.ts",
  ],
  organizations: ["app/modules/organizations/license.test.ts", "server/modules/organizations/agentPages.db.test.ts", "server/modules/organizations/api.db.test.ts", "server/modules/organizations/members.db.test.ts", "server/modules/organizations/memberMoves.db.test.ts", "server/modules/organizations/services/documentService.test.ts"],
  deals: [],
  intelligence: [
    "server/modules/intelligence/indicatorSnapshots.db.test.ts",
    "server/modules/intelligence/referenceDeals/referenceDeals.test.ts",
    "server/modules/intelligence/referenceDeals/referenceDeals.db.test.ts",
    "server/modules/intelligence/official/importService.test.ts",
    "server/modules/intelligence/official/precedence.test.ts",
    "server/modules/intelligence/official/http.test.ts",
    "server/modules/intelligence/official/dlsMonthly.test.ts",
    "server/modules/intelligence/official/dlsMonthly.real.test.ts",
    "server/modules/intelligence/official/xlsx.test.ts",
    "server/modules/intelligence/official/dosCpiRent.test.ts",
    "server/modules/intelligence/official/dosPermits.test.ts",
    "server/modules/intelligence/official/cbjRates.test.ts",
    "server/modules/intelligence/official/cbjResidentialPriceIndex.test.ts",
    "server/modules/intelligence/official/fetchers.test.ts",
    "server/modules/intelligence/official/officialStats.db.test.ts",
    "server/modules/intelligence/official/api.db.test.ts",
    "server/modules/intelligence/reference/matchScore.test.ts",
    "server/modules/intelligence/reference/learning.test.ts",
    "server/modules/intelligence/reference/bestFit.test.ts",
    "server/modules/intelligence/reference/valuation.test.ts",
    "server/modules/intelligence/reference/opportunity.test.ts",
    "server/modules/intelligence/reference/financial.test.ts",
    "server/modules/intelligence/reference/market.test.ts",
    "server/modules/intelligence/reference/exchange.test.ts",
    "server/modules/intelligence/reference/optimization.test.ts",
    "server/modules/intelligence/reference/backtest.test.ts",
  ],
  content: ["app/modules/content/legal/markdown.test.ts"],
  risk: ["server/modules/risk/riskFlags.db.test.ts", "server/modules/risk/services/riskFlagService.test.ts"],
  enquiries: [],
  payments: [],
  social: [],
  tooling: [
    "eslint-rules/no-physical-direction.map.test.ts",
    "eslint-rules/no-physical-direction.test.ts",
    "eslint-rules/spacing-scale.test.ts",
    "eslint-rules/no-raw-button.test.ts",
    "eslint-rules/table-ownership.test.ts",
    "scripts/architecture/check.test.ts",
    "scripts/architecture/offerColumns.test.ts",
    "scripts/cloud/sessionStart.test.ts",
    "scripts/changelog.test.ts",
    "scripts/listings/parityCli.test.ts",
    "scripts/generate-icons.test.ts",
    "scripts/serverOnly.test.ts",
    "server/db/listingsContract.db.test.ts",
    "server/db/seedFixture.db.test.ts",
    "server/db/seedPlaceholders.test.ts",
    "server/db/seeds.db.test.ts",
    "server/db/seedMarkets.db.test.ts",
    "server/db/seeds/support/seedSupport.test.ts",
  ],
};

/** Vitest projects: one per area with tests of the given kind (unit or db). */
export function testProjects(kind: "unit" | "db"): Array<{ name: string; include: string[] }> {
  const isDb = (f: string) => f.endsWith(".db.test.ts");
  return (Object.entries(TESTS) as Array<[Area, string[]]>)
    .map(([name, files]) => ({ name, include: files.filter((f) => (kind === "db" ? isDb(f) : !isDb(f))) }))
    .filter((p) => p.include.length > 0);
}
