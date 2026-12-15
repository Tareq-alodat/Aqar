/** Intelligence — loader entry (server-only helpers for route loaders, like `~/kernel/index.server`). */
export {
  getBatch,
  listBatches,
  listLinkableOrganizations,
  listOffices,
  listSources,
  listStats,
  referenceAreaOptions,
  referenceDealsEnabled,
  referenceFormDownload,
  referenceTemplateDownload,
  statusCounts,
  type BatchDetail,
  type BatchSummary,
  type DealView,
  type OfficeView,
} from "../../../server/modules/intelligence";
