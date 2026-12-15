import { useMatches } from "react-router";

/** A country whose market is live (`countries.is_active`), as the map page's loader returns it. */
export interface ActiveCountry {
  slug: string;
  nameAr: string;
  nameEn: string;
}

function isActiveCountryList(value: unknown): value is ActiveCountry[] {
  return (
    Array.isArray(value) &&
    value.every((c) => typeof c === "object" && c !== null && typeof c.slug === "string" && typeof c.nameAr === "string" && typeof c.nameEn === "string")
  );
}

/**
 * The live markets, read from the loader data of the page showing (the map page returns them as `activeCountries`).
 * The kernel reads the data's shape and never imports a module (docs/architecture/modules.md §3.3). An empty list
 * on pages that do not load them: the header then shows the current country without a switch.
 */
export function useActiveCountries(): ActiveCountry[] {
  for (const match of useMatches()) {
    const data = match.data as { activeCountries?: unknown } | undefined;
    if (data && isActiveCountryList(data.activeCountries)) return data.activeCountries;
  }
  return [];
}
