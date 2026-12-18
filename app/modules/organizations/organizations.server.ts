/** Organizations and their members, server side of the pages (SPEC §3.1, milestone 7h): the same services as `/api/v1/backoffice/organizations` and `/api/v1/my/organization`. */
export {
  addMember,
  addOrganizationCountry,
  organizationCountryDetail,
  removeOrganizationCountry,
  type OrganizationCountries,
  getMyOrganization,
  getOrganization,
  listOrganizations,
  memberCandidates,
  OrganizationError,
  removeMember,
  type MemberCandidate,
  type MyOrganization,
  type OrganizationDetail,
  type OrganizationListItem,
} from "../../../server/modules/organizations";
