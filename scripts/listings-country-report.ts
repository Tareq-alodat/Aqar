/**
 * Listings whose country does not match their pin (SPEC §7; scripts/listings/countryReport.ts). Read-only.
 *
 *   npm run listings:country-report                 (a summary and up to 20 examples)
 *   npm run listings:country-report -- --json       (one JSON line)
 *   npm run listings:country-report -- --limit 100  (more examples)
 *
 * Exit code 0 (it only reports), 2 on an error. Uses DATABASE_URL.
 */
import "dotenv/config";
import { getDb } from "../server/kernel";
import { formatCountryReport, listingCountryReport } from "./listings/countryReport";

const args = process.argv.slice(2);
const at = args.indexOf("--limit");
const limit = at >= 0 ? Math.max(0, Number(args[at + 1]) || 0) : 20;
const db = getDb();
let code = 2;
try {
  const report = await listingCountryReport(db, limit);
  console.log(args.includes("--json") ? JSON.stringify(report) : formatCountryReport(report));
  code = 0;
} catch (error) {
  console.error(`listings country report ERROR: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await db.destroy();
}
process.exit(code);
