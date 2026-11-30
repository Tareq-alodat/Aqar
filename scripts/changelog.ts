/**
 * Changelog fragments: each PR writes its entry in `docs/changelog/unreleased/<branch-name>.md`
 * instead of editing `docs/CHANGELOG.md`, so parallel PRs never conflict there.
 * `npm run changelog:collect` (scripts/changelog-collect.ts) moves the fragments into the
 * changelog when a release is cut. Pure functions here; file access in the script.
 */

export const UNRELEASED_DIR = "docs/changelog/unreleased";
export const CHANGELOG_FILE = "docs/CHANGELOG.md";

export interface Fragment {
  /** File name, e.g. `milestone-7e.md`. */
  name: string;
  text: string;
}

export interface ParsedFragment extends Fragment {
  title: string;
  /** YYYY-MM-DD from the heading, e.g. `## Milestone 7e — Administration (2026-12-01)`. */
  date: string;
}

/** Fragment files: `*.md` except the folder's README. */
export const isFragmentFile = (name: string) => name.endsWith(".md") && name.toLowerCase() !== "readme.md";

/** Checks a fragment: it must start with a `## ` heading that carries a `(YYYY-MM-DD` date. Throws with the file name. */
export function parseFragment(f: Fragment): ParsedFragment {
  const text = f.text.replace(/\r\n/g, "\n").trim();
  const first = text.split("\n", 1)[0] ?? "";
  if (!first.startsWith("## ")) throw new Error(`${f.name}: must start with a "## " heading (the entry title).`);
  const date = /\((\d{4}-\d{2}-\d{2})\b/.exec(first)?.[1];
  if (!date) throw new Error(`${f.name}: the heading needs a date, e.g. "## Fix — something (2026-12-01)".`);
  if (text.split("\n").length < 2) throw new Error(`${f.name}: the entry has a heading but no text.`);
  return { name: f.name, text, title: first.slice(3).trim(), date };
}

/**
 * The changelog with the fragments appended (oldest first, like the rest of the file):
 * sorted by the heading date, then by file name. Throws if a fragment is malformed or its
 * heading is already in the changelog (collected twice).
 */
export function collect(changelog: string, fragments: Fragment[]): { changelog: string; collected: ParsedFragment[] } {
  const parsed = fragments.map(parseFragment).sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  if (parsed.length === 0) return { changelog, collected: [] };
  const existing = new Set(changelog.split(/\r?\n/).filter((l) => l.startsWith("## ")).map((l) => l.slice(3).trim()));
  const duplicate = parsed.find((p) => existing.has(p.title));
  if (duplicate) throw new Error(`${duplicate.name}: "${duplicate.title}" is already in ${CHANGELOG_FILE}.`);
  const body = changelog.replace(/\s+$/, "");
  return { changelog: `${body}\n\n${parsed.map((p) => p.text).join("\n\n")}\n`, collected: parsed };
}
