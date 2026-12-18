/**
 * Risk & compliance module — server entry (SPEC §31; docs/architecture/modules.md §1.8): listing risk flags. It owns
 * `listing_risk_flags` and imports only the kernel; the modules that own the facts call it inside their own
 * transactions. Later: the price flags of 12b, image duplicates (14), the AML/CFT side (11, 11b).
 */
export {
  CHECKED_FLAG_TYPES,
  decideDuplicateMatchFlag,
  decideFlag,
  dismissedMatchIds,
  hasOpenDuplicateMatch,
  listingFlags,
  openFlagsByListing,
  openFlagsOf,
  raiseDuplicateMatchFlag,
  raiseStaffFlag,
  resolveOpenFlags,
  RiskFlagError,
  sameDetails,
  syncAutoFlags,
  whereOpenFlag,
  type CheckedFlagType,
  type DesiredFlag,
} from "./services/riskFlagService";
