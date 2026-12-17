import { tmpdir } from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";
import { testProjects } from "./scripts/architecture/moduleMap";

// Integration tests against a real PostGIS database (DATABASE_URL_TEST).
// `npm test` excludes these; run them with `npm run test:db`.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  // Compile-time flags (app/buildFlags.d.ts), as in development.
  define: { __QUICK_LOGIN_PANEL__: "true" },
  test: {
    // The files are listed per project below (an `include` here would be merged into every project).
    exclude: ["node_modules", "build", ".claude/**"],
    environment: "node",
    globalSetup: ["./server/db/test/globalSetup.ts"],
    // A query sent on a busy connection (pg's "already executing a query" warning) fails the test.
    setupFiles: ["./server/db/test/failOnConcurrentQueries.ts", "./server/db/test/registerWiring.ts", "./server/db/test/checkListingContract.ts"],
    // Private documents written by the tests (and the test seed) never land in the dev folder.
    env: { PRIVATE_UPLOAD_DIR: path.join(tmpdir(), "aqar-test-private-uploads") },
    // One database, so files run one at a time — across projects too (one worker). `TEST_MAX_WORKERS` (opt-in,
    // `npm run test:db:lowmem`) can only lower it further on a machine short of memory; CI keeps the default.
    fileParallelism: false,
    maxWorkers: Math.min(1, Number(process.env.TEST_MAX_WORKERS) || 1),
    // One project per module (docs/architecture/modules.md §6.2): `npm run test:db -- --project listings`.
    projects: testProjects("db").map((p) => ({ extends: true, test: { name: p.name, include: p.include } })),
    testTimeout: 60_000,
    hookTimeout: 180_000,
  },
});
