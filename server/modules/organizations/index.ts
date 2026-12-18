/**
 * Organizations & licences module — server entry (SPEC §3, §3.1; docs/architecture/modules.md §1.7). Agent and
 * broker registration, review, office licences and reminders, private documents; organizations and their members
 * from milestone 7h. Other modules and the composition root import this module only from here.
 */
export { agentsRouter, type AgentsApiDeps } from "./api";
export { agentsBackofficeRouter, type AgentsBackofficeDeps } from "./backofficeApi";
export {
  AgentError,
  answerApplication,
  getMyAgentStatus,
  officeAreaOptions,
  submitRegistration,
  submitRenewal,
  type AgentDeps,
  type MyAgentStatus,
  type OfficeAreaGroup,
  type UploadedFile,
} from "./services/agentService";
export {
  agentQueueCounts,
  approveAgentApplication,
  getAgentReview,
  listAgentQueue,
  listCompanyLicenses,
  reassignAgentApplication,
  rejectAgentApplication,
  requestAgentInfo,
  viewApplicationPhone,
  type AgentQueue,
} from "./services/agentReviewService";
export { agentLicense, organizationLicense, organizationLicenses, listingSubmitBlock, runLicenseReminders, type OrganizationLicense } from "./services/licenseService";
export {
  activeMemberIds,
  activeOrganizationId,
  addMember,
  getMyOrganization,
  getOrganization,
  listOrganizations,
  memberCandidates,
  organizationCards,
  OrganizationError,
  removeMember,
  type MemberCandidate,
  type MyOrganization,
  type OrganizationDetail,
  type OrganizationListItem,
} from "./services/membershipService";
export {
  addOrganizationCountry,
  organizationCountries,
  organizationCountryDetail,
  removeOrganizationCountry,
  type OrganizationCountries,
} from "./services/organizationCountries";
export { organizationsBackofficeRouter, type OrganizationsBackofficeDeps } from "./organizationsApi";
export { agentAuditScope } from "./services/agentReviewService";
export { officeCompaniesInScope, type OfficeCompany } from "./services/companyLookup";
