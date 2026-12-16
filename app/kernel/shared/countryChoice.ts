import { DEFAULT_COUNTRY, SITE_COUNTRIES, type CountrySlug } from "./countries";

/**
 * Which country a visitor lands in (SPEC §2.1 "Default country", §5.2): the entry points without a country
 * (`/`, `/ar`, `/en`) redirect (302) to the first match of
 *   1. the country in the URL — not here: a URL that names a country is never redirected;
 *   2. the country the visitor chose before (the functional `country` cookie: only the code);
 *   3. the request's country, when it is an active market: Cloudflare's `CF-IPCountry`, else the region of
 *      `Accept-Language` (`ar-KW` → Kuwait); a `?country=` override replaces both outside production;
 *   4. Jordan (`DEFAULT_COUNTRY`).
 * Steps 2–3 run only with the `default_country_by_region` flag on, and never for crawlers (they always get Jordan).
 * Country level only: no IP address, no coordinates, nothing stored or logged, nothing in events.
 *
 * Isomorphic and pure (the unit tests drive every branch); the entry loaders feed it the request.
 */

/** The functional cookie that remembers the visitor's own country choice (the code only, e.g. `kw`). */
export const COUNTRY_COOKIE = "country";
const COUNTRY_COOKIE_MAX_AGE_S = 60 * 60 * 24 * 365;

const isSiteCountry = (v: string): v is CountrySlug => (SITE_COUNTRIES as readonly string[]).includes(v);

/** A country slug from any casing (`KW`, `kw`), or null when it is not a site country. */
export function toSiteCountry(value: string | null | undefined): CountrySlug | null {
  const v = value?.trim().toLowerCase();
  return v && isSiteCountry(v) ? v : null;
}

/** The remembered choice from a `Cookie` header, or null. */
export function countryFromCookie(cookieHeader: string | null | undefined): CountrySlug | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0 || part.slice(0, eq).trim() !== COUNTRY_COOKIE) continue;
    return toSiteCountry(decodeURIComponent(part.slice(eq + 1)));
  }
  return null;
}

/**
 * The countries named by the regions of an `Accept-Language` header, by preference (`ar-KW,ar;q=0.9,en-US;q=0.8` →
 * `["kw"]`; `en-US` names no site country). Languages without a region name none.
 */
export function countriesFromAcceptLanguage(header: string | null | undefined): CountrySlug[] {
  if (!header) return [];
  const ranked = header
    .split(",")
    .slice(0, 20)
    .map((item, i) => {
      const [tag = "", ...params] = item.trim().split(";");
      const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
      const weight = q ? Number(q.slice(2)) : 1;
      return { tag: tag.trim(), weight: Number.isFinite(weight) ? weight : 0, i };
    })
    .filter((x) => x.weight > 0)
    .sort((a, b) => b.weight - a.weight || a.i - b.i);
  const out: CountrySlug[] = [];
  for (const { tag } of ranked) {
    // The region is the 2-letter subtag after the language (and an optional script): ar-KW, zh-Hant-TW.
    const region = tag.split("-").slice(1).find((s) => /^[A-Za-z]{2}$/.test(s));
    const c = toSiteCountry(region);
    if (c && !out.includes(c)) out.push(c);
  }
  return out;
}

/** Search engines and link previews: they always get the default country (no geo redirect, SPEC §6 canonical). */
const CRAWLER = /bot|crawl|spider|slurp|bingpreview|facebookexternalhit|embedly|quora link preview|whatsapp|telegrambot|discordbot|preview/i;

export function isCrawler(userAgent: string | null | undefined): boolean {
  return !userAgent || CRAWLER.test(userAgent);
}

export interface EntryCountryInput {
  /** `default_country_by_region` resolved for this request (off: always Jordan). */
  enabled: boolean;
  /** The active markets (`countries.is_active`), as slugs. */
  active: readonly string[];
  cookie?: string | null;
  userAgent?: string | null;
  /** Cloudflare's `CF-IPCountry` header (`XX` / `T1` for unknown or Tor: ignored). */
  cfIpCountry?: string | null;
  acceptLanguage?: string | null;
  /** `?country=` — honoured only when `allowOverride` (development and staging, never production). */
  override?: string | null;
  allowOverride: boolean;
}

export type EntryCountrySource = "disabled" | "crawler" | "override" | "cookie" | "cf_ip_country" | "accept_language" | "default";

/** The country an entry point without one redirects to, and which rule chose it (for the tests). */
export function resolveEntryCountry(input: EntryCountryInput): { country: CountrySlug; source: EntryCountrySource } {
  const fallback = { country: DEFAULT_COUNTRY, source: "default" as const };
  if (!input.enabled) return { country: DEFAULT_COUNTRY, source: "disabled" };
  if (isCrawler(input.userAgent)) return { country: DEFAULT_COUNTRY, source: "crawler" };
  const active = new Set(input.active.map((c) => c.toLowerCase()));
  const usable = (c: CountrySlug | null): c is CountrySlug => c !== null && active.has(c);

  if (input.allowOverride) {
    const o = toSiteCountry(input.override);
    if (usable(o)) return { country: o, source: "override" };
  }
  const chosen = countryFromCookie(input.cookie);
  if (usable(chosen)) return { country: chosen, source: "cookie" };
  const cf = toSiteCountry(input.cfIpCountry);
  if (usable(cf)) return { country: cf, source: "cf_ip_country" };
  const fromLanguage = countriesFromAcceptLanguage(input.acceptLanguage).find(usable);
  if (fromLanguage) return { country: fromLanguage, source: "accept_language" };
  return fallback;
}

/** The `Set-Cookie`/`document.cookie` value that remembers a country choice for a year. */
export function countryCookieValue(country: CountrySlug, secure: boolean): string {
  return `${COUNTRY_COOKIE}=${country}; Path=/; Max-Age=${COUNTRY_COOKIE_MAX_AGE_S}; SameSite=Lax${secure ? "; Secure" : ""}`;
}

/** Remembers the visitor's own country choice in this browser (the country selector, "near me"). Browser only. */
export function rememberCountry(country: CountrySlug): void {
  if (typeof document === "undefined") return;
  document.cookie = countryCookieValue(country, location.protocol === "https:");
}

/**
 * A route's `handle` may say how its query string carries over to another country (the map keeps the filters that do
 * not depend on the country, SPEC §5.2). Without one, the country selector opens the other country's map plainly.
 */
export interface CountrySwitchHandle {
  countrySwitchSearch(search: URLSearchParams): URLSearchParams;
}

export function isCountrySwitchHandle(handle: unknown): handle is CountrySwitchHandle {
  return typeof handle === "object" && handle !== null && typeof (handle as CountrySwitchHandle).countrySwitchSearch === "function";
}
