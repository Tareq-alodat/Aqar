import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { mkdirSync, writeFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";
import { OPTIMIZE_DEPS_EXCLUDE, OPTIMIZE_DEPS_INCLUDE, serverOnlyGuard } from "./scripts/serverOnly.ts";

/**
 * Build modes: `npm run build` (mode production) and `npm run build:staging` (mode staging). They differ only
 * in the dev quick-login panel (`__QUICK_LOGIN_PANEL__`, on in development and staging) and are never mixed
 * up: each build writes build/build-mode.json, the server refuses a build that doesn't match APP_ENV, and
 * check:client accepts only a production build.
 */
const BUILD_MODES = ["production", "staging"] as const;

function buildModeMarker(mode: string): Plugin {
  return {
    name: "aqar-build-mode",
    apply: "build",
    closeBundle() {
      mkdirSync("build", { recursive: true });
      writeFileSync("build/build-mode.json", `${JSON.stringify({ mode })}\n`);
    },
  };
}

// The SSR build is React Router's default server build (build/server/index.js
// exports the ServerBuild); server/app/createServer.ts wraps it in the Express handler.
export default defineConfig(({ command, mode }) => {
  if (command === "build" && !(BUILD_MODES as readonly string[]).includes(mode)) throw new Error(`Unknown build mode "${mode}" (production or staging).`);
  return {
  resolve: { tsconfigPaths: true },
  define: { __QUICK_LOGIN_PANEL__: JSON.stringify(mode !== "production") },
  build: {
    // MapLibre GL is ~1.2 MB (≈320 kB gzipped) in its own chunk, loaded only when the map renders.
    chunkSizeWarningLimit: 1300,
  },
  // Client dep optimizer (scripts/serverOnly.ts): never pre-bundle server-only packages the browser
  // doesn't import; pre-bundle late-discovered client packages up front. Checked by check:dev-hydration.
  optimizeDeps: { exclude: OPTIMIZE_DEPS_EXCLUDE, include: OPTIMIZE_DEPS_INCLUDE },
  plugins: [tailwindcss(), reactRouter(), serverOnlyGuard(), buildModeMarker(mode)],
  };
});
