## M-arch 5b-(b): the StaffDirectory port (2026-12-07)

Internal; no behaviour change.

- **New** `server/kernel/ports.ts`: the `StaffDirectory` port (six read-only methods: `isActiveSupervisor`, `workContact`, `assignable`, `canTake`, `findAssignee`, `availability`) with `registerStaffDirectory` / `staffDirectory()`; an unregistered port throws at first use. Registered once in `createServer`, in the DB test setup (`server/db/test/registerStaffDirectory.ts`) and in the seed.
- Moderation implements it (`server/modules/moderation/services/staffDirectory.ts`): the supervisor SQL (assignee choice, tie-breaks, availability, application assignees) moved out of the kernel's `scopeService` unchanged. Area scope helpers stay in the kernel.
- Callers now use the port: `getStaffAccess` (back-office gates), listings (public work contact, the wizard's supervisor list), organizations (agent applications), identity's dev quick login.
- `whereListingInScope` and `isOwnListing` moved to the listings module (no kernel code used them).
- `check:architecture`: table-ownership 163 → 157; kernel 33 → 11, listings 22 → 20, moderation 63 → 81 (the moved SQL's reads of other modules' tables now count in moderation).
- Tests: unit tests of the registry and of `getStaffAccess` through the port; a DB test that every port method answers like the moderation function it wraps, for listings and for applications.
