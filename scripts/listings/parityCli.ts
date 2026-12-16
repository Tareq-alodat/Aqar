import type { Knex } from "knex";
import { checkListingParity, parityProblems, type ListingParityReport } from "../../server/modules/listings";

/**
 * The parity check's command line (`npm run listings:parity`, SPEC §40.1a): prints the report and returns the
 * exit code — 0 when properties and listings agree, 1 on any mismatch. With `--json` it prints one JSON line
 * (for logs and the staging timer); `--limit <n>` caps the listed rows (default 100). Read-only.
 */
export interface ParityArgs {
  json: boolean;
  limit: number;
}

export function parseParityArgs(argv: string[]): ParityArgs {
  const at = argv.indexOf("--limit");
  const limit = at >= 0 ? Number(argv[at + 1]) : 100;
  if (!Number.isInteger(limit) || limit < 0) throw new Error("--limit takes a whole number ≥ 0");
  const unknown = argv.filter((a, i) => a.startsWith("--") && !["--json", "--limit"].includes(a) && argv[i - 1] !== "--limit");
  if (unknown.length) throw new Error(`Unknown option: ${unknown.join(" ")}`);
  return { json: argv.includes("--json"), limit };
}

export function formatParity(report: ListingParityReport, json: boolean, now = new Date()): string {
  if (json) return JSON.stringify({ checkedAt: now.toISOString(), ...report });
  const head = `listings parity ${report.ok ? "OK" : "MISMATCH"}: ${report.properties} properties, ${report.listings} listings, ${report.listingMismatches} listing rows differ; listing_id checked on ${report.tables.length} tables`;
  return [head, ...parityProblems(report).map((l) => `  ${l}`)].join("\n");
}

export async function runParity(db: Knex, argv: string[], out: (line: string) => void = console.log): Promise<number> {
  const args = parseParityArgs(argv);
  const report = await checkListingParity(db, { limit: args.limit });
  out(formatParity(report, args.json));
  return report.ok ? 0 : 1;
}
