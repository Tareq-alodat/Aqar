import { LISTING_COPY_COLUMNS } from "../../server/modules/listings/services/listingCopy";

/**
 * OR-0c (SPEC §40.1a; owner condition 1 for PR 4, 2026-12-17): nothing may **read** the offer's columns of
 * `properties` any more. Since OR-0b every reader uses `listings` (the read builder `listingsWithProperty`), and
 * since OR-0c PR 2 the text search uses `listings.search_tsv` / `search_norm`; the copies on `properties` are only
 * written (the OR-0a double write, until PR 4) and are dropped in PR 5a. This finds reads in server code
 * (`npm run check:architecture`, category `properties-offer-read`; there is no allow-list for it):
 *
 * - inside a string (SQL or a Knex column), `properties.<col>` or `<alias>.<col>` where the same file binds the alias
 *   to `properties` in a string (`"properties as p"`, `FROM properties p`, `JOIN properties AS p`), or uses the read
 *   builder `listingsWithProperty` / `whereListingInScope`, whose property alias is `p` (`listings as l` + `properties as p`);
 * - a Knex chain on the table, `db("properties")…` up to the end of the statement, that does not write (`update`,
 *   `insert`, `increment`, `decrement`, `delete`, `del`), naming a column in a string (`.first("status")`) or as an
 *   object key (`.where({ status })`, `.where({ price: … })`).
 *
 * JavaScript property access outside strings (`p.status` on a row object) is not SQL and never matches. Exempt: the
 * double write itself and the parity check that compares the two tables (they must read both), migrations, seeds,
 * tests and tooling (see `tableRulesApply`).
 */

/** The offer columns of `properties` (the OR-0a copy list; the row times stay on both tables) and the old search index. */
export const PROPERTIES_OFFER_COLUMNS: readonly string[] = [
  ...LISTING_COPY_COLUMNS.filter((c) => c !== "created_at" && c !== "updated_at"),
  "search_tsv",
  "search_norm",
];

/** The two files that must read both tables until PR 4 / PR 5a. */
export const OFFER_READ_EXEMPT = new Set(["server/modules/listings/services/listingCopy.ts", "server/modules/listings/services/listingParity.ts"]);

const COLUMNS = new Set(PROPERTIES_OFFER_COLUMNS);
const ALT = PROPERTIES_OFFER_COLUMNS.join("|");
const STRING = /(["'`])((?:\\.|(?!\1)[^\\])*)\1/gs;
const ALIAS = /\bproperties\s+(?:as\s+)?([a-z_][a-z0-9_]*)\b/gi;
/** Words that can follow `properties` in SQL without being an alias. */
const NOT_ALIAS = /^(as|where|set|on|join|left|right|inner|outer|full|cross|natural|using|limit|order|group|for|union|returning|values|select|and|or|is|in|not|with|having|offset|window|except|intersect)$/i;
const KNEX_TABLE = /\((["'`])properties(?:\s+as\s+\w+)?\1\)/g;
const WRITES = /\.(update|insert|increment|decrement|delete|del)\(/;
const KEY = /[{,]\s*([a-z_][a-z0-9_]*)\s*(?=[:,}])/g;

export interface OfferRead {
  column: string;
  /** 1-based line. */
  line: number;
}

/** The source with comments blanked out (newlines kept, so lines stay right); strings and template literals untouched. */
export function withoutComments(source: string): string {
  let out = "";
  let i = 0;
  let quote: string | null = null;
  while (i < source.length) {
    const c = source[i]!;
    if (quote) {
      out += c;
      if (c === "\\") {
        out += source[i + 1] ?? "";
        i += 2;
        continue;
      }
      if (c === quote) quote = null;
      i++;
    } else if (c === "/" && source[i + 1] === "/") {
      while (i < source.length && source[i] !== "\n") {
        out += " ";
        i++;
      }
    } else if (c === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end < 0 ? source.length : end + 2;
      out += source.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop;
    } else {
      if (c === '"' || c === "'" || c === "`") quote = c;
      out += c;
      i++;
    }
  }
  return out;
}

export function findPropertiesOfferReads(input: string): OfferRead[] {
  const source = withoutComments(input);
  const lineOf = (index: number) => source.slice(0, index).split("\n").length;
  const found: OfferRead[] = [];
  const strings = [...source.matchAll(STRING)].map((m) => ({ text: m[2]!, index: m.index! }));

  const aliases = new Set(["properties"]);
  if (/\b(listingsWithProperty|whereListingInScope)\b/.test(source)) aliases.add("p");
  for (const s of strings) for (const a of s.text.matchAll(ALIAS)) if (!NOT_ALIAS.test(a[1]!)) aliases.add(a[1]!);
  const qualified = new RegExp(String.raw`\b(${[...aliases].join("|")})\.(${ALT})\b`, "g");
  for (const s of strings) for (const q of s.text.matchAll(qualified)) found.push({ column: q[2]!, line: lineOf(s.index + q.index!) });

  for (const m of source.matchAll(KNEX_TABLE)) {
    const end = source.indexOf(";", m.index!);
    const chain = source.slice(m.index!, end < 0 ? undefined : end);
    if (WRITES.test(chain)) continue;
    for (const lit of chain.matchAll(STRING)) if (COLUMNS.has(lit[2]!)) found.push({ column: lit[2]!, line: lineOf(m.index! + lit.index!) });
    for (const k of chain.matchAll(KEY)) if (COLUMNS.has(k[1]!)) found.push({ column: k[1]!, line: lineOf(m.index! + k.index!) });
  }

  const seen = new Set<string>();
  return found
    .filter((r) => {
      const key = `${r.column}:${r.line}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.line - b.line);
}
