import type { PointFeature } from "./types";
import { isBuildingPoint } from "./types";

/**
 * Zoom-dependent dots (SPEC §5.7, §14.3): below LABEL_ZOOM unclustered listings are dots; from LABEL_ZOOM at most
 * LABEL_MAX of them get a price pin, the rest stay dots. Which ones is decided **only by position**: nearest the
 * centre of the view first (never by price, type, lister or any other attribute; neutrality, SPEC §14.4).
 *
 * LABEL_ZOOM (13, neighbourhood view) is below the map's last clustering zoom (CLUSTER_MAX_ZOOM): up to that zoom
 * only the points drawn on their own (not inside a cluster) can take a pin, so a slot is never spent on a listing
 * the map is showing as part of a cluster. Whether a point is clustered depends on where the points are, nothing else.
 */
export const LABEL_ZOOM = 13;
export const LABEL_MAX = 40;
/** The map clusters points up to and including this zoom (the GeoJSON source's `clusterMaxZoom`). */
export const CLUSTER_MAX_ZOOM = 14;

/** A stable key per drawn feature: a listing `l:<id>`, a building `b:<group id>` (added to the pin data). */
export function featureKey(f: PointFeature): string {
  const p = f.properties;
  return isBuildingPoint(p) ? `b:${p.group_id}` : `l:${p.id}`;
}

export interface LabelView {
  zoom: number;
  center: [number, number];
  /** west, south, east, north */
  bbox: [number, number, number, number];
}

/**
 * The keys of the features that get a price pin in this view. Distance is measured on the screen plane
 * (longitude scaled by the cosine of the latitude); ties go to the more western, then the more southern point,
 * so the choice is stable and still depends on position alone. `drawnAlone`, when given, holds the keys of the points
 * the map draws on their own at this zoom (the rest are inside clusters): only those can take a pin.
 */
export function pickLabelled(features: PointFeature[], view: LabelView, max = LABEL_MAX, drawnAlone?: ReadonlySet<string>): Set<string> {
  if (view.zoom < LABEL_ZOOM || max <= 0) return new Set();
  const [w, s, e, n] = view.bbox;
  const [clng, clat] = view.center;
  const k = Math.cos((clat * Math.PI) / 180);
  const inView = features
    .map((f) => {
      const [lng, lat] = f.geometry.coordinates;
      return { key: featureKey(f), lng, lat, d: ((lng - clng) * k) ** 2 + (lat - clat) ** 2 };
    })
    .filter((x) => x.lng >= w && x.lng <= e && x.lat >= s && x.lat <= n && (!drawnAlone || drawnAlone.has(x.key)));
  inView.sort((a, b) => a.d - b.d || a.lng - b.lng || a.lat - b.lat);
  return new Set(inView.slice(0, max).map((x) => x.key));
}
