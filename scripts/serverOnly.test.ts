import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  BROWSER_DEPENDENCY_PACKAGES,
  findServerOnlyModules,
  OPTIMIZE_DEPS_EXCLUDE,
  SERVER_ONLY_IMPORT_REGEX,
  SERVER_ONLY_PACKAGES,
} from "./serverOnly";

describe("findServerOnlyModules", () => {
  const root = "C:/repo";
  it("flags server/ modules, .server modules and server-only packages", () => {
    expect(
      findServerOnlyModules(
        [
          "C:/repo/server/services/tokenService.ts",
          "C:\\repo\\server\\env.ts",
          "c:/repo/server/db/knex.ts?v=1",
          "C:/repo/app/utils/auth.server.ts",
          "C:/repo/node_modules/jose/dist/webapi/index.js",
          "C:/repo/node_modules/pg/lib/client.js",
          "\0C:/repo/node_modules/sharp/lib/index.js?commonjs-proxy",
        ],
        root,
      ),
    ).toHaveLength(7);
  });

  it("works with POSIX roots and ids", () => {
    expect(
      findServerOnlyModules(
        ["/home/ci/aqar/server/env.ts", "/home/ci/aqar/app/routes/map.tsx", "/home/ci/aqar/node_modules/knex/lib/index.js", "/home/ci/aqar/app/server-names.ts"],
        "/home/ci/aqar/",
      ),
    ).toEqual(["/home/ci/aqar/server/env.ts", "/home/ci/aqar/node_modules/knex/lib/index.js"]);
  });

  it("leaves client code alone", () => {
    expect(
      findServerOnlyModules(
        [
          "C:/repo/app/routes/map.tsx",
          "C:/repo/app/shared/schemas/server-names.ts",
          "C:/repo/app/components/serverless.tsx",
          "C:/repo/node_modules/react-router/dist/index.js",
          "C:/repo/node_modules/pg-something-else/index.js",
          "C:/repo/node_modules/zod/index.js",
          "\0vite/preload-helper.js",
        ],
        root,
      ),
    ).toEqual([]);
  });
});

describe("SERVER_ONLY_IMPORT_REGEX", () => {
  const re = new RegExp(SERVER_ONLY_IMPORT_REGEX);
  it("matches the packages and their subpaths only", () => {
    for (const s of ["jose", "sharp", "knex", "pg", "pg/lib/client", "dotenv/config", "@react-router/node", "cookie"]) expect(re.test(s), s).toBe(true);
    for (const s of ["react-router", "pg-format-x", "cookies-client", "zod", "~/utils/auth.server", "lucide-react"]) expect(re.test(s), s).toBe(false);
  });
});

describe("dev optimizer lists", () => {
  const root = path.resolve(import.meta.dirname, "..");
  const pkgJson = (dir: string) => JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as { dependencies?: Record<string, string> };
  const dirOf = (name: string, from: string) => {
    // Walk up from the resolved entry to the package root (packages may not export ./package.json).
    let dir = path.dirname(createRequire(path.join(from, "package.json")).resolve(name));
    while (!(dir.endsWith(`node_modules${path.sep}${name.replace("/", path.sep)}`))) {
      const up = path.dirname(dir);
      if (up === dir) throw new Error(`no package root for ${name}`);
      dir = up;
    }
    return dir;
  };

  it("excludes every server-only package except those a client dependency imports", () => {
    expect([...OPTIMIZE_DEPS_EXCLUDE, ...BROWSER_DEPENDENCY_PACKAGES].sort()).toEqual([...SERVER_ONLY_PACKAGES].sort());
    expect(OPTIMIZE_DEPS_EXCLUDE).not.toContain("cookie");
  });

  it("no client dependency (transitively) depends on a package excluded from pre-bundling", () => {
    const serverOnly = new Set<string>(SERVER_ONLY_PACKAGES);
    const excluded = new Set(OPTIMIZE_DEPS_EXCLUDE);
    const clientRoots = Object.keys(pkgJson(root).dependencies ?? {}).filter((d) => !serverOnly.has(d) && !d.startsWith("@fontsource/"));
    const offenders: string[] = [];
    const seen = new Set<string>();
    const walk = (name: string, from: string, chain: string[]) => {
      let dir: string;
      try {
        dir = dirOf(name, from);
      } catch {
        return; // optional or platform-specific dependency not installed
      }
      if (seen.has(dir)) return;
      seen.add(dir);
      for (const dep of Object.keys(pkgJson(dir).dependencies ?? {})) {
        if (excluded.has(dep)) offenders.push([...chain, name, dep].join(" → "));
        else walk(dep, dir, [...chain, name]);
      }
    };
    for (const name of clientRoots) walk(name, root, []);
    expect(offenders).toEqual([]);
  });
});
