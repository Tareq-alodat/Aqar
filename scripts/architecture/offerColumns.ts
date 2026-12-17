import { OFFER_COLUMNS } from "../../server/modules/listings/services/listingColumns";

/**
 * OR-0c (SPEC §40.1a; owner condition 1 for PR 4, 2026-12-17): nothing may **read or write** the offer's columns of
 * `properties` any more. Since OR-0b every reader uses `listings` (the read builder `listingsWithProperty`), since
 * OR-0c PR 2 the text search uses `listings.search_tsv` / `search_norm`, and since PR 4 the double write is gone
 * (the columns are frozen by the trigger `properties_offer_frozen` and dropped in PR 5a). This finds uses in server
 * code (`npm run check:architecture`, category `properties-offer-column`; there is no allow-list for it):
 *
 * - inside a string (SQL or a Knex column), `properties.<col>` or `<alias>.<col>` where the same file binds the alias
 *   to `properties` in a string (`"properties as p"`, `FROM properties p`, `JOIN properties AS p`), or uses the read
 *   builder `listingsWithProperty` / `whereListingInScope`, whose property alias is `p` (`listings as l` + `properties as p`);
 * - a Knex chain on the table, `db("properties")…` up to the end of the statement, reading or writing, naming a
 *   column in a string (`.first("status")`) or as an object key (`.where({ status })`, `.update({ price: … })`).
 *
 * JavaScript property access outside strings (`p.status` on a row object) is not SQL and never matches; a write of
 * a computed object (`listingColumns.ts` splits every write by column) is the database trigger's to refuse. Exempt:
 * the contract check (it reads the frozen columns to prove nothing wrote them), migrations, seeds, tests and tooling
 * (see `tableRulesApply`).
 */

/** The offer columns of `properties` (the listing's columns; the row times stay on both tables) and the old search index. */
export const PROPERTIES_OFFER_COLUMNS: readonly string[] = [
  ...OFFER_COLUMNS.filter((c) => c !== "created_at" && c !== "updated_at"),
  "search_tsv",
  "search_norm",
];

/** The contract check, which reads the frozen columns until PR 5a drops them. */
export const OFFER_READ_EXEMPT = new Set(["server/modules/listings/services/listingContract.ts"]);

const COLUMNS = new Set(PROPERTIES_OFFER_COLUMNS);
const ALT = PROPERTIES_OFFER_COLUMNS.join("|");
const STRING = /(["'`])((?:\\.|(?!\1)[^\\])*)\1/gs;
const ALIAS = /\bproperties\s+(?:as\s+)?([a-z_][a-z0-9_]*)\b/gi;
/** Words that can follow `properties` in SQL without being an alias. */
const NOT_ALIAS = /^(as|where|set|on|join|left|right|inner|outer|full|cross|natural|using|limit|order|group|for|union|returning|values|select|and|or|is|in|not|with|having|offset|window|except|intersect)$/i;
const KNEX_TABLE = /\((["'`])properties(?:\s+as\s+\w+)?\1\)/g;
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
