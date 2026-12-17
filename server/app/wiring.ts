import { registerAddressValueProbe, registerAuditScope, registerEventHandler, registerListingCounts, registerReadinessCheck, registerStaffDirectory, registerUserDirectory } from "../kernel";
import { dealsReadinessChecks } from "../modules/deals";
import { geoReadinessChecks } from "../modules/geo";
import { identityUserDirectory } from "../modules/identity";
import { listingAuditScopes, listingsAddressValueProbe, listingsListingCounts, onOrganizationMemberAdded, onOrganizationMemberRemoved } from "../modules/listings";
import { moderationStaffDirectory, onListingSubmitted, supervisorReadinessCheck } from "../modules/moderation";
import { agentAuditScope } from "../modules/organizations";
import { referenceAuditScopes } from "../modules/intelligence";

/**
 * Everything the kernel needs from the modules, registered once (docs/architecture/modules.md §3.3): the ports
 * (supervisor directory, user directory, address-value probe, listing counts), the domain event handlers, the readiness checks for
 * country activation (SPEC §2.1) and the audit browser's scopes (SPEC §9). Called by `createServer`, the DB test
 * setup and the seed. Registering twice is harmless (same keys are replaced, the same handler is ignored).
 */
export function registerModuleWiring(): void {
  registerStaffDirectory(moderationStaffDirectory);
  registerUserDirectory(identityUserDirectory);
  registerAddressValueProbe(listingsAddressValueProbe);
  registerListingCounts(listingsListingCounts);
  registerEventHandler("listing.submitted", onListingSubmitted);
  registerEventHandler("organization.member_added", onOrganizationMemberAdded);
  registerEventHandler("organization.member_removed", onOrganizationMemberRemoved);
  for (const check of [...geoReadinessChecks, supervisorReadinessCheck, ...dealsReadinessChecks]) registerReadinessCheck(check);
  for (const scope of [...listingAuditScopes, agentAuditScope, ...referenceAuditScopes]) registerAuditScope(scope);
}
