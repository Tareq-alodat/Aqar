import { tmpdir } from "node:os";
import path from "node:path";
import "dotenv/config";
import { defineConfig, devices } from "@playwright/test";
import { e2eDatabaseUrl } from "./e2e/database";

/**
 * Core journeys (docs/architecture/modules.md §6.1): `npm run test:e2e`. Its own database (aqar_e2e_test,
 * created from DATABASE_URL_TEST's server, migrated and seeded with the test seed) and its own dev server
 * on port 3299 with the dev quick login (localhost only). Needs Docker PostGIS and no running `npm run dev`
 * (Vite's HMR port). Chromium only.
 */
const PORT = Number(process.env.E2E_PORT ?? 3299);
const BASE = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "e2e",
  // The journeys share one database and build on each other (a submitted listing is then approved).
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]] : "list",
  use: { baseURL: BASE, trace: "retain-on-failure", viewport: { width: 1366, height: 820 }, locale: "en-US" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 820 } } }],
  webServer: {
    command: "npx tsx e2e/prepare.ts && node --import tsx server/index.ts",
    url: `${BASE}/api/v1/health`,
    timeout: 240_000,
    reuseExistingServer: false,
    stdout: "ignore",
    // The dev server's log (map style warnings, tile errors) only when asked: E2E_SERVER_LOG=1.
    stderr: process.env.E2E_SERVER_LOG ? "pipe" : "ignore",
    env: {
      NODE_ENV: "development",
      APP_ENV: "development",
      PORT: String(PORT),
      PUBLIC_BASE_URL: BASE,
      DATABASE_URL: e2eDatabaseUrl(),
      DEV_QUICK_LOGIN: "true",
      UPLOAD_DIR: path.join(tmpdir(), "aqar-e2e-uploads"),
      PRIVATE_UPLOAD_DIR: path.join(tmpdir(), "aqar-e2e-private"),
      // The listing-intake steps (SPEC §7, flag `listing_intake`) are on by their development default, so the journeys
      // walk all eight steps.
      SEED_PHOTOS: "placeholder",
    },
  },
});
