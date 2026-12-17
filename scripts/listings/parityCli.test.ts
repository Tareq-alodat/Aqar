import { existsSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ListingParityReport } from "../../server/modules/listings";
import { formatParity, parseParityArgs } from "./parityCli";

const report = (over: Partial<ListingParityReport> = {}): ListingParityReport => ({
  properties: 3,
  listings: 3,
  tables: ["price_history", "property_images"],
  rows: [],
  listingMismatches: 0,
  listingIds: [],
  ok: true,
  ...over,
});

describe("npm run listings:parity (OR-0a, SPEC §40.1a)", () => {
  it("reads --json and --limit, and refuses anything else", () => {
    expect(parseParityArgs([])).toEqual({ json: false, limit: 100 });
    expect(parseParityArgs(["--json", "--limit", "5"])).toEqual({ json: true, limit: 5 });
    expect(() => parseParityArgs(["--limit", "-1"])).toThrow(/whole number/);
    expect(() => parseParityArgs(["--fix"])).toThrow(/Unknown option: --fix/);
  });

  it("prints OK, or MISMATCH with one line per problem", () => {
    expect(formatParity(report(), false)).toBe("listings parity OK: 3 properties, 3 listings, 0 listing rows differ; listing_id checked on 2 tables");
    const bad = report({
      ok: false,
      properties: 4,
      rows: [
        { id: 4, problem: "missing_listing", columns: [] },
        { id: 2, problem: "columns", columns: ["organization_id", "owner_id"] },
      ],
      listingMismatches: 3,
      listingIds: [{ table: "price_history", rows: 2 }],
    });
    expect(formatParity(bad, false).split("\n")).toEqual([
      "listings parity MISMATCH: 4 properties, 3 listings, 3 listing rows differ; listing_id checked on 2 tables",
      "  property 4 has no listing",
      "  listing 2 differs in organization_id, owner_id",
      "  … and 1 more listings",
      "  price_history: 2 rows with listing_id ≠ property_id",
    ]);
    const json = JSON.parse(formatParity(bad, true, new Date("2026-12-16T00:00:00Z")));
    expect(json).toMatchObject({ checkedAt: "2026-12-16T00:00:00.000Z", ok: false, listingMismatches: 3 });
  });
});

describe("the staging parity run (docs/deploy/staging.md)", () => {
  const read = (f: string) => readFileSync(f, "utf8");
  it("has an executable script that fails on a mismatch, an hourly timer, and both are installed", () => {
    expect(statSync("deploy/parity.sh").mode & 0o111).not.toBe(0);
    const script = read("deploy/parity.sh");
    expect(script).toContain("npm run --silent listings:parity -- --json");
    expect(script).toMatch(/ERROR MISMATCH[\s\S]*exit 1/);
    expect(read("deploy/systemd/aqar-parity.service")).toContain("ExecStart=@APP_DIR@/bin/parity.sh");
    expect(read("deploy/systemd/aqar-parity.timer")).toContain("OnCalendar=hourly");
    expect(read("deploy/setup-server.sh")).toContain("aqar-parity.timer");
    expect(read("deploy/deploy.sh")).toContain("enable --now aqar-parity.timer");
    expect(existsSync("scripts/listings-parity.ts")).toBe(true);
    expect(JSON.parse(read("package.json")).scripts["listings:parity"]).toBe("tsx scripts/listings-parity.ts");
  });
});
