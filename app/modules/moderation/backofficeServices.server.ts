import { env } from "../../../server/kernel";

/**
 * Back-office services for page loaders/actions (SPEC §9). Route modules reach `server/`
 * only through `.server` modules like this one, so it never enters the client bundle
 * (lint rule + build guard, `scripts/serverOnly.ts`).
 */
export { AssignmentError, reassignListing } from "../../../server/modules/moderation/services/assignmentService";
export { AvailabilityError, backupCandidates, listLeaves, setMaxOpenListings, supervisorStatus } from "../../../server/modules/moderation/services/availabilityService";
export { DlsError, recordDlsCheck } from "../../../server/modules/listings";
export { listCountrySettings, SettingsError, updateCountrySettings } from "../../../server/kernel";
export { listingProposals, proposePrice, staffRemoveImage, staffReorderImages, staffSave, StaffEditError } from "../../../server/modules/moderation/services/staffEditService";
export {
  approveListing,
  bulkApprove,
  correctListingType,
  decideListingFlag,
  getReview,
  listQueue,
  ModerationError,
  queueCounts,
  raiseListingFlag,
  rejectListing,
  returnListing,
  viewListerPhone,
  type Queue,
  type QueueItem,
  type QueueStatus,
} from "../../../server/modules/moderation/services/moderationService";
export { decideDuplicateMatch, duplicateMatches, linkToSameListerProperty, type DuplicateMatchesView } from "../../../server/modules/moderation/services/duplicateMatchService";
export {
  createSupervisor,
  getSupervisor,
  listSupervisors,
  resetSupervisorPassword,
  scopeAreaTree,
  scopeCountries,
  setSupervisorActive,
  setSupervisorScopes,
  SupervisorError,
  updateSupervisor,
} from "../../../server/modules/moderation/services/supervisorService";

/** Public map style URLs for the review screen's map (the same values every map page sends). */
export const mapStyles = () => ({ dark: env.MAP_STYLE_URL_DARK, light: env.MAP_STYLE_URL_LIGHT });
// Basic counts (SPEC §9, milestone 7g): listings by status and the most viewed, from the listings module.
export { listingCounts } from "../../../server/modules/listings";
