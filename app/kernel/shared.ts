/**
 * The app kernel's isomorphic entry (docs/architecture/modules.md §1.1, §3.5): constants, countries, locales,
 * geometry, phones, text helpers, route-param and theme schemas. No React and no server code; the server may
 * import the app only from here and from modules' `shared.ts`.
 */
export * from "./shared/brand";
export * from "./shared/companyLegal";
export * from "./shared/constants";
export * from "./shared/contactLinks";
export * from "./shared/countries";
export * from "./shared/countryChoice";
export * from "./shared/digits";
export * from "./shared/featureFlags";
export * from "./shared/geo";
export * from "./shared/locales";
export * from "./shared/nextPath";
export * from "./shared/normalizeText";
export * from "./shared/phone";
export * from "./shared/phoneDemo";
export * from "./shared/polyline";
export * from "./shared/schemas/admin";
export * from "./shared/schemas/backoffice";
export * from "./shared/schemas/density";
export * from "./shared/schemas/phone";
export * from "./shared/schemas/routeParams";
export * from "./shared/schemas/theme";
export * from "./shared/session";
