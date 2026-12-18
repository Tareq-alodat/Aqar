/**
 * Geo module — server entry (SPEC §2.2, §2.3; docs/architecture/modules.md §1.3). Administrative areas and their
 * boundaries, the address-field settings per country, the pin → area lookup and the approximate-point maths.
 * Other modules and the composition root import this module only from here. The boundary importer
 * (`boundaries/importBoundaries.ts`) is tooling (`npm run db:import-boundaries`, the seeds) and is not exported.
 */
export {
  SUGGEST_LIMIT,
  clearOutlineCache,
  findCountryAt,
  getAreaLevels,
  getAreaCountry,
  getAreaTree,
  getAreaWithPath,
  getOutlines,
  getPathAt,
  suggestAreas,
  toleranceFor,
  type AreaLevel,
  type AreaSuggestion,
  type AreaSummary,
  type OutlineCollection,
} from "./services/areaService";
export { getCountryAddressFields, type CountryAddressField } from "./services/addressFieldService";
export {
  NEAREST_AREA_MAX_M,
  computeDisplayPoint,
  destination,
  distanceMeters,
  findAdminAreaForPoint,
  getAreaPath,
  secureRandom,
  type AreaMatch,
  type AreaPathItem,
  type LngLat,
} from "./services/locationService";
export {
  GeoAdminError,
  boundaryFeatures,
  boundaryOverview,
  geoReadinessChecks,
  getAddressSettings,
  updateAddressSettings,
  type AddressFieldInput,
  type AddressFieldSetting,
  type AddressSettingsView,
  type BoundaryFeatureCollection,
  type BoundaryLevelSummary,
} from "./services/geoAdminService";
export {
  APPROXIMATE_AREA_ALIASES,
  AREA_ALIASES,
  GOVERNORATE_ALIASES,
  activeAreaRef,
  areaRefs,
  createAreaMatcher,
  listAreaOptions,
  listGovernorates,
  foldAreaName,
  type AreaAliasTarget,
  type AreaMatchResult,
  type AreaMatcher,
  type AreaNames,
  type AreaOption,
  type AreaRef,
} from "./services/areaMatchService";
