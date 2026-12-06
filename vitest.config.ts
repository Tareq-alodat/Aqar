import { defineConfig } from "vitest/config";
import { testProjects } from "./scripts/architecture/moduleMap";

// Separate from vite.config.ts so the React Router plugin is not loaded in tests.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  // Compile-time flags (app/buildFlags.d.ts), as in development.
  define: { __QUICK_LOGIN_PANEL__: "true" },
  test: {
    // Unit tests only (*.test.ts); *.db.test.ts need a database: `npm run test:db` (vitest.db.config.ts).
    // The files are listed per project below (an `include` here would be merged into every project).
    // .claude/ holds Claude Code worktrees (other checkouts with their own node_modules).
    exclude: ["node_modules", "build", ".claude/**", "**/*.db.test.ts"],
    // Opt-in limit for a machine short of memory (`npm run test:lowmem`); unset = Vitest's default (CI).
    ...(process.env.TEST_MAX_WORKERS ? { maxWorkers: Number(process.env.TEST_MAX_WORKERS) } : {}),
    environment: "node",
    // One project per module (docs/architecture/modules.md §6.2): `npm test -- --project listings`.
    // Every test file is in exactly one project (checked by npm run check:architecture).
    projects: testProjects("unit").map((p) => ({ extends: true, test: { name: p.name, include: p.include } })),
  },
});
