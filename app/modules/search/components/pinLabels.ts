import type { PointFeature } from "./types";
import { isBuildingPoint } from "./types";

/**
 * Zoom-dependent dots (SPEC §5.7, §14.3): below LABEL_ZOOM unclustered listings are dots; from LABEL_ZOOM at most
 * LABEL_MAX of them get a price pin, the rest stay dots. Which ones is decided **only by position**: nearest the
 * centre of the view first (never by price, type, lister or any other attribute; neutrality, SPEC §14.4).
 */
export const LABEL_ZOOM = 15;
export const LABEL_MAX = 40;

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
 * so the choice is stable and still depends on position alone.
 */
export function pickLabelled(features: PointFeature[], view: LabelView, max = LABEL_MAX): Set<string> {
  if (view.zoom < LABEL_ZOOM || max <= 0) return new Set();
  const [w, s, e, n] = view.bbox;
  const [clng, clat] = view.center;
  const k = Math.cos((clat * Math.PI) / 180);
  const inView = features
    .map((f) => {
      const [lng, lat] = f.geometry.coordinates;
      return { key: featureKey(f), lng, lat, d: ((lng - clng) * k) ** 2 + (lat - clat) ** 2 };
    })
    .filter((x) => x.lng >= w && x.lng <= e && x.lat >= s && x.lat <= n);
  inView.sort((a, b) => a.d - b.d || a.lng - b.lng || a.lat - b.lat);
  return new Set(inView.slice(0, max).map((x) => x.key));
}
