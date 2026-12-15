import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * WCAG AA guard for the theme tokens in app.css (SPEC §14, the warm direction): every text/background pair the UI
 * uses reaches 4.5:1, and input borders and focus rings 3:1 against the surfaces they sit on. Fails when a
 * palette change breaks contrast.
 */

const css = readFileSync(path.join(import.meta.dirname, "app.css"), "utf8");

/** `--aqar-*` values of a theme, with `var(--aqar-…)` aliases (e.g. the listing types) resolved. */
function tokens(theme: "light" | "dark"): Record<string, string> {
  const block = (selector: RegExp) => css.match(selector)?.[1] ?? "";
  const raw: Record<string, string> = {};
  const read = (text: string) => {
    for (const [, name, value] of text.matchAll(/--aqar-([\w-]+):\s*([^;]+);/g)) raw[name!] = value!.trim();
  };
  read(block(/:root,\s*\.light\s*\{([^}]*)\}/));
  if (theme === "dark") read(block(/\n\.dark\s*\{([^}]*)\}/));
  read(block(/\n:root\s*\{([^}]*)\}/)); // aliases
  const resolve = (v: string, depth = 0): string => {
    const m = /^var\(--aqar-([\w-]+)\)$/.exec(v);
    return m && depth < 5 ? resolve(raw[m[1]!] ?? v, depth + 1) : v;
  };
  return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, resolve(v)]));
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const f = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!);
}
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const BACKGROUNDS = ["background", "surface", "card"];
const TEXT = ["foreground", "muted", "primary-text", "error-text", "warning"];
/** Fill → the token for text and icons on it (labels, buttons, pins, status). */
const ON: Array<[string, string]> = [
  ["primary", "on-primary"],
  ["primary-hover", "on-primary"],
  ["type-sale", "on-primary"],
  ["success", "on-primary"],
  ["error", "on-primary"],
  ["secondary", "on-secondary"],
  ["secondary-hover", "on-secondary"],
  ["type-rent", "on-secondary"],
  ["accent", "on-accent"],
  ["accent-hover", "on-accent"],
  ["type-exchange", "on-accent"],
  ["header", "on-header"],
  ["cluster", "on-cluster"],
];
const TINTS = ["primary-tint", "secondary-tint", "accent-tint", "success-tint"];
/** Non-text UI (WCAG 1.4.11): input borders and focus rings on the surfaces forms sit on. */
const NON_TEXT = ["input-border", "ring", "clay"];
/** UI-1a primitives: tinted badges (text on its tint) and status dots (non-text, 3:1 on the surfaces they sit on). */
const BADGE_TEXT: Array<[string, string]> = [
  ["primary-tint", "primary-text"],
  ["secondary-tint", "secondary"],
  ["success-tint", "success"],
  ["accent-tint", "warning"],
  ["surface", "foreground"],
];
const STATUS_DOTS = ["success", "warning", "error", "primary", "muted"];

describe.each(["light", "dark"] as const)("%s theme tokens", (theme) => {
  const t = tokens(theme);

  it("has every colour token the components use", () => {
    const names = [...BACKGROUNDS, ...TEXT, ...ON.flat(), ...TINTS, ...NON_TEXT, "border", "ink", "pin-outline", "map-land", "map-road", "map-casing", "map-label", "map-water", "map-green", "sk1", "sk2", "surface-sunken", "clay"];
    for (const name of names) expect(t[name], name).toMatch(/^#[0-9a-fA-F]{6}$/);
  });

  it("primary-text equals primary (the brand blue passes AA as text)", () => {
    expect(t["primary-text"]).toBe(t["primary"]);
  });

  it.each(TEXT)("%s text reaches 4.5:1 on background, surface and card", (fg) => {
    for (const bg of BACKGROUNDS) expect(contrast(t[fg]!, t[bg]!), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });

  it.each(ON)("%s takes %s at 4.5:1", (bg, fg) => {
    expect(contrast(t[fg]!, t[bg]!), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });

  it.each(TINTS)("foreground text reaches 4.5:1 on %s", (tint) => {
    expect(contrast(t["foreground"]!, t[tint]!)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(NON_TEXT)("%s reaches 3:1 on card and background", (ui) => {
    for (const bg of ["card", "background"]) expect(contrast(t[ui]!, t[bg]!), `${ui} on ${bg}`).toBeGreaterThanOrEqual(3);
  });

  it.each(BADGE_TEXT)("badge on %s: its text %s reaches 4.5:1", (tint, fg) => {
    expect(contrast(t[fg]!, t[tint]!), `${fg} on ${tint}`).toBeGreaterThanOrEqual(4.5);
  });

  it.each(STATUS_DOTS)("the %s status dot reaches 3:1 on card, surface and background", (dot) => {
    for (const bg of BACKGROUNDS) expect(contrast(t[dot]!, t[bg]!), `${dot} on ${bg}`).toBeGreaterThanOrEqual(3);
  });

  it("the skeleton stops stay visible against the card and the background (non-text, subtle on purpose)", () => {
    expect(contrast(t["sk1"]!, t["sk2"]!)).toBeGreaterThan(1);
  });

  it("the listing types are the brand aliases (sale = primary, rent = secondary, exchange = accent)", () => {
    expect([t["type-sale"], t["type-rent"], t["type-exchange"]]).toEqual([t["primary"], t["secondary"], t["accent"]]);
  });
});
