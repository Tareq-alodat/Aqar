import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BRAND_NAME } from "../shared/brand";

/**
 * The platform name in user-facing text (SPEC §14, naming rule): always "Aqarest", in Latin letters in both
 * languages, never "AQAR", "AQAREST", "AqarEst" or a transliteration (عقارست), and never the Arabic word عقار
 * used as the platform's name.
 *
 * Allowlist: the generic Arabic word عقار / عقارات / العقار … meaning "property" is allowed everywhere it is not
 * the name. The name positions checked are those the old name took: after منصة، فريق، مشرف(و)، موظفو، مندوب،
 * رقم، عبر، من، لدى، تطبيق، موقع, or opening a string before a verb ("عقار غير متاح"). The legal company name
 * "شركة الذكاء العقاري – Aqar Intelligence" is allowed (it is not the platform name).
 */

const LOCALES = ["ar", "en"] as const;
const strings = (locale: (typeof LOCALES)[number]): Array<[string, string]> => {
  const out: Array<[string, string]> = [];
  const walk = (node: unknown, key: string) => {
    if (typeof node === "string") out.push([key, node]);
    else if (node && typeof node === "object") for (const [k, v] of Object.entries(node)) walk(v, key ? `${key}.${k}` : k);
  };
  walk(JSON.parse(readFileSync(path.join(import.meta.dirname, `${locale}.json`), "utf8")), "");
  return out;
};

/** "عقار" as a whole word (no Arabic letter glued before or after). */
const AQAR_AR = "(?<![\\u0621-\\u064A])عقار(?![\\u0621-\\u064A])";
const NAME_POSITION = new RegExp(`(?:(?:منصة|فريق|مشرف|مشرفو|موظفو|مندوب|رقم|عبر|من|لدى|تطبيق|موقع)\\s+${AQAR_AR}|^${AQAR_AR}\\s+(?:غير|متاح|يراجع|تُشغّل))`);
const WRONG_LATIN = /\bAQAR\b|\bAQAREST\b|\bAqarEst\b|\bAqar\b(?! Intelligence)/;
const TRANSLITERATED = /عقارست/;

describe.each(LOCALES)("%s locale: the platform name", (locale) => {
  const all = strings(locale);

  it("the app name is Aqarest", () => {
    expect(all.find(([k]) => k === "app.name")?.[1]).toBe(BRAND_NAME);
  });

  it("never AQAR, AQAREST, AqarEst or a bare 'Aqar' (the legal name 'Aqar Intelligence' is allowed)", () => {
    expect(all.filter(([, v]) => WRONG_LATIN.test(v)).map(([k]) => k)).toEqual([]);
  });

  it("never transliterated into Arabic script", () => {
    expect(all.filter(([, v]) => TRANSLITERATED.test(v)).map(([k]) => k)).toEqual([]);
  });

  it("never the Arabic word عقار in the name's positions (the generic 'property' is allowed)", () => {
    expect(all.filter(([, v]) => NAME_POSITION.test(v)).map(([k]) => k)).toEqual([]);
  });

  it("inside Arabic text, Aqarest is isolated with U+2068 … U+2069", () => {
    const unisolated = all.filter(([, v]) => /[ء-ي][\s(]*Aqarest|Aqarest[\s)]*[ء-ي]/.test(v.replace(/⁨Aqarest⁩/g, "")));
    expect(unisolated.map(([k]) => k)).toEqual([]);
  });
});

describe("the name check itself", () => {
  it("flags the old name and allows the generic word", () => {
    expect(NAME_POSITION.test("تُشغّل منصة عقار الشركة")).toBe(true);
    expect(NAME_POSITION.test("عقار غير متاح في موقعك بعد")).toBe(true);
    expect(NAME_POSITION.test("زارها مندوب عقار")).toBe(true);
    expect(NAME_POSITION.test("عقار واحد في هذه المنطقة")).toBe(false);
    expect(NAME_POSITION.test("{count} عقار في هذه المنطقة")).toBe(false);
    expect(NAME_POSITION.test("ابحث عن عقارك على الخريطة")).toBe(false);
    expect(WRONG_LATIN.test("AQAR edited your listing")).toBe(true);
    expect(WRONG_LATIN.test("شركة الذكاء العقاري – Aqar Intelligence")).toBe(false);
    expect(WRONG_LATIN.test("Aqarest edited your listing")).toBe(false);
  });
});
