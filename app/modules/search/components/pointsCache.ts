import { bboxContains, pointInBBox, type BBox } from "~/kernel/shared";
import { unitsOf, type PointFeature } from "./types";

/**
 * Client cache for /map/points (milestone 4 decision): points are fetched for
 * a padded area around the view; while the view stays inside it (zooming in,
 * small pans) and the filters are unchanged, nothing is refetched. A
 * truncated response (over 3,000 points) is never reused, since zooming in
 * may reveal points it left out.
 */

export interface PointsCacheEntry {
  filtersKey: string;
  bbox: BBox;
  truncated: boolean;
  features: PointFeature[];
}

export function canReuse(entry: PointsCacheEntry | null, filtersKey: string, view: BBox): entry is PointsCacheEntry {
  return entry !== null && !entry.truncated && entry.filtersKey === filtersKey && bboxContains(entry.bbox, view);
}

/** The view grown by `ratio` of its size on each side, clamped to valid coordinates. */
export function padBBox([minLng, minLat, maxLng, maxLat]: BBox, ratio = 0.25): BBox {
  const dx = (maxLng - minLng) * ratio;
  const dy = (maxLat - minLat) * ratio;
  return [Math.max(-180, minLng - dx), Math.max(-85, minLat - dy), Math.min(180, maxLng + dx), Math.min(85, maxLat + dy)];
}

/** Listings in the view: a building pin counts its matching units, like the list's total (SPEC §5.4). */
export function countInView(features: readonly PointFeature[], view: BBox): number {
  let n = 0;
  for (const f of features) if (pointInBBox(f.geometry.coordinates[0], f.geometry.coordinates[1], view)) n += unitsOf(f);
  return n;
}

/** Listings represented by these features (buildings count their units). */
export const countUnits = (features: readonly PointFeature[]): number => features.reduce((n, f) => n + unitsOf(f), 0);

/**
 * Whether the cached pins disagree with the list's total for the same search
 * (same filters key and, in the view scope, the same bounds). Cached pins can
 * outlive a data change that the list already reflects (e.g. listings
 * published, removed or reseeded while the view stayed inside the cache), so
 * the page refetches the pins when this is true. Truncated caches and other
 * searches are not compared.
 */
export function pinsDisagree(entry: PointsCacheEntry | null, filtersKey: string, view: BBox | null, listTotal: number): boolean {
  if (!entry || entry.truncated || entry.filtersKey !== filtersKey) return false;
  return (view ? countInView(entry.features, view) : countUnits(entry.features)) !== listTotal;
}

/** Coordinates rounded to 5 decimals (~1 m): the precision the API requests use, so pins and list count the same box. */
export function roundBBox(b: BBox): BBox {
  const r = (n: number) => Math.round(n * 1e5) / 1e5;
  return [r(b[0]), r(b[1]), r(b[2]), r(b[3])];
}

/**
 * The pins to draw: in the view scope only those inside the last executed search's box — the box the
 * list counts — whether "search as I move" is on or off. The padded cache is for fetching only, so a
 * pan or a zoom-out without a new search never shows pins the list does not count.
 */
export function pinsToDraw(entry: PointsCacheEntry | null, scope: string, searchBBox: BBox | null): PointFeature[] {
  if (!entry) return [];
  if (scope !== "view") return entry.features;
  if (!searchBBox) return [];
  return entry.features.filter((f) => pointInBBox(f.geometry.coordinates[0], f.geometry.coordinates[1], searchBBox));
}

/**
 * The search box after the map stops moving: the (rounded) view while "search as I move" is on;
 * otherwise the last executed search keeps its box until "Search this area".
 */
export function searchBBoxAfterMove(current: BBox | null, view: BBox, searchAsMove: boolean): BBox | null {
  return searchAsMove ? roundBBox(view) : current;
}
