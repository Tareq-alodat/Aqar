/**
 * `npm run check:architecture:bites`: proves that `check:architecture` fails on a new violation. For each case it
 * writes a deliberately bad temporary file (never committed), runs the check in a child process and expects exit
 * code 1 with the expected message; a clean run first must pass. The temporary files are removed in every case,
 * also when the script is interrupted or fails. Run by CI after `check:architecture`.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, rmSync, writeFileSync } from "node:fs";

interface Bite {
  name: string;
  files: Record<string, string>;
  expect: RegExp;
}

const BITES: Bite[] = [
  {
    name: "a deep import (search → a listings internal)",
    files: { "server/modules/search/__bite.ts": 'import "../listings/services/listingService";\nexport {};\n' },
    expect: /new deep-import: server\/modules\/search\/__bite\.ts/,
  },
  {
    name: "a new table-ownership site (search reads users)",
    files: { "server/modules/search/__bite.ts": 'export const q = (db: (t: string) => unknown) => db("users");\n' },
    expect: /new table-ownership: server\/modules\/search\/__bite\.ts users/,
  },
  {
    name: "the kernel importing a module",
    files: { "server/kernel/__bite.ts": 'import "../modules/search";\nexport {};\n' },
    expect: /new kernel-imports-module: server\/kernel\/__bite\.ts/,
  },
  {
    name: "a server file importing an app file that is not a shared entry",
    files: { "server/modules/search/__bite.ts": 'import "../../../app/modules/search/components/MapView";\nexport {};\n' },
    expect: /new server-imports-app: server\/modules\/search\/__bite\.ts/,
  },
  {
    name: "a read of an offer column of properties in SQL (OR-0c)",
    files: { "server/modules/search/__bite.ts": 'export const sql = "SELECT p.price FROM listings l JOIN properties p ON p.id = l.property_id";\n' },
    expect: /new properties-offer-column: server\/modules\/search\/__bite\.ts properties\.price/,
  },
  {
    name: "a Knex read of properties' status (OR-0c)",
    files: { "server/modules/listings/__bite.ts": 'export const q = (db: (t: string) => { first(c: string): unknown }) => db("properties").first("status");\n' },
    expect: /new properties-offer-column: server\/modules\/listings\/__bite\.ts properties\.status/,
  },
  {
    name: "a Knex write of properties' price (OR-0c PR 4)",
    files: { "server/modules/listings/__bite.ts": 'export const q = (db: (t: string) => { update(v: object): unknown }) => db("properties").update({ price: 1 });\n' },
    expect: /new properties-offer-column: server\/modules\/listings\/__bite\.ts properties\.price/,
  },
  {
    name: "a read of properties.search_tsv (OR-0c PR 2)",
    files: { "server/modules/search/__bite.ts": 'export const sql = "SELECT id FROM properties WHERE properties.search_tsv @@ plainto_tsquery(?)";\n' },
    expect: /new properties-offer-column: server\/modules\/search\/__bite\.ts properties\.search_tsv/,
  },
  {
    name: "a module cycle that grows (identity ↔ listings joins listings ↔ moderation ↔ search)",
    files: {
      "server/modules/identity/__bite.ts": 'import "../listings";\nexport {};\n',
      "server/modules/listings/__bite.ts": 'import "../identity";\nexport {};\n',
    },
    expect: /new module-cycle: /,
  },
];

const written: string[] = [];
const cleanup = () => {
  for (const f of written.splice(0)) rmSync(f, { force: true });
};
process.on("SIGINT", () => (cleanup(), process.exit(130)));
process.on("exit", cleanup);

const run = () => spawnSync("npx", ["tsx", "scripts/architecture/check.ts"], { encoding: "utf8" });

function main() {
  let failed = 0;
  const control = run();
  if (control.status !== 0) {
    console.error(`FAIL  the clean tree does not pass the check:\n${control.stdout}${control.stderr}`);
    process.exit(1);
  }
  console.log("ok    clean tree passes");
  for (const bite of BITES) {
    try {
      for (const [file, content] of Object.entries(bite.files)) {
        writeFileSync(file, content);
        written.push(file);
      }
      const r = run();
      const out = `${r.stdout}${r.stderr}`;
      if (r.status === 1 && bite.expect.test(out)) console.log(`ok    fails on ${bite.name}`);
      else {
        failed++;
        console.error(`FAIL  ${bite.name}: exit ${r.status}, expected exit 1 and ${bite.expect}\n${out}`);
      }
    } finally {
      cleanup();
    }
  }
  const left = execFileSync("git", ["status", "--porcelain", "--", "server", "app"], { encoding: "utf8" }).split("\n").filter((l) => l.includes("__bite"));
  if (left.length || BITES.some((b) => Object.keys(b.files).some(existsSync))) {
    console.error(`FAIL  temporary files left behind: ${left.join(", ")}`);
    failed++;
  }
  if (failed) process.exit(1);
  console.log("All bad imports were caught; no temporary file is left.");
}

main();
