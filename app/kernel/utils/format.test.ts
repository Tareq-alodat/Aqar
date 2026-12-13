import { describe, expect, it } from "vitest";
import { getT } from "../i18n";
import { shortNumber, shortPrice } from "./format";

const LRI = "\u2066";
const PDI = "\u2069";
const PERIODS = ["daily", "weekly", "monthly", "yearly"] as const;
const PRICES = [5, 45, 450, 999, 1_200, 5_400, 12_500, 250_000, 1_500_000];

/**
 * The direction a label without a page direction gets (Unicode bidi rules P2–P3, which MapLibre
 * follows): its first strong character, skipping everything inside an isolate.
 */
function labelDirection(label: string): "ltr" | "rtl" | null {
  let depth = 0;
  for (const ch of label) {
    if (/[\u2066-\u2068]/.test(ch)) depth++;
    else if (ch === PDI) depth = Math.max(0, depth - 1);
    else if (depth === 0 && /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/.test(ch)) return "rtl";
    else if (depth === 0 && /\p{L}/u.test(ch)) return "ltr";
  }
  return null;
}

describe("shortPrice rent labels", () => {
  const ar = getT("ar");
  const en = getT("en");

  it.each(PERIODS)("Arabic %s labels isolate the number and are all right to left", (period) => {
    for (const price of PRICES) {
      const label = shortPrice(price, period, ar);
      expect(label).toBe(`${LRI}${shortNumber(price)}${PDI}${ar(`map.per.${period}`)}`);
      // Before the isolates, "450/شهر" was right to left and "1.2K/شهر" left to right (K is a strong letter).
      expect(labelDirection(label)).toBe("rtl");
    }
  });

  it("keeps the labels it draws stable (marks shown as <LRI>/<PDI>)", () => {
    const visible = (s: string) => s.replace(/\u2066/g, "<LRI>").replace(/\u2069/g, "<PDI>");
    expect(PRICES.map((p) => visible(shortPrice(p, "monthly", ar)))).toMatchInlineSnapshot(`
      [
        "<LRI>5<PDI>/شهر",
        "<LRI>45<PDI>/شهر",
        "<LRI>450<PDI>/شهر",
        "<LRI>999<PDI>/شهر",
        "<LRI>1.2K<PDI>/شهر",
        "<LRI>5.4K<PDI>/شهر",
        "<LRI>12.5K<PDI>/شهر",
        "<LRI>250K<PDI>/شهر",
        "<LRI>1.5M<PDI>/شهر",
      ]
    `);
  });

  it("leaves English labels and sale prices without marks", () => {
    expect(shortPrice(450, "monthly", en)).toBe("450/mo");
    expect(shortPrice(1_200, "yearly", en)).toBe("1.2K/yr");
    expect(shortPrice(85_000, null, ar)).toBe("85K");
    expect(shortPrice(null, null, ar)).toBe(ar("listing.types.exchange"));
  });
});
