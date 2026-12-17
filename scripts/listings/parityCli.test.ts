import { existsSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ListingContractReport } from "../../server/modules/listings";
import { formatParity, parseParityArgs } from "./parityCli";

const report = (over: Partial<ListingContractReport> = {}): ListingContractReport => ({
  check: "listings_contract",
  properties: 3,
  listings: 3,
  tables: ["price_history", "property_images"],
  rows: [],
  listingMismatches: 0,
  listingIds: [],
  schema: [],
  ok: true,
  ...over,
});

describe("npm run listings:parity, the contract check (OR-0c PR 4, SPEC §40.1a)", () => {
  it("reads --json and --limit, and refuses anything else", () => {
    expect(parseParityArgs([])).toEqual({ json: false, limit: 100 });
    expect(parseParityArgs(["--json", "--limit", "5"])).toEqual({ json: true, limit: 5 });
    expect(() => parseParityArgs(["--limit", "-1"])).toThrow(/whole number/);
    expect(() => parseParityArgs(["--fix"])).toThrow(/Unknown option: --fix/);
  });

  it("prints OK, or PROBLEMS with one line per problem", () => {
    expect(formatParity(report(), false)).toBe("listings contract OK: 3 properties, 3 listings, 0 listing/property problems; listing_id checked on 2 tables");
    const bad = report({
      ok: false,
      properties: 4,
      schema: ["properties_offer_frozen trigger is disabled"],
      rows: [
        { id: 1000004, problem: "missing_listing", columns: [] },
        { id: 1000002, problem: "offer_written", columns: ["price", "status"] },
        { id: 7, problem: "orphan_listing", columns: [] },
      ],
      listingMismatches: 5,
      listingIds: [{ table: "price_history", rows: 2 }],
    });
    expect(formatParity(bad, false).split("\n")).toEqual([
      "listings contract PROBLEMS: 4 properties, 3 listings, 5 listing/property problems; listing_id checked on 2 tables",
      "  properties_offer_frozen trigger is disabled",
      "  property 1000004 has no listing",
      "  property 1000002 has offer values in price, status",
      "  listing 7 has no property",
      "  … and 1 more",
      "  price_history: 2 rows with a missing listing_id or one of another property",
    ]);
    // The staging status file keeps the fields the System status card reads (deploy/parity.sh COUNTS).
    const json = JSON.parse(formatParity(bad, true, new Date("2026-12-16T00:00:00Z")));
    expect(json).toMatchObject({ checkedAt: "2026-12-16T00:00:00.000Z", check: "listings_contract", ok: false, properties: 4, listings: 3, listingMismatches: 5 });
    expect(json.tables).toHaveLength(2);
    expect(json.listingIds).toEqual([{ table: "price_history", rows: 2 }]);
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
    expect(JSON.parse(read("package.json")).scripts["listings:contract"]).toBe("tsx scripts/listings-parity.ts");
  });
});
