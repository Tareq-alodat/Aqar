import type { CountrySlug, Locale } from "~/kernel/shared";

/**
 * Day headers under the "newest" sort (SPEC §5.7): cards grouped by the calendar day of `published_at` in the
 * country's time zone (there is no per-user time zone setting yet), "Today" / "Yesterday" / the date, Western
 * digits. A fixed zone also keeps the server render and the browser in step.
 */
export const COUNTRY_TIME_ZONE: Record<CountrySlug, string> = {
  jo: "Asia/Amman",
  sa: "Asia/Riyadh",
  kw: "Asia/Kuwait",
  ae: "Asia/Dubai",
  eg: "Africa/Cairo",
  de: "Europe/Berlin",
};

/** `YYYY-MM-DD` of an instant in a time zone. */
export function dayKey(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);
}

export type DayLabel = { kind: "today" } | { kind: "yesterday" } | { kind: "date"; text: string };

/** The header for a day key, relative to `now`. */
export function dayLabel(key: string, now: Date, timeZone: string, locale: Locale): DayLabel {
  const today = dayKey(now, timeZone);
  if (key === today) return { kind: "today" };
  const yesterday = dayKey(new Date(Date.parse(`${today}T12:00:00Z`) - 86_400_000), timeZone);
  if (key === yesterday) return { kind: "yesterday" };
  const [y, m, d] = key.split("-").map(Number);
  const sameYear = key.slice(0, 4) === today.slice(0, 4);
  const text = new Intl.DateTimeFormat(locale === "ar" ? "ar-u-nu-latn" : "en", {
    day: "numeric",
    month: "long",
    ...(sameYear ? {} : { year: "numeric" }),
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y!, m! - 1, d!, 12)));
  return { kind: "date", text };
}

/**
 * Splits items (already in "newest" order) into runs of the same day. Items without a date join the run before
 * them (or the first run), so no card is ever moved.
 */
export function groupByDay<T extends { publishedAt: string | null }>(items: T[], timeZone: string): Array<{ key: string | null; items: T[] }> {
  const out: Array<{ key: string | null; items: T[] }> = [];
  for (const item of items) {
    const key = item.publishedAt ? dayKey(new Date(item.publishedAt), timeZone) : (out.at(-1)?.key ?? null);
    const last = out.at(-1);
    if (last && last.key === key) last.items.push(item);
    else out.push({ key, items: [item] });
  }
  return out;
}
