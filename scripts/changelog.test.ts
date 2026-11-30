import { describe, expect, it } from "vitest";
import { collect, isFragmentFile, parseFragment } from "./changelog";

const base = "# Changelog\n\nOne short entry per milestone.\n\n## Milestone 7d — Review tools (2026-11-30)\n\n- Done.\n";

describe("changelog fragments", () => {
  it("skips the README and non-markdown files", () => {
    expect(isFragmentFile("milestone-7e.md")).toBe(true);
    expect(isFragmentFile("README.md")).toBe(false);
    expect(isFragmentFile(".gitkeep")).toBe(false);
  });

  it("requires a dated ## heading and some text", () => {
    expect(parseFragment({ name: "a.md", text: "## Fix — pins (2026-12-01)\n\n- Fixed.\n" })).toMatchObject({ title: "Fix — pins (2026-12-01)", date: "2026-12-01" });
    expect(() => parseFragment({ name: "a.md", text: "# Fix (2026-12-01)\n\n- x" })).toThrow(/a\.md.*"## " heading/);
    expect(() => parseFragment({ name: "b.md", text: "## Fix — no date\n\n- x" })).toThrow(/b\.md.*date/);
    expect(() => parseFragment({ name: "c.md", text: "## Fix (2026-12-01)" })).toThrow(/c\.md.*no text/);
  });

  it("appends fragments in date order, then by file name, after the existing entries", () => {
    const { changelog, collected } = collect(base, [
      { name: "zz-later.md", text: "## Milestone 7e — Admin (2026-12-03)\n\n- Users.\n" },
      { name: "b-fix.md", text: "## Fix — map (2026-12-01)\r\n\r\n- Pins.\r\n" },
      { name: "a-dev.md", text: "## Dev quick login (2026-12-01)\n\n- Panel.\n" },
    ]);
    expect(collected.map((c) => c.name)).toEqual(["a-dev.md", "b-fix.md", "zz-later.md"]);
    expect(changelog).toBe(
      `${base}\n## Dev quick login (2026-12-01)\n\n- Panel.\n\n## Fix — map (2026-12-01)\n\n- Pins.\n\n## Milestone 7e — Admin (2026-12-03)\n\n- Users.\n`,
    );
  });

  it("changes nothing without fragments and refuses an entry collected twice", () => {
    expect(collect(base, [])).toEqual({ changelog: base, collected: [] });
    expect(() => collect(base, [{ name: "dup.md", text: "## Milestone 7d — Review tools (2026-11-30)\n\n- Again." }])).toThrow(/dup\.md.*already/);
  });
});
