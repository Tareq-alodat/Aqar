import type { BBox, LngLatPair } from "~/kernel/shared";

/**
 * The bounds of a drawn polygon (SPEC §5.2 "Re-center"): the map fits to them like an area jump, without touching
 * the search. Drawn areas stay inside one country, so they never cross the antimeridian.
 */
export function ringBBox(ring: readonly LngLatPair[]): BBox | null {
  if (ring.length === 0) return null;
  let [w, s] = ring[0]!;
  let [e, n] = ring[0]!;
  for (const [lng, lat] of ring) {
    if (lng < w) w = lng;
    if (lng > e) e = lng;
    if (lat < s) s = lat;
    if (lat > n) n = lat;
  }
  return [w, s, e, n];
}
