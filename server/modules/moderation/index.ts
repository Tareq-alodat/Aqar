/**
 * Moderation & supervisors module — server entry (SPEC §3, §9, §22; docs/architecture/modules.md §1.6). Review
 * queues and decisions, assignment on submit, supervisor accounts and scopes, availability (leave, workload cap,
 * the overdue job), staff edits and price proposals, the country settings screen. Other modules and the
 * composition root import this module only from here.
 */
export { backofficeRouter, type BackofficeDeps } from "./api";
export { AssignmentError, onListingSubmitted } from "./services/assignmentService";
export { startAvailabilityScheduler } from "./services/availabilityService";
export { moderationStaffDirectory } from "./services/staffDirectory";
export { STAFF_ACTION_STATUSES, STAFF_EDIT_STATUSES, staffBlock, type StaffBlock } from "./services/staffAccess";
export { StaffEditError, decideProposal, getProposalForLister } from "./services/staffEditService";
export { supervisorReadinessCheck } from "./services/supervisorService";
