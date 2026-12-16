import { resolveEntryCountry } from "~/kernel/shared/countryChoice";
import type { CountrySlug } from "~/kernel/shared/countries";
import { currentAppEnv, isFeatureEnabled, listActiveCountries } from "../../../server/kernel";
import type { AppLoadContext } from "react-router";

/**
 * The country an entry point without one (`/`, `/:lang`) redirects to (SPEC §2.1 "Default country", §5.2): the
 * visitor's remembered choice, else the request's country (CF-IPCountry, then Accept-Language) when it is an active
 * market, else Jordan — behind `default_country_by_region`. Crawlers always get Jordan. Reads headers only: nothing
 * is stored or logged, and the IP address is never looked at (Cloudflare sends the country code alone).
 * The `?country=` override is for testing without Cloudflare, in development and staging only.
 */
export async function entryCountry(request: Request, context: AppLoadContext): Promise<CountrySlug> {
  const enabled = isFeatureEnabled("default_country_by_region");
  if (!enabled) return resolveEntryCountry({ enabled, active: [], allowOverride: false }).country;
  const active = (await listActiveCountries(context.services.db)).map((c) => c.slug);
  const h = request.headers;
  return resolveEntryCountry({
    enabled,
    active,
    cookie: h.get("Cookie"),
    userAgent: h.get("User-Agent"),
    cfIpCountry: h.get("CF-IPCountry"),
    acceptLanguage: h.get("Accept-Language"),
    override: new URL(request.url).searchParams.get("country"),
    allowOverride: currentAppEnv() !== "production",
  }).country;
}

/** The entry redirect depends on the cookie and the request's country: never cached by a shared cache. */
export const ENTRY_REDIRECT_HEADERS = { "Cache-Control": "private, no-store", Vary: "Cookie, CF-IPCountry, Accept-Language, User-Agent" } as const;
