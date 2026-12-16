/**
 * OR-0a parity check (SPEC §40.1a): compares `properties` with `listings` and `listing_id` with `property_id`.
 *
 *   npm run listings:parity                 (a summary and one line per mismatch)
 *   npm run listings:parity -- --json       (one JSON line, for logs)
 *   npm run listings:parity -- --limit 20   (list at most 20 mismatching rows)
 *
 * Exit code 0 when they agree, 1 on a mismatch, 2 on an error. Read-only; uses DATABASE_URL.
 */
import "dotenv/config";
import { getDb } from "../server/kernel";
import { runParity } from "./listings/parityCli";

const db = getDb();
let code = 2;
try {
  code = await runParity(db, process.argv.slice(2));
} catch (error) {
  console.error(`listings parity ERROR: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await db.destroy();
}
process.exit(code);
