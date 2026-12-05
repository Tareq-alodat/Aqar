/**
 * Codemod for the M-arch moves (docs/architecture/modules.md §7): moves files with `git mv` and rewrites every
 * import that points at them (static, `export … from`, dynamic `import()`, `vi.mock()`), in every TypeScript
 * file of the repo, keeping each import's style (relative or `~/`, with or without extension, `?raw`).
 * Exact repo paths of moved files are also replaced in comments and Markdown docs. No other code changes.
 *
 *   npx tsx scripts/architecture/move.ts <moves.json> [--dry]              # [["old", "new"], …]; --dry only counts
 *   npx tsx scripts/architecture/move.ts --to-entry <entry> <area> [--only p1,p2] [--except p3]   # other areas import <area>'s files via <entry>
 *
 * `--to-entry`: imports from files of <area> in any other area (module, composition, tooling) are pointed at the
 * area's entry (e.g. server/kernel/index.ts) when they only take named exports; the entry must re-export them.
 */
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { areaOf, type Area } from "./moduleMap";

const posix = path.posix;
const SPEC = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\bvi\.mock\(\s*|\brequire\(\s*)(["'])([^"'\n]+)\2/g;
const EXTENSIONS = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];

function trackedFiles(): string[] {
  return execSync("git ls-files --cached --others --exclude-standard", { encoding: "utf8" })
    .split("\n")
    .filter((f) => f && existsSync(f));
}

/** The repo file an import specifier points at (from `importer`), or null (packages, virtual modules). */
function resolveSpec(importer: string, spec: string, files: Set<string>): { file: string; suffix: string } | null {
  const [bare, query] = spec.split("?") as [string, string | undefined];
  const suffix = query === undefined ? "" : `?${query}`;
  let base: string;
  if (bare.startsWith("~/")) base = `app/${bare.slice(2)}`;
  else if (bare.startsWith(".")) base = posix.normalize(posix.join(posix.dirname(importer), bare));
  else return null;
  for (const ext of EXTENSIONS) if (files.has(base + ext)) return { file: base + ext, suffix };
  return null;
}

/** A specifier for `target` from `importer`, in the style of `original`. */
function specFor(importer: string, target: string, original: string, suffix: string): string {
  const keepExt = /\.(tsx?|json|md)(\?.*)?$/.test(original);
  let t = target;
  if (!keepExt) t = t.replace(/\.(tsx?)$/, "").replace(/\/index$/, "");
  if (original.startsWith("~/") && t.startsWith("app/")) return `~/${t.slice(4)}${suffix}`;
  let rel = posix.relative(posix.dirname(importer), t);
  if (!rel.startsWith(".")) rel = `./${rel}`;
  return rel + suffix;
}

function rewriteImports(source: string, importerOld: string, importerNew: string, files: Set<string>, map: (f: string) => string): { text: string; changed: number } {
  let changed = 0;
  const text = source.replace(SPEC, (whole, lead: string, quote: string, spec: string) => {
    const hit = resolveSpec(importerOld, spec, files);
    if (!hit) return whole;
    const next = specFor(importerNew, map(hit.file), spec, hit.suffix);
    if (next === spec) return whole;
    changed++;
    return `${lead}${quote}${next}${quote}`;
  });
  return { text, changed };
}

/** Named imports and re-exports only: `import { a }`, `import type { A }`, `export { a } from`, `export type { A } from`. */
const NAMED = /\b(import|export)(\s+type)?\s*\{[^}]*\}\s*from\s*(["'])([^"'\n]+)\3/g;

function main() {
  const args = process.argv.slice(2);
  const all = trackedFiles();
  const files = new Set(all);
  const code = all.filter((f) => /\.(ts|tsx|mts|cts)$/.test(f) && !f.startsWith("node_modules/"));
  let rewritten = 0;

  if (args[0] === "--to-entry") {
    const entry = args[1]!;
    const area = args[2] as Area;
    if (!files.has(entry)) throw new Error(`entry ${entry} does not exist`);
    // --only <prefixes>: only targets under these paths; --except <prefixes>: not these (comma-separated).
    const list = (flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1]!.split(",") : null);
    const only = list("--only");
    const except = list("--except") ?? [];
    const root = posix.dirname(entry) + "/";
    const inScope = (t: string) => t.startsWith(root) && (!only || only.some((p) => t.startsWith(p))) && !except.some((p) => t.startsWith(p));
    for (const f of code) {
      if (areaOf(f) === area || f === entry) continue;
      const src = readFileSync(f, "utf8");
      let changed = 0;
      const text = src.replace(NAMED, (whole: string, _kw: string, _type: string, quote: string, spec: string) => {
        const hit = resolveSpec(f, spec, files);
        if (!hit || hit.suffix || !inScope(hit.file) || areaOf(hit.file) !== area) return whole;
        const next = specFor(f, entry, spec, "");
        if (next === spec) return whole;
        changed++;
        return whole.slice(0, whole.length - spec.length - 1) + next + quote;
      });
      if (changed) {
        writeFileSync(f, text);
        rewritten += changed;
      }
    }
    console.log(`imports pointed at ${entry}: ${rewritten}`);
    return;
  }

  const dry = args.includes("--dry");
  const moves = JSON.parse(readFileSync(args[0]!, "utf8")) as Array<[string, string]>;
  const map = new Map(moves);
  for (const [from] of moves) if (!files.has(from)) throw new Error(`not a tracked file: ${from}`);
  const to = (f: string) => map.get(f) ?? f;

  // Rewrite contents (resolved against the old tree), then move.
  const contents = new Map<string, string>();
  for (const f of code) {
    const src = readFileSync(f, "utf8");
    const { text, changed } = rewriteImports(src, f, to(f), files, to);
    rewritten += changed;
    if (changed || map.has(f)) contents.set(f, text);
  }
  if (dry) {
    console.log(`dry run: would move ${moves.length} files and rewrite ${rewritten} import specifiers in ${contents.size} files`);
    return;
  }
  for (const [from, dest] of moves) {
    mkdirSync(posix.dirname(dest), { recursive: true });
    execSync(`git mv "${from}" "${dest}"`, { stdio: "inherit" });
  }
  for (const [f, text] of contents) writeFileSync(to(f), text);

  // Exact paths in comments and docs.
  // Not the release history (docs/CHANGELOG.md, docs/changelog/): it records what the paths were.
  const textFiles = all.filter((f) => /\.(ts|tsx|md|yml|json|sh|service)$/.test(f) && !f.startsWith("node_modules/") && !f.startsWith("docs/changelog") && f !== "docs/CHANGELOG.md" && f !== args[0]);
  let docRefs = 0;
  const sorted = [...moves].sort((a, b) => b[0].length - a[0].length);
  for (const f0 of textFiles) {
    const f = to(f0);
    if (!existsSync(f)) continue;
    let s = readFileSync(f, "utf8");
    let n = 0;
    for (const [from, dest] of sorted) {
      const re = new RegExp(`(?<![\\w./-])${from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w/-])`, "g");
      s = s.replace(re, () => {
        n++;
        return dest;
      });
    }
    if (n) {
      writeFileSync(f, s);
      docRefs += n;
    }
  }
  console.log(`moved ${moves.length} files; rewrote ${rewritten} import specifiers; ${docRefs} path mentions in comments/docs`);
}

main();
