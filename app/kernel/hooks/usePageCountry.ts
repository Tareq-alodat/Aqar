import { useMatches, useParams } from "react-router";
import { DEFAULT_COUNTRY, SITE_COUNTRIES, type CountrySlug } from "~/kernel/shared/countries";

/** A loader that knows its page's country (a listing's market) returns it as `pageCountry`, like `pageLegal`. */
export interface PageCountryData {
  pageCountry?: CountrySlug;
}

function isSlug(v: unknown): v is CountrySlug {
  return typeof v === "string" && (SITE_COUNTRIES as readonly string[]).includes(v);
}

/**
 * The country the current page is about (SPEC §2.1): the URL's `:country` segment (the map), else the deepest
 * loader's `pageCountry` (a listing page: the listing's market), else the default market. Site-wide links (the
 * header's logo and "Explore", the footer's map link) open this country's map, so a Kuwait listing never links to
 * Jordan's map.
 */
export function pagePlaceCountry(param: string | undefined, loaderData: readonly unknown[]): CountrySlug {
  if (isSlug(param)) return param;
  const fromLoader = loaderData
    .map((d) => (d as PageCountryData | undefined)?.pageCountry)
    .filter(isSlug)
    .at(-1);
  return fromLoader ?? DEFAULT_COUNTRY;
}

export function usePageCountry(): CountrySlug {
  const params = useParams();
  const matches = useMatches();
  return pagePlaceCountry(
    params.country,
    matches.map((m) => m.data),
  );
}
