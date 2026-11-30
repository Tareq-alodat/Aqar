import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { OPTIMIZE_DEPS_EXCLUDE, OPTIMIZE_DEPS_INCLUDE, serverOnlyGuard } from "./scripts/serverOnly.ts";

// The SSR build is React Router's default server build (build/server/index.js
// exports the ServerBuild); server/createServer.ts wraps it in the Express handler.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  build: {
    // MapLibre GL is ~1.2 MB (≈320 kB gzipped) in its own chunk, loaded only when the map renders.
    chunkSizeWarningLimit: 1300,
  },
  // Client dep optimizer (scripts/serverOnly.ts): never pre-bundle server-only packages the browser
  // doesn't import; pre-bundle late-discovered client packages up front. Checked by check:dev-hydration.
  optimizeDeps: { exclude: OPTIMIZE_DEPS_EXCLUDE, include: OPTIMIZE_DEPS_INCLUDE },
  plugins: [tailwindcss(), reactRouter(), serverOnlyGuard()],
});
