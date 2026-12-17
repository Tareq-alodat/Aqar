import { toSiteCountry, type CountrySlug } from "~/kernel/shared";

/**
 * Where "near me" leads (SPEC §5.6), from the active country the location is in (`GET /api/v1/countries/at`, or the
 * search API's `near_outside_country`): this country → search here; another active one → switch to its map, centred
 * on the location; none → say Aqarest isn't available there yet and stay.
 */
export type NearMeTarget = { kind: "here" } | { kind: "switch"; country: CountrySlug } | { kind: "unavailable" };

export function nearMeTarget(at: string | null | undefined, current: CountrySlug): NearMeTarget {
  const found = toSiteCountry(at);
  if (!found) return { kind: "unavailable" };
  return found === current ? { kind: "here" } : { kind: "switch", country: found };
}
