/**
 * `npm run changelog:collect` (when a release is cut): appends every fragment in
 * docs/changelog/unreleased/ to docs/CHANGELOG.md in date order and deletes the fragments.
 * `--dry-run` prints what would be collected and changes nothing. Commit the result.
 */
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CHANGELOG_FILE, collect, isFragmentFile, UNRELEASED_DIR } from "./changelog";

const root = process.cwd();
const dir = path.join(root, UNRELEASED_DIR);
const dryRun = process.argv.includes("--dry-run");

const names = existsSync(dir) ? readdirSync(dir).filter(isFragmentFile) : [];
const fragments = names.map((name) => ({ name, text: readFileSync(path.join(dir, name), "utf8") }));
const changelogPath = path.join(root, CHANGELOG_FILE);

try {
  const result = collect(readFileSync(changelogPath, "utf8"), fragments);
  if (result.collected.length === 0) {
    console.log(`No fragments in ${UNRELEASED_DIR}; nothing to collect.`);
    process.exit(0);
  }
  for (const f of result.collected) console.log(`${dryRun ? "would collect" : "collected"}: ${f.name} — ${f.title}`);
  if (!dryRun) {
    writeFileSync(changelogPath, result.changelog);
    for (const f of result.collected) unlinkSync(path.join(dir, f.name));
    console.log(`${result.collected.length} entr${result.collected.length === 1 ? "y" : "ies"} added to ${CHANGELOG_FILE}. Commit the changes.`);
  }
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
