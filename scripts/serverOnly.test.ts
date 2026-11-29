import { describe, expect, it } from "vitest";
import { findServerOnlyModules, SERVER_ONLY_IMPORT_REGEX } from "./serverOnly";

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
