import type { RentPeriod } from "~/kernel/shared/constants";
import type { Locale } from "~/kernel/shared/locales";

/**
 * Price formatting (SPEC §5.2, CLAUDE.md rule 5): the country's currency and
 * decimal count, Western digits in both languages (SPEC §14).
 */

const numberLocale = (locale: Locale) => (locale === "ar" ? "ar-u-nu-latn" : "en");
const cache = new Map<string, Intl.NumberFormat>();
function fmt(key: string, make: () => Intl.NumberFormat) {
  let f = cache.get(key);
  if (!f) {
    f = make();
    cache.set(key, f);
  }
  return f;
}

/** Full price, e.g. "85,000 JOD" / "85,000 د.أ.". Trailing zero decimals are dropped (85,000 not 85,000.000). */
export function formatPrice(value: number, currency: string, decimals: number, locale: Locale): string {
  return fmt(`p:${locale}:${currency}:${decimals}`, () =>
    new Intl.NumberFormat(numberLocale(locale), {
      style: "currency",
      currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: decimals,
    }),
  ).format(value);
}

/**
 * The currency's name as the price format writes it ("JOD" in English, "د.أ." in Arabic): filter labels use it so a
 * label and the prices it filters name the currency the same way (SPEC §5.3).
 */
export function currencyLabel(currency: string, locale: Locale): string {
  const parts = fmt(`p:${locale}:${currency}:0`, () =>
    new Intl.NumberFormat(numberLocale(locale), { style: "currency", currency, minimumFractionDigits: 0, maximumFractionDigits: 0 }),
  ).formatToParts(0);
  return parts.find((p) => p.type === "currency")?.value ?? currency;
}

export function formatNumber(value: number, locale: Locale, maxFractionDigits = 0): string {
  return fmt(`n:${locale}:${maxFractionDigits}`, () =>
    new Intl.NumberFormat(numberLocale(locale), { maximumFractionDigits: maxFractionDigits }),
  ).format(value);
}

/** Compact pin label: 850 → "850", 85,000 → "85K", 1,250,000 → "1.25M" (at most 3 significant digits). */
export function shortNumber(value: number): string {
  const abs = Math.abs(value);
  const scaled = (n: number, suffix: string) => {
    const digits = n >= 100 ? 0 : n >= 10 ? 1 : 2;
    return `${Number(n.toFixed(digits))}${suffix}`;
  };
  if (abs >= 1e9) return scaled(value / 1e9, "B");
  if (abs >= 1e6) return scaled(value / 1e6, "M");
  if (abs >= 1e3) return scaled(value / 1e3, "K");
  return String(Math.round(value));
}

/**
 * Pin label: "85K", "1.2M", rentals "450/mo" (suffix translated: `map.per.<period>`).
 * Exchange listings without a price get the translated "exchange" word.
 */
export function shortPrice(
  price: number | null,
  rentPeriod: RentPeriod | null,
  t: (key: string) => string,
): string {
  if (price === null) return t("listing.types.exchange");
  const base = shortNumber(price);
  if (!rentPeriod) return base;
  const per = t(`map.per.${rentPeriod}`);
  return RTL_CHAR.test(per) ? `${LRI}${base}${PDI}${per}` : `${base}${per}`;
}

/**
 * Left-to-right isolate (U+2066 … U+2069) around the number of an Arabic rent label. A map label has no
 * page direction: MapLibre takes the direction from the label's first strong character, so "450/شهر"
 * (first strong: ش) was laid out right to left and "1.2K/شهر" (first strong: K) left to right, putting
 * the number on a different side of "شهر" from pin to pin. Isolated, the number is skipped when the
 * direction is chosen, so every Arabic rent label is right to left. English labels need no marks.
 */
const LRI = "\u2066";
const PDI = "\u2069";
const RTL_CHAR = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;

/** A calendar day (`YYYY-MM-DD`, no time zone) in the reader's language, Western digits (e.g. licence expiry). */
export function formatDay(day: string, locale: Locale): string {
  const d = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-u-nu-latn" : "en", { dateStyle: "medium", timeZone: "UTC" }).format(d);
}

/** A list of short items in the page language ("a، b" in Arabic, "a, b" in English). */
export function joinList(items: string[], locale: string): string {
  return items.join(locale === "ar" ? "، " : ", ");
}
