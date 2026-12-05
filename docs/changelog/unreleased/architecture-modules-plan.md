## M-arch plan — modular monolith (2026-12-05)

Docs only; no code moved.

- **New** `docs/architecture/modules.md`:
  - the module map, with today's files, the table owners and the milestones that will add to each module;
  - today's dependency graph (805 internal imports, 508 cross-module) and the breaks that need more than a path change: 18 kernel → module imports, 5 module cycles, and 60 uses of another module's tables in 18 files;
  - the target rules: one entry per module, table ownership with read builders, a kernel that imports no module through ports, in-process domain events, and the client/server guards per module;
  - the folder layout, enforcement (dependency-cruiser and `aqar/table-ownership`, warnings then errors), and tests (6 Playwright core journeys in CI, vitest projects per module);
  - the move plan: two preparatory PRs, then one module per PR, with size and risk.
- **SPEC §15** is rewritten as the module structure, with a link to the plan.
