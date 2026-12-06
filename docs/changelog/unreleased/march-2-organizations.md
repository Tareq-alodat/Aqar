## M-arch move 2: organizations & licences (2026-12-07)

No behaviour change (before/after snapshot identical); no table changes (organizations come with milestone 7h).

- **Moved** (codemod, `git mv`): the agents & licences files into `server/modules/organizations/` (services, the applicant router `api.ts`, tests) and `app/modules/organizations/` (routes, components, licence rules, schemas, loader helpers). The module is renamed "organizations" in the module map, the vitest projects and the architecture baseline.
- **Entries:** `server/modules/organizations/index.ts`; `app/modules/organizations/index.ts` (UI), `shared.ts` (isomorphic: licence rules, schemas) and `index.server.ts` (loader helpers). Other modules, the composition root and the seed import only these.
- **Own back-office router:** the registrations and licences routes leave moderation's `backofficeRouter` for `server/modules/organizations/backofficeApi.ts`, mounted at `/api/v1/backoffice` before it, with the same staff gate, `private, no-store`, errors and responses.
- **Kernel:** `idParamSchema`, `reasonSchema`, `reassignSchema`, `issueCodes` (now `app/kernel/shared/schemas/backoffice.ts`) and the `Flag` / `Waiting` badges (back-office UI kit) are shared by both modules; moderation re-exports them.
- **Architecture counts:** organizations deep-import 2 → 0, server-imports-app 6 → 0; also lower for moderation, composition, listings and identity (deep-import 93 → 74, server-imports-app 42 → 32). table-ownership unchanged (178): organizations' reads of users and areas wait for the identity and geo builders.
