## M-arch 0a — tooling: architecture check, core journeys, test projects, snapshots (2026-12-05)

`docs/architecture/modules.md` §5–§8 (the approved decisions recorded in §8). No file moves, no behaviour change: the before/after snapshot is identical (18/18).

- **Module map** `scripts/architecture/moduleMap.ts`: file → module (today's paths), entries, table owners and each module's tests. One source for the check, the lint rule and the vitest projects.
- **`npm run check:architecture`:** dependency-cruiser resolves imports, and our own rules count per module:
  - deep imports, kernel → module, server → app files, foreign tables, module cycles;
  - the counts are compared with `docs/architecture/violations.json` and may only go down (`--update` refuses to raise them);
  - every test file must be in exactly one module's list.
  - Baseline: deep-import 471, kernel-imports-module 18, server-imports-app 89, table-ownership 178, module-cycle 1. It runs in CI.
- **ESLint `aqar/table-ownership`:** a warning on another module's table names in Knex calls and SQL (178 today). Same scanner as the check.
- **Vitest projects per module:** `npm test -- --project <module>` and `npm run test:db -- --project <module>`. The DB projects run in one worker, still serial.
- **Core journeys** (`@playwright/test`, `npm run test:e2e`, a new CI job):
  1. map search with pins/list agreement;
  2. the listing page;
  3. the submit wizard to pending;
  4. supervisor approve;
  5. login and the dev quick login;
  6. the back-office queue.

  They use their own seeded database and dev server, and keep a report on failure.
- **Snapshot tool** `scripts/architecture/snapshot.ts`: 18 normalised, hashed API and loader responses, from any checkout, with a comparison table for PR descriptions.
