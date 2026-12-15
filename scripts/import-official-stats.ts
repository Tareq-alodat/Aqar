/**
 * Import official market statistics (SPEC §40.15):
 *
 *   npm run intelligence:import-official -- <stats.csv> [more.csv …]
 *   npm run intelligence:import-official -- --registry docs/intelligence/seed/source_registry.csv
 *   npm run intelligence:import-official -- --dry-run <stats.csv>      (validate only, write nothing)
 *
 * UTF-8 with or without a BOM. Rows arrive `pending` (a super_admin approves them in the back office); the import is
 * idempotent on the unique key. Exit code 1 when any row is invalid.
 */
import "dotenv/config";
import { readFileSync } from "node:fs";
import { getDb } from "../server/kernel";
import { importRegistryCsv, importStatsCsv, validateStatsCsv } from "../server/modules/intelligence";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const files = args.filter((a) => !a.startsWith("--"));
if (files.length === 0) {
  console.error("Usage: npm run intelligence:import-official -- [--registry] [--dry-run] <file.csv> [more.csv …]");
  process.exit(2);
}

const db = getDb();
let failed = false;
try {
  for (const file of files) {
    const csv = readFileSync(file, "utf8");
    if (flag("--registry")) {
      const r = await importRegistryCsv(db, csv);
      console.log(`${file}: registry — ${r.total} rows, ${r.inserted} inserted, ${r.updated} updated, ${r.invalid.length} invalid`);
      for (const i of r.invalid) console.log(`  line ${i.line}: ${i.reason}`);
      failed ||= r.invalid.length > 0;
      continue;
    }
    const r = flag("--dry-run") ? validateStatsCsv(csv).report : await importStatsCsv(db, csv, { actorUserId: null, origin: `cli:${file.split("/").pop()}` });
    console.log(`${file}${flag("--dry-run") ? " (dry run)" : ""}: ${r.total} rows — ${r.inserted} inserted, ${r.updated} updated, ${r.unchanged} unchanged, ${r.superseded} superseded, ${r.invalid.length} invalid`);
    for (const i of r.invalid) console.log(`  line ${i.line}: ${i.reason}`);
    failed ||= r.invalid.length > 0;
  }
} finally {
  await db.destroy();
}
process.exit(failed ? 1 : 0);
