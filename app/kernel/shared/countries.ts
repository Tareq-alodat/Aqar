/**
 * Countries the code supports (phone rules, currencies), as lowercase URL segments; the seeded `countries` rows.
 * Which of them are live is `countries.is_active` in the database (the map page 404s for an inactive one, the
 * API answers 400): activating a country is a settings change, not a code change.
 */
export const SITE_COUNTRIES = ["jo", "sa", "kw", "ae", "eg", "de"] as const;
export type CountrySlug = (typeof SITE_COUNTRIES)[number];
export const DEFAULT_COUNTRY: CountrySlug = "jo";

/** DB country code ("KW", padded or not) → URL segment ("kw"); null for a code the site does not support. */
export function toCountrySlug(code: string | null | undefined): CountrySlug | null {
  const slug = code?.trim().toLowerCase();
  return (SITE_COUNTRIES as readonly string[]).includes(slug ?? "") ? (slug as CountrySlug) : null;
}

/** URL segment ("jo") → DB country code ("JO"). */
export function toCountryCode(country: CountrySlug): string {
  return country.toUpperCase();
}
