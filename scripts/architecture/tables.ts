import { TABLE_OWNERS } from "./moduleMap";

/**
 * Table names a source file uses (docs/architecture/modules.md §3.2): Knex calls `db("t")`, `trx("t as x")`,
 * `.from("t")`, `.join("t", …)` and SQL in strings (`FROM t`, `JOIN t`, `INTO t`, `UPDATE t`). Only names in the
 * table-owner map count. Shared by `npm run check:architecture` and the ESLint rule `aqar/table-ownership`.
 */
const NAMES = [...TABLE_OWNERS.keys()].sort((a, b) => b.length - a.length).join("|");
const KNEX_CALL = new RegExp(
  String.raw`(?:\b(?:db|trx|knex|q|qb|tx)|\.(?:from|join|leftJoin|innerJoin|rightJoin|table|into|update))\(\s*["'` + "`" + String.raw`](` + NAMES + String.raw`)(?:\s+as\s+\w+)?["'` + "`" + "]",
  "g",
);
const SQL = new RegExp(String.raw`\b(?:FROM|JOIN|INTO|UPDATE)\s+(` + NAMES + String.raw`)\b`, "g");

export interface TableUse {
  table: string;
  /** 1-based line. */
  line: number;
}

export function findTableUses(source: string): TableUse[] {
  const uses: TableUse[] = [];
  const lineOf = (index: number) => source.slice(0, index).split("\n").length;
  for (const re of [KNEX_CALL, SQL]) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(source))) uses.push({ table: m[1]!, line: lineOf(m.index) });
  }
  // One per table and line.
  const seen = new Set<string>();
  return uses
    .filter((u) => {
      const key = `${u.table}:${u.line}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.line - b.line);
}

/** Files whose table uses are checked: server code and *.server.ts loaders; not migrations, seeds, tests or tooling. */
export function tableRulesApply(file: string): boolean {
  const f = file.replace(/\\/g, "/");
  // Migrations (server/kernel/db/migrations since M-arch 0b-1), seeds and the test database helpers.
  if (/\.test\.tsx?$/.test(f) || /^server\/(kernel\/)?db\/(migrations|seeds|test)\//.test(f)) return false;
  return f.startsWith("server/") || /^app\/.*\.server\.tsx?$/.test(f);
}
