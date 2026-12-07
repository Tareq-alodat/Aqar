import {
  canBeAssigned,
  canTakeApplication,
  findAreaAssignee,
  findAssignee,
  listApplicationAssignees,
  listAssignable,
  supervisorAvailability,
  supervisorWorkContact,
  type StaffDirectory,
} from "../../../kernel";

/**
 * Moderation's implementation of the kernel's `StaffDirectory` port (server/kernel/ports.ts; docs/architecture/
 * modules.md §3.3), registered in the composition root. The supervisor SQL still lives in the kernel's scope
 * service and these methods only route to it (listing or application target); moving that SQL into this module
 * waits for the owners' read builders for the tables it joins (areas, users, listings, applications).
 * `isActiveSupervisor` is moderation's own query.
 */
export const moderationStaffDirectory: StaffDirectory = {
  async isActiveSupervisor(db, userId) {
    const profile = await db("supervisor_profiles").where({ user_id: userId, is_active: true }).first("user_id");
    return Boolean(profile);
  },
  workContact: (db, supervisorId) => supervisorWorkContact(db, supervisorId),
  assignable: (db, target) => (target.kind === "listing" ? listAssignable(db, target) : listApplicationAssignees(db, target.adminAreaId, target.applicantId)),
  canTake: (db, supervisorId, target) =>
    target.kind === "listing" ? canBeAssigned(db, supervisorId, target) : canTakeApplication(db, supervisorId, target.adminAreaId, target.applicantId),
  findAssignee: (db, target, exclude = []) =>
    target.kind === "listing" ? findAssignee(db, target, exclude) : findAreaAssignee(db, target.adminAreaId, target.applicantId, exclude),
  availability: (db, supervisorId) => supervisorAvailability(db, supervisorId),
};
