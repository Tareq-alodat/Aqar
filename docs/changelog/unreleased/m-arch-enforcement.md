## M-arch enforcement: the architecture check fails on any new violation (2026-12-07)

Internal; no runtime change.

- **`check:architecture` is an allow-list check.** `docs/architecture/violations.json` now lists each known violation by identity (import edge, file + table use with its count, module cycle) next to the per-module counts. The check exits 1 on any violation outside the list, on any count above it, and on a test file in no module's list. Fixing one violation can no longer make room for a new one at the same count; a cycle that grows by a module is a new violation.
- Deep imports and module cycles are hard errors against the allow-list; a new kernel → module import or server → app import always fails; a new table-ownership site fails the check (the ESLint rule stays a warning on the existing sites). `--update` refuses to add anything.
- **New** `npm run check:architecture:bites` (`scripts/architecture/bite.ts`): writes a bad temporary file for each rule, expects the check to fail, removes the files. CI runs it after `check:architecture` (`.github/workflows/ci.yml`, which already ran the check on every PR). Unit tests in `scripts/architecture/check.test.ts` cover the allow-list.
- `modules.md` §5 gets the CI description and "how to lower a count"; §5.1 lists the ten follow-up PRs to reach zero (table-ownership 160 by owner, the cycle, the 2 deep imports) and delete `violations.json`. None is done here.
- Counts are unchanged: deep-import 2, kernel-imports-module 0, server-imports-app 0, table-ownership 160, module-cycle 1.
