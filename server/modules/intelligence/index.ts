/**
 * Intelligence module — server entry (SPEC §28, §40; docs/architecture/modules.md §1.12). Other modules and the
 * composition root import this module only from here.
 *
 * Owns `listing_indicator_snapshots` (written only by the `properties_indicator_snapshot` trigger, SPEC §28.7) and the
 * official market statistics (SPEC §40.15): `official_sources`, `official_market_stats`, `official_source_files`. Staff
 * only; nothing public and no engine reads them yet (12b will read `active` rows as priors). The OR reference
 * implementation in `reference/` is imported by nothing yet.
 */
export { officialStatsRouter, type OfficialStatsApiDeps } from "./official/api";
export { importRegistryCsv, importStatsCsv, validateStatsCsv, type ImportReport } from "./official/importService";
export { approveStat, listSources, listStats, OfficialStatsError, rejectStat, retireStat, statusCounts, type PendingStat, type SourceView } from "./official/reviewService";
export { runOfficialIngest, startOfficialIngestScheduler, FAILED_KIND as OFFICIAL_STATS_FAILED_KIND, type Fetcher, type HttpClient } from "./official/ingest";
export { createIngestHttpClient, ingestStartupProblems } from "./official/http";
export { dlsMonthlyFetcher } from "./official/fetchers/dlsMonthly";
export { officialFetchers } from "./official/fetchers";
export { assertValuationInputTier } from "./official/valuationGuard";
// Reference deals from partner offices (SPEC §28.9, milestone 12a): staff only.
export { referenceDealsRouter, type ReferenceDealsApiDeps } from "./referenceDeals/api";
export { referenceDealsEnabled } from "./referenceDeals/flag";
export { ReferenceDealsError } from "./referenceDeals/errors";
export {
  approvedDeals,
  approversFor,
  getBatch,
  issueFormNumber,
  listBatches,
  referenceAuditScopes,
  runReferenceReminders,
  startReferenceReminderScheduler,
  type BatchDetail,
  type BatchSummary,
  type DealView,
  type ImportReport as ExcelImportReport,
} from "./referenceDeals/batchService";
export { getOffice, listLinkableOrganizations, listOffices, officePhone, type OfficeView } from "./referenceDeals/officeService";
export { buildFormDocx, buildTemplateXlsx, type FormSpec, type Translate } from "./referenceDeals/documents";
export { REFERENCE_COUNTRY, referenceAreaOptions, referenceFormDownload, referenceTemplateDownload } from "./referenceDeals/pageData";
