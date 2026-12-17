/**
 * `npm run check:architecture` (docs/architecture/modules.md §5): the module rules, compared with the allow-list
 * docs/architecture/violations.json. It exits 1 (CI fails) on
 *   - any violation that is not in the allow-list (`allowed`: one entry per import edge, per file+table use, per
 *     module cycle), so fixing one violation never makes room for a new one elsewhere;
 *   - any count above the allow-list in any module section (`counts`);
 *   - a test file that is in no module's list or in several.
 * Deep imports and module cycles are hard errors against the allow-list; a new kernel → module import is never
 * allowed (the list holds none). A count may go down, never up. When the list is empty (`--strict`) any violation
 * is an error and the file can be deleted.
 *
 *   npm run check:architecture                  # report + compare with the allow-list (CI)
 *   npm run check:architecture -- --update      # write the current violations as the new allow-list (only lower)
 *   npm run check:architecture -- --strict      # every rule is an error (after the last move)
 *   npm run check:architecture -- --graph       # the module graph as Mermaid
 *   npm run check:architecture -- --details     # every violation, file by file
 *
 * Imports are resolved by dependency-cruiser (TypeScript paths incl. `~/`, type-only and dynamic imports);
 * the rules come from scripts/architecture/moduleMap.ts.
 */
import { execSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { cruise, type IReporterOutput, type ICruiseResult } from "dependency-cruiser";
import { areaOf, entriesOf, TABLE_OWNERS, TESTS, type Area } from "./moduleMap";
import { findPropertiesOfferReads, OFFER_READ_EXEMPT } from "./offerColumns";
import { findTableUses, tableRulesApply } from "./tables";

export const CATEGORIES = ["deep-import", "kernel-imports-module", "server-imports-app", "table-ownership", "module-cycle", "properties-offer-column"] as const;
export type Category = (typeof CATEGORIES)[number];
export type Counts = Record<Category, Record<string, number>>;
/** One entry per violation, without line numbers: `file table [owner]`, `from -> to [module]`, `a <-> b <-> c`. */
export type Allowed = Record<Category, Record<string, number>>;

export interface Edge {
  from: string;
  to: string;
}

export interface Analysis {
  counts: Counts;
  details: Record<Category, string[]>;
  /** The violations by identity (see `Allowed`), with how many times each occurs. */
  keys: Allowed;
  /** module → module import counts (cross-module only; composition and tooling left out). */
  graph: Map<string, number>;
}

const MODULE_SHARED_ENTRY = /^app\/modules\/[^/]+\/shared\.ts$/;
/** The app kernel's isomorphic entry and its folder. */
const KERNEL_SHARED = /^app\/kernel\/shared(\.ts$|\/)/;

/** Strongly connected groups of size > 1 in the module graph (Tarjan). */
function cycles(graph: Map<string, number>): string[][] {
  const adj = new Map<string, string[]>();
  for (const key of graph.keys()) {
    const [a, b] = key.split(" -> ") as [string, string];
    adj.set(a, [...(adj.get(a) ?? []), b]);
    if (!adj.has(b)) adj.set(b, []);
  }
  let index = 0;
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const on = new Set<string>();
  const out: string[][] = [];
  const visit = (v: string) => {
    idx.set(v, index);
    low.set(v, index++);
    stack.push(v);
    on.add(v);
    for (const w of adj.get(v) ?? []) {
      if (!idx.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (on.has(w)) low.set(v, Math.min(low.get(v)!, idx.get(w)!));
    }
    if (low.get(v) === idx.get(v)) {
      const group: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        on.delete(w);
        group.push(w);
      } while (w !== v);
      if (group.length > 1) out.push(group.sort());
    }
  };
  for (const v of adj.keys()) if (!idx.has(v)) visit(v);
  return out;
}

/** The rules over resolved import edges and per-file table uses (pure; unit-tested). */
export function analyze(
  edges: Edge[],
  tableUses: Array<{ file: string; table: string; line: number }>,
  offerReads: Array<{ file: string; column: string; line: number }> = [],
): Analysis {
  const counts = Object.fromEntries(CATEGORIES.map((c) => [c, {}])) as Counts;
  const details = Object.fromEntries(CATEGORIES.map((c) => [c, [] as string[]])) as Record<Category, string[]>;
  const keys = Object.fromEntries(CATEGORIES.map((c) => [c, {}])) as Allowed;
  const add = (c: Category, area: string, detail: string, key = detail) => {
    counts[c][area] = (counts[c][area] ?? 0) + 1;
    details[c].push(detail);
    keys[c][key] = (keys[c][key] ?? 0) + 1;
  };
  const graph = new Map<string, number>();

  for (const { from, to } of edges) {
    const a = areaOf(from);
    const b = areaOf(to);
    if (!a || !b || a === "tooling" || b === "tooling") continue;
    if (from.startsWith("server/") && to.startsWith("app/") && !MODULE_SHARED_ENTRY.test(to) && !KERNEL_SHARED.test(to)) {
      add("server-imports-app", a, `${from} -> ${to}`);
    }
    if (a === b) continue;
    if (a === "kernel") add("kernel-imports-module", "kernel", `${from} -> ${to} [${b}]`);
    else if (!entriesOf(b).includes(to)) add("deep-import", a, `${from} -> ${to} [${b}]`);
    if (a !== "composition" && b !== "composition" && a !== "kernel" && b !== "kernel") {
      const key = `${a} -> ${b}`;
      graph.set(key, (graph.get(key) ?? 0) + 1);
    }
  }

  for (const group of cycles(graph)) add("module-cycle", "all", group.join(" <-> "));

  for (const u of tableUses) {
    const area = areaOf(u.file);
    const owner = TABLE_OWNERS.get(u.table);
    if (!area || !owner || area === "tooling" || area === owner) continue;
    add("table-ownership", area, `${u.file}:${u.line} ${u.table} [${owner}]`, `${u.file} ${u.table} [${owner}]`);
  }
  // OR-0c (SPEC §40.1a): a read of an offer column of `properties`; never allowed (offerColumns.ts).
  for (const r of offerReads) {
    add("properties-offer-column", areaOf(r.file) ?? "unknown", `${r.file}:${r.line} properties.${r.column}`, `${r.file} properties.${r.column}`);
  }
  return { counts, details, keys, graph };
}

/** Every test file is in exactly one TESTS list, and every listed file exists. */
export function testAssignmentProblems(testFiles: string[]): string[] {
  const problems: string[] = [];
  const owners = new Map<string, Area[]>();
  for (const [area, files] of Object.entries(TESTS) as Array<[Area, string[]]>) {
    for (const f of files) owners.set(f, [...(owners.get(f) ?? []), area]);
  }
  for (const f of testFiles) {
    const o = owners.get(f) ?? [];
    if (o.length === 0) problems.push(`test not in any module's list (scripts/architecture/moduleMap.ts TESTS): ${f}`);
    if (o.length > 1) problems.push(`test in several modules (${o.join(", ")}): ${f}`);
  }
  for (const f of owners.keys()) if (!testFiles.includes(f)) problems.push(`listed test does not exist: ${f}`);
  return problems;
}

/** Categories/areas whose count is above the baseline. */
export function regressions(current: Counts, baseline: Partial<Counts>): string[] {
  const out: string[] = [];
  for (const c of CATEGORIES) {
    for (const [area, n] of Object.entries(current[c])) {
      const allowed = baseline[c]?.[area] ?? 0;
      if (n > allowed) out.push(`${c} / ${area}: ${n} (baseline ${allowed})`);
    }
  }
  return out;
}

/** Violations that are not in the allow-list, or occur more often than it allows (a new import edge, a new table use, a new or bigger cycle). */
export function newViolations(current: Allowed, allowed: Partial<Allowed> | undefined): string[] {
  const out: string[] = [];
  for (const c of CATEGORIES) {
    for (const [key, n] of Object.entries(current[c])) {
      const ok = allowed?.[c]?.[key] ?? 0;
      if (n > ok) out.push(`new ${c}: ${key}${ok ? ` (${n} uses, ${ok} allowed)` : ""}`);
    }
  }
  return out;
}

const BASELINE = path.join("docs", "architecture", "violations.json");
const NOTE = "The allow-list of known violations; it may only shrink (npm run check:architecture -- --update refuses to add). See docs/architecture/modules.md §5.";

async function edgesFromCruise(): Promise<Edge[]> {
  const result: IReporterOutput = await cruise(
    ["app", "server", "scripts", "eslint-rules"],
    {
      tsPreCompilationDeps: true,
      includeOnly: "^(app|server|scripts|eslint-rules)/",
      exclude: { path: "(\\.test\\.tsx?$|^build/|node_modules)" },
      tsConfig: { fileName: "tsconfig.json" },
      combinedDependencies: false,
    },
    { extensions: [".ts", ".tsx", ".js", ".mjs", ".json"] },
    { tsConfig: JSON.parse(readFileSync("tsconfig.json", "utf8")) },
  );
  const output = result.output as ICruiseResult;
  const edges: Edge[] = [];
  for (const m of output.modules) {
    for (const d of m.dependencies) {
      if (d.couldNotResolve || d.coreModule) continue;
      edges.push({ from: m.source, to: d.resolved });
    }
  }
  return edges;
}

function offerReadsFromFiles(files: string[]) {
  return files
    .filter((f) => tableRulesApply(f) && !OFFER_READ_EXEMPT.has(f))
    .flatMap((file) => findPropertiesOfferReads(readFileSync(file, "utf8")).map((r) => ({ file, ...r })));
}

function tableUsesFromFiles(files: string[]) {
  return files.filter(tableRulesApply).flatMap((file) => findTableUses(readFileSync(file, "utf8")).map((u) => ({ file, ...u })));
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const tracked = execSync("git ls-files --cached --others --exclude-standard", { encoding: "utf8" }).split("\n").filter(Boolean);
  const sources = tracked.filter((f) => /^(app|server)\/.*\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && existsSync(f));
  const testFiles = tracked.filter((f) => /\.test\.tsx?$/.test(f));

  const analysis = analyze(await edgesFromCruise(), tableUsesFromFiles(sources), offerReadsFromFiles(sources));
  const testProblems = testAssignmentProblems(testFiles);

  if (args.has("--graph")) {
    console.log("```mermaid\nflowchart LR");
    for (const [k, n] of [...analysis.graph.entries()].sort((x, y) => y[1] - x[1])) {
      const [a, b] = k.split(" -> ");
      console.log(`  ${a} -- ${n} --> ${b}`);
    }
    console.log("```");
    return;
  }

  console.log("Architecture check (docs/architecture/modules.md)");
  for (const c of CATEGORIES) {
    const per = Object.entries(analysis.counts[c]).sort((x, y) => y[1] - x[1]);
    const total = per.reduce((s, [, n]) => s + n, 0);
    console.log(`  ${c}: ${total}${per.length ? ` (${per.map(([a, n]) => `${a} ${n}`).join(", ")})` : ""}`);
    if (args.has("--details")) for (const d of analysis.details[c]) console.log(`    ${d}`);
  }

  const stored = existsSync(BASELINE) ? (JSON.parse(readFileSync(BASELINE, "utf8")) as { counts?: Partial<Counts>; allowed?: Partial<Allowed> }) : {};
  let baseline: Partial<Counts> = stored.counts ?? {};
  let allowed: Partial<Allowed> | undefined = stored.allowed;
  if (args.has("--update")) {
    const up = [...regressions(analysis.counts, baseline), ...newViolations(analysis.keys, allowed)];
    if (up.length && existsSync(BASELINE) && !args.has("--allow-increase")) {
      console.error(`Refusing to raise the allow-list:\n  ${up.join("\n  ")}`);
      process.exit(1);
    }
    writeFileSync(BASELINE, `${JSON.stringify({ note: NOTE, counts: analysis.counts, allowed: analysis.keys }, null, 2)}\n`);
    console.log(`Allow-list written: ${BASELINE}`);
    baseline = analysis.counts;
    allowed = analysis.keys;
  }

  const failures = [...testProblems];
  if (args.has("--strict")) {
    for (const c of CATEGORIES) for (const [a, n] of Object.entries(analysis.counts[c])) if (n > 0) failures.push(`${c} / ${a}: ${n}`);
  } else {
    failures.push(...regressions(analysis.counts, baseline), ...newViolations(analysis.keys, allowed));
  }
  if (failures.length) {
    console.error(`\nArchitecture check failed:\n  ${failures.join("\n  ")}`);
    process.exit(1);
  }
  console.log(args.has("--strict") ? "\nNo violations." : "\nNo violation outside the allow-list and no count above it.");
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
