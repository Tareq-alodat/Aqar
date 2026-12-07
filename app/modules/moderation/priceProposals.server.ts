/**
 * Price proposals for listers (SPEC §9, milestone 7d): the page reaches `server/` only through this
 * `.server` module (lint rule + build guard, `scripts/serverOnly.ts`).
 */
export { decideProposal, getProposalForLister, StaffEditError } from "../../../server/modules/moderation/services/staffEditService";
