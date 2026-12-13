/**
 * Administration pages of the kernel (SPEC §2.1, §9; milestone 7g): the countries screen and the audit-log browser.
 * Loaders and actions call the same services as `/api/v1/backoffice/countries` and `/audit`.
 */
export {
  AuditBrowserError,
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
  AUDIT_PAGE_SIZE,
  CountryAdminError,
  countryStatusHistory,
  getLegalSettings,
  LegalSettingsError,
  legalRecordFromForm,
  legalSettingsHistory,
  listAuditEntries,
  listCountriesWithReadiness,
  pctToRate,
  setCountryActive,
  toAuditFilters,
  updateLegalSettings,
  updateSalesTaxRate,
  type AuditEntryView,
  type CountryOverview,
  type LegalHistoryEntry,
  type ReadinessItemState,
} from "../../../server/kernel";
