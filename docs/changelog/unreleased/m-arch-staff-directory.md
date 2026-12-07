## M-arch 5b-(b): the StaffDirectory port (2026-12-07)

Internal; no behaviour change.

- **New** `server/kernel/ports.ts`: the `StaffDirectory` port (six read-only methods: `isActiveSupervisor`, `workContact`, `assignable`, `canTake`, `findAssignee`, `availability`; the target is a listing or an agent application) with `registerStaffDirectory` / `staffDirectory()`. An unregistered port throws at first use. Registered once in `createServer`, in the DB test setup (`server/db/test/registerStaffDirectory.ts`) and in the seed. The registry is kept on `globalThis` so the production bundle and Vite's dev module graph share it.
- Moderation implements it (`server/modules/moderation/services/staffDirectory.ts`, a thin adapter). The supervisor SQL itself stays in the kernel's `scopeService` for now; it moves in a follow-up with the owners' read builders.
- Callers now go through the port: `getStaffAccess` (back-office gates), listings (public work contact, the wizard's supervisor list), organizations (agent applications), identity's dev quick login.
- `whereListingInScope` and `isOwnListing` moved to the listings module (no kernel code used them).
- `check:architecture`: table-ownership 163 → 160 (kernel 33 → 32, listings 22 → 20; others unchanged).
- Tests: unit tests of the registry and of `getStaffAccess` through the port; a DB test that each port method answers like the function it routes to, for listings and for applications.
