import type { BBox, CountrySlug } from "~/kernel/shared";

/*
 * Map links from a listing page (SPEC §10). They always name the listing's own country (its market), never the
 * default one: a Kuwait listing links to /kw/map.
 */

/**
 * The map on one area (SPEC §10 "area links", §5.2): the `area=` filter with the view fitted to the area's box, so
 * the map opens on it with its outline and only its listings. From milestone 13 the area page (§6.1) takes over.
 */
export function areaMapHref(locale: string, country: CountrySlug, area: { id: number; bbox: BBox }): string {
  const b = area.bbox;
  const lng = (b[0] + b[2]) / 2;
  const lat = (b[1] + b[3]) / 2;
  const span = Math.max(b[2] - b[0], b[3] - b[1], 0.005);
  const z = Math.max(6, Math.min(15, Math.log2(360 / span)));
  return `/${locale}/${country}/map?area=${area.id}&lat=${lat.toFixed(5)}&lng=${lng.toFixed(5)}&z=${z.toFixed(1)}`;
}

/** "View on map" from a listing (SPEC §10): its own country's map around its public point, else that map's default view. */
export function listingMapHref(locale: string, country: CountrySlug, location: { lat: number; lng: number } | null, z = 15): string {
  return location ? `/${locale}/${country}/map?lat=${location.lat}&lng=${location.lng}&z=${z}` : `/${locale}/${country}/map`;
}

