import { tmpdir } from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

// Integration tests against a real PostGIS database (DATABASE_URL_TEST).
// `npm test` excludes these; run them with `npm run test:db`.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  // Compile-time flags (app/buildFlags.d.ts), as in development.
  define: { __QUICK_LOGIN_PANEL__: "true" },
  test: {
    include: ["**/*.db.test.ts"],
    exclude: ["node_modules", "build", ".claude/**"],
    environment: "node",
    globalSetup: ["./server/db/test/globalSetup.ts"],
    // Private documents written by the tests (and the test seed) never land in the dev folder.
    env: { PRIVATE_UPLOAD_DIR: path.join(tmpdir(), "aqar-test-private-uploads") },
    // One database, so files run one at a time.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 180_000,
  },
});
