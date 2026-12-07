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
      paths: [
        re("^server/services/devQuickLoginService\\.ts$"),
        re("^server/api/(auth|devQuickLogin)\\.ts$"),
        re("^app/routes/(login|register|logout|account-password)\\.tsx?$"),
        re("^app/utils/devQuickLogin\\.server\\.ts$"),
        re("^app/components/(auth|dev)/"),
        re("^app/shared/(schemas/auth|devQuickLogin)\\.ts$"),
      ],
      entries: [],
      tables: ["users"],
    },
  ],
  [
    "geo",
    {
      paths: [re("^server/services/(areaService|locationService)\\.ts$"), re("^server/db/boundaries/")],
      entries: [],
      tables: ["admin_areas", "address_fields", "country_address_fields"],
    },
  ],
  [
    "search",
    {
      paths: [
        re("^server/services/searchService\\.ts$"),
        re("^server/api/search\\.ts$"),
        re("^app/routes/map\\.tsx$"),
        // The map UI kit (mapStyle, pins, mapSetup) is kernel (§1.1); the rest of components/map is search.
        re("^app/components/map/(?!(mapStyle|pins|mapSetup)\\.ts$)"),
        re("^app/hooks/useMapUrlState\\.ts$"),
        re("^app/store/mapUiStore\\.ts$"),
        re("^app/shared/schemas/mapSearch\\.ts$"),
        re("^app/utils/mapSearch\\.server\\.ts$"),
      ],
      entries: [],
      tables: [],
    },
  ],
  [
    "moderation",
    {
      paths: [
        re("^server/services/(moderationService|assignmentService|availabilityService|supervisorService|staffAccess|staffEditService)\\.ts$"),
        re("^server/api/backoffice\\.ts$"),
        re("^app/routes/(backoffice-(listing|listings|listing-edit|availability|settings|supervisor|supervisors|supervisor-new)|account-price-proposal)\\.tsx$"),
        re("^app/components/backoffice/(moderation|availability|ListingTools)\\.tsx$"),
        re("^app/components/backoffice/notificationKinds\\.ts$"),
        re("^app/utils/(backofficeServices|priceProposals|availability)\\.server\\.ts$"),
        re("^app/shared/schemas/backoffice\\.ts$"),
      ],
      entries: [],
      tables: ["supervisor_profiles", "supervisor_leaves", "listing_price_proposals"],
    },
  ],
  [
    // Organizations & licences (today's agents & licences; organizations and members from milestone 7h).
    "organizations",
    {
      paths: [re("^(server|app)/modules/organizations/")],
      entries: ["server/modules/organizations/index.ts", "app/modules/organizations/index.ts", "app/modules/organizations/shared.ts", "app/modules/organizations/index.server.ts"],
      tables: ["agent_applications", "agent_application_documents", "companies"],
    },
  ],
  ["deals", { paths: [re("^server/services/commissionService\\.ts$"), re("^app/shared/terms\\.ts$")], entries: [], tables: [] }],
  [
    "listings",
    {
      paths: [
        re("^server/services/(listingService|submissionService|identifierService|dlsService|viewService|contactService|buildingService)\\.ts$"),
        re("^server/api/(listing|myListings)\\.ts$"),
        re("^app/routes/listing(-new|-edit)?\\.tsx$"),
        re("^app/components/(form|listing)/"),
        re("^app/utils/(listing|submission)\\.server\\.ts$"),
        re("^app/shared/(propertyTypes|contactDetails|contactDetails\\.fixtures|listingUrl|schemas/listingForm|schemas/address)\\.ts$"),
      ],
      entries: [],
      tables: ["properties", "property_images", "property_identifiers", "property_identifier_dls_checks", "price_history", "property_views", "saved_properties", "contact_numbers", "location_groups"],
    },
  ],
  ["intelligence", { paths: [re("^(server|app)/modules/intelligence/")], entries: ["server/modules/intelligence/index.ts"], tables: ["listing_indicator_snapshots"] }],
  ["content", { paths: [re("^app/routes/(terms-commission|home|lang-home)\\.tsx$"), re("^app/components/legal/(?!CompanyLegalDetails)"), re("^app/shared/legal/")], entries: [], tables: [] }],
  ["risk", { paths: [], entries: [], tables: [] }],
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
      tables: ["countries", "audit_log", "status_history", "notifications", "refresh_tokens", "supervisor_scopes", "feature_flags", "knex_migrations", "knex_migrations_lock"],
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
    "app/kernel/i18n/translate.test.ts",
    "app/kernel/i18n/brandName.test.ts",
    "app/kernel/components/backoffice/parts.test.ts",
    "app/kernel/notifications/describe.test.ts",
    "app/kernel/shared/geo.test.ts",
    "app/kernel/shared/nextPath.test.ts",
    "app/kernel/shared/phone.test.ts",
    "app/kernel/shared/routing.test.ts",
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
  ],
  composition: ["server/app/createServer.db.test.ts"],
  identity: ["app/shared/schemas/auth.test.ts", "server/api/auth.db.test.ts", "server/api/devQuickLogin.db.test.ts"],
  geo: ["server/db/boundaries/importBoundaries.db.test.ts", "server/db/boundaries/transliterate.test.ts", "server/services/locationService.test.ts", "app/shared/schemas/address.test.ts"],
  listings: [
    "app/shared/contactDetails.test.ts",
    "app/shared/listingUrl.test.ts",
    "app/shared/propertyTypes.test.ts",
    "app/shared/schemas/listingForm.test.ts",
    "server/api/listing.db.test.ts",
    "server/api/myListings.db.test.ts",
    "server/listingPage.db.test.ts",
    "server/services/buildings.db.test.ts",
    "server/services/identifierService.test.ts",
    "server/services/listingService.test.ts",
    "server/services/viewService.test.ts",
  ],
  search: [
    "app/components/map/MapChrome.test.ts",
    "app/components/map/areaPathLoader.test.ts",
    "app/components/map/buildingLabel.test.ts",
    "app/components/map/mapClient.test.ts",
    "app/shared/schemas/mapSearch.test.ts",
    "server/api/mapBreadcrumbPins.db.test.ts",
    "server/api/search.db.test.ts",
    "server/services/neutrality.test.ts",
    "server/api/textSearch.db.test.ts",
    "server/db/textSearch.db.test.ts",
  ],
  moderation: [
    "app/shared/schemas/backoffice.test.ts",
    "server/api/availability.db.test.ts",
    "server/api/backoffice.db.test.ts",
    "server/api/moderation.db.test.ts",
    "server/api/reviewTools.db.test.ts",
    "server/backofficePages.db.test.ts",
    "server/services/moderation.test.ts",
  ],
  organizations: ["app/modules/organizations/license.test.ts", "server/modules/organizations/agentPages.db.test.ts", "server/modules/organizations/api.db.test.ts", "server/modules/organizations/services/documentService.test.ts"],
  deals: [],
  intelligence: ["server/modules/intelligence/indicatorSnapshots.db.test.ts"],
  content: ["app/shared/legal/markdown.test.ts"],
  risk: [],
  enquiries: [],
  payments: [],
  social: [],
  tooling: [
    "eslint-rules/no-physical-direction.map.test.ts",
    "eslint-rules/no-physical-direction.test.ts",
    "eslint-rules/table-ownership.test.ts",
    "scripts/architecture/check.test.ts",
    "scripts/cloud/sessionStart.test.ts",
    "scripts/changelog.test.ts",
    "scripts/generate-icons.test.ts",
    "scripts/serverOnly.test.ts",
    "server/db/seedFixture.db.test.ts",
    "server/db/seedPlaceholders.test.ts",
    "server/db/seeds.db.test.ts",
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
