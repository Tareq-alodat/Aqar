import path from "node:path";
import type { Plugin } from "vite";

/**
 * Server-only code must never reach the browser bundle (CLAUDE.md rules 1–2, 9). One list
 * drives every guard:
 * - ESLint (`eslint.config.ts`): app modules other than `*.server.ts(x)` may not import
 *   `server/`, these packages or `node:` builtins.
 * - Vite (`vite.config.ts`): `optimizeDeps.exclude` for the client (`OPTIMIZE_DEPS_EXCLUDE`: all of
 *   them except `BROWSER_DEPENDENCY_PACKAGES`), so the dev server never pre-bundles them for the browser. React Router's dev CSS crawl walks the SSR import
 *   graph through the client resolver, which otherwise "discovers" them and forces a
 *   full reload ("optimized dependencies changed").
 * - `serverOnlyGuard()`: fails the client build if any `server/` module or one of these
 *   packages ends up in a client chunk.
 * - `scripts/check-client-bundle.ts`: scans the built client files for server markers and
 *   `.env` values (CI, after the build).
 */
export const SERVER_ONLY_PACKAGES = [
  "@anthropic-ai/sdk",
  "@react-router/express",
  "@react-router/node",
  "compression",
  "cookie",
  "cross-env",
  "dotenv",
  "express",
  "isbot",
  "jose",
  "knex",
  "morgan",
  "multer",
  "pg",
  "rate-limiter-flexible",
  "sharp",
  "tsx",
] as const;

/**
 * Server-only for our own code (ESLint, build guard), but imported in the browser by a client
 * dependency, so the dev optimizer must still pre-bundle them. `cookie` is CommonJS and React
 * Router imports it in the browser; excluded from pre-bundling, the map page never hydrated in
 * dev ("does not provide an export named 'parse'"). The production client build tree-shakes it
 * out, and the build guard and `check:client` still fail if it ever ships.
 * `npm run check:dev-hydration` catches a missing entry here.
 */
export const BROWSER_DEPENDENCY_PACKAGES: readonly (typeof SERVER_ONLY_PACKAGES)[number][] = ["cookie"];

/** `optimizeDeps.exclude` for the client: server-only packages nothing in the browser imports. */
export const OPTIMIZE_DEPS_EXCLUDE: string[] = SERVER_ONLY_PACKAGES.filter((p) => !BROWSER_DEPENDENCY_PACKAGES.includes(p));

/**
 * `optimizeDeps.include`: client packages the optimizer would otherwise discover only on the
 * first map visit, which on a cold cache forces a full reload ("optimized dependencies
 * changed", 504 Outdated Optimize Dep). SPEC §18 item 14.
 */
export const OPTIMIZE_DEPS_INCLUDE = ["lucide-react", "zod", "zustand"];

/** Bare imports that resolve to a server-only package (`pg`, `pg/lib/x`, `dotenv/config`…). */
export const SERVER_ONLY_IMPORT_REGEX = `^(${SERVER_ONLY_PACKAGES.map((p) => p.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")).join("|")})(/.*)?$`;

/**
 * Module ids (as Rollup/Vite reports them) that are server-only: anything under
 * `<root>/server/`, a `.server` module, or a file inside one of the packages above. Ids may be
 * absolute (either slash), carry a query, or start with `\0` for virtual modules.
 */
export function findServerOnlyModules(moduleIds: Iterable<string>, root: string): string[] {
  // `root` is absolute (Vite's config.root); only slashes are normalised, so Windows and POSIX ids both work.
  const serverDir = `${root.replace(/\\/g, "/").replace(/\/$/, "")}/server/`.toLowerCase();
  const pkg = new RegExp(`/node_modules/(${SERVER_ONLY_PACKAGES.map((p) => p.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")).join("|")})/`);
  const found: string[] = [];
  for (const raw of moduleIds) {
    const id = raw.replace(/^\0/, "").split("?")[0]!.replace(/\\/g, "/");
    if (id.toLowerCase().startsWith(serverDir) || /\.server\.[cm]?[jt]sx?$/.test(id) || pkg.test(id)) found.push(id);
  }
  return found;
}

/** Vite plugin: the client build fails if a client chunk contains server-only modules. */
export function serverOnlyGuard(): Plugin {
  let root = process.cwd();
  return {
    name: "aqar:server-only-guard",
    apply: "build",
    configResolved(config) {
      root = config.root;
    },
    generateBundle(_options, bundle) {
      if (this.environment.name !== "client") return;
      const offenders = new Map<string, string[]>();
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        const found = findServerOnlyModules(chunk.moduleIds, root);
        if (found.length) offenders.set(chunk.fileName, found);
      }
      if (offenders.size) {
        const lines = [...offenders].map(([file, ids]) => `  ${file}:\n${ids.map((id) => `    ${path.relative(root, id)}`).join("\n")}`);
        this.error(`Server-only code in the client bundle (import it only from loaders/actions via *.server.ts):\n${lines.join("\n")}`);
      }
    },
  };
}
