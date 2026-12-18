/**
 * Listings module — server entry (SPEC §4, §7, §10, docs/architecture/modules.md §1.4): listings and their
 * public output, the submit wizard's services (drafts, images, submission), property identifiers and DLS checks,
 * buildings (location groups), contact resolution and view counting. Other modules and the composition root
 * import this module only from here.
 */
export * from "./api/listing";
export * from "./api/myListings";
export * from "./api/reportsBackoffice";
export { listingReportsEnabled } from "./reportsFlag";
export { listingIntakeEnabled } from "./intakeFlag";
export { listReports, openReportCount } from "./services/reportService";
export * from "./services/buildingService";
export * from "./services/contactService";
export * from "./services/dlsService";
export * from "./services/identifierService";
export * from "./services/listingScope";
export * from "./services/listingService";
export * from "./services/priceHistoryRead";
export { listingsWithProperty } from "./services/listingRead";
export * from "./services/riskChecks";
export * from "./services/submissionService";
export * from "./services/viewService";
// The listing owner's write functions for other modules (docs/architecture/modules.md §3.2).
export {
  applyAcceptedPrice,
  applyReviewDecision,
  markOverdueReassigned,
  markReviewReminded,
  recordPriceChange,
  setListingAssignee,
  setListingType,
  touchListing,
  type DueReview,
  type ReviewDecision,
} from "./services/listingWriteService";
// SPEC §40.1a (OR-0c PR 4): where a listing's columns live, for the seeds and the tests that create listings directly.
export { OFFER_COLUMNS, insertListing, listingRef, propertyIdOf, separateListingIds, splitListingColumns, updateListing, type ListingRef } from "./services/listingColumns";
// One active lister per property (SPEC §40.1a, OR-0c PR 3): the 409 for every write path.
export { ACTIVE_LISTING_STATUSES, DuplicateOfferError, hasConflictingOffer, isDuplicateOfferViolation, listerKeyOf } from "./services/offerRules";
export { checkListingContract, contractProblems, type ListingContractReport } from "./services/listingContract";
// Administration (milestone 7g): contact numbers, basic counts, the address-value probe and the audit scopes.
export * from "./services/listingAdminService";
export { listingsListingCounts, listingQueueCounts } from "./services/listingCounts";
// Organization members (milestone 7h): the listings follow membership changes (domain event handlers).
export { onOrganizationMemberAdded, onOrganizationMemberRemoved } from "./services/organizationListings";
// The match check (SPEC §40.1a, OR-0c PR 6): one match function, the check at every trigger point, the links.
export {
  findPropertyMatches,
  matchCheckEnabled,
  otherListerMatches,
  runMatchCheck,
  type MatchBasis,
  type MatchKind,
  type MatchTrigger,
  type PropertyMatch,
} from "./services/matchService";
export { linkSameListerListing, PropertyLinkError } from "./services/propertyLink";
