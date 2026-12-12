import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Neutrality guard (SPEC §14.4, §38.5): there is no featured, promoted, boosted or sponsored listing state, and
 * results are ordered only by the sort the user chose. Fails when such a field appears in the search or listing
 * DTOs (server services and the map types), or when one is used to order results.
 */
const ROOT = path.resolve(import.meta.dirname, "../../..");
const FILES = ["server/modules/search/services/searchService.ts", "server/modules/listings/services/listingService.ts", "app/modules/search/components/types.ts"];
const FORBIDDEN = /(?:is_?)?(?:featured|promoted|boosted|sponsored)/i;

/** Source without comments, so the rule can be explained in them. */
const code = (file: string) =>
  readFileSync(path.join(ROOT, file), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");

describe("no paid or staff prominence in search and listing data", () => {
  it.each(FILES)("%s has no featured/promoted/boosted/sponsored field", (file) => {
    // Field names in types and object literals (`name:` / `name?:`) and selected columns ("p.name").
    const fields = [...code(file).matchAll(/["'`]?(?:p\.)?([A-Za-z_][\w]*)["'`]?\s*\??:/g)].map((m) => m[1]!);
    const columns = [...code(file).matchAll(/["'`]p\.([A-Za-z_]\w*)["'`]/g)].map((m) => m[1]!);
    expect([...fields, ...columns].filter((n) => FORBIDDEN.test(n))).toEqual([]);
  });

  it.each(["server/modules/search/services/searchService.ts", "server/modules/listings/services/listingService.ts"])("%s never orders by such a column", (file) => {
    const orderings = [...code(file).matchAll(/orderBy(?:Raw)?\(([\s\S]*?)\)\s*[;.\n]/g)].map((m) => m[1]!);
    const columns = [...code(file).matchAll(/column:\s*["'`]([^"'`]+)["'`]/g)].map((m) => m[1]!);
    expect([...orderings, ...columns].filter((o) => FORBIDDEN.test(o))).toEqual([]);
  });

  it("the check itself catches a featured field and ordering", () => {
    expect(FORBIDDEN.test("is_featured")).toBe(true);
    expect(FORBIDDEN.test("isPromoted")).toBe(true);
    expect(FORBIDDEN.test("boosted_until")).toBe(true);
    expect(FORBIDDEN.test("sponsoredRank")).toBe(true);
    expect(FORBIDDEN.test("published_at")).toBe(false);
  });
});

/**
 * Listing intake (SPEC §7, §37.3a): `lister_type` (developer / owner / broker) is operational only. It never reaches
 * search ranking or ordering, the public listing data, or any price computation (the intelligence module), and it
 * stays out of the future `rank_inputs_v` (SPEC §40). Fails when the column or its field name appears there.
 */
describe("the lister type stays out of ranking, public data and pricing", () => {
  const listFiles = (dir: string): string[] =>
    readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? listFiles(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : [],
    );
  const guarded = [...FILES, ...listFiles("server/modules/search"), ...listFiles("server/modules/intelligence"), ...listFiles("app/modules/intelligence")];
  const LISTER_TYPE = /lister_?type/i;

  it.each([...new Set(guarded)])("%s does not read the lister type", (file) => {
    expect(LISTER_TYPE.test(code(file))).toBe(false);
  });

  it("the check itself catches both spellings", () => {
    expect(LISTER_TYPE.test("p.lister_type")).toBe(true);
    expect(LISTER_TYPE.test("listerType")).toBe(true);
    expect(LISTER_TYPE.test("lister_id")).toBe(false);
  });
});
