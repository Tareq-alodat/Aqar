import type { Knex } from "knex";
import { checkListingContract, contractProblems, type ListingContractReport } from "../../server/modules/listings";

/**
 * The listings contract check's command line (`npm run listings:parity`, alias `listings:contract`; SPEC §40.1a,
 * OR-0c PR 4): prints the report and returns the exit code — 0 when the listing/property split holds, 1 on any
 * problem. With `--json` it prints one JSON line (for logs and the staging timer, whose status file keeps the
 * fields the "System status" card reads); `--limit <n>` caps the listed rows (default 100). Read-only. The script
 * keeps its OR-0a name so the staging timer and its status file need no change.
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

export function formatParity(report: ListingContractReport, json: boolean, now = new Date()): string {
  if (json) return JSON.stringify({ checkedAt: now.toISOString(), ...report });
  const head = `listings contract ${report.ok ? "OK" : "PROBLEMS"}: ${report.properties} properties, ${report.listings} listings, ${report.listingMismatches} listing/property problems; listing_id checked on ${report.tables.length} tables`;
  return [head, ...contractProblems(report).map((l) => `  ${l}`)].join("\n");
}

export async function runParity(db: Knex, argv: string[], out: (line: string) => void = console.log): Promise<number> {
  const args = parseParityArgs(argv);
  const report = await checkListingContract(db, { limit: args.limit });
  out(formatParity(report, args.json));
  return report.ok ? 0 : 1;
}
