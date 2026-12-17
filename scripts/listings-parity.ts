/**
 * The listings contract check (SPEC §40.1a, OR-0c PR 4; the OR-0a parity check before it, same name and script so
 * the staging timer needs no change): the listing/property split holds (scripts/listings/parityCli.ts).
 *
 *   npm run listings:parity                 (a summary and one line per problem; alias: npm run listings:contract)
 *   npm run listings:parity -- --json       (one JSON line, for logs)
 *   npm run listings:parity -- --limit 20   (list at most 20 problem rows)
 *
 * Exit code 0 when it holds, 1 on a problem, 2 on an error. Read-only; uses DATABASE_URL.
 */
import "dotenv/config";
import { getDb } from "../server/kernel";
import { runParity } from "./listings/parityCli";

const db = getDb();
let code = 2;
try {
  code = await runParity(db, process.argv.slice(2));
} catch (error) {
  console.error(`listings contract ERROR: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await db.destroy();
}
process.exit(code);
