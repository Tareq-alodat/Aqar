import type { BBox } from "~/kernel/shared";
import type { AreaSuggestion } from "./components/types";

/**
 * Area jumps (SPEC §5.6): text that names an area moves the map there; it is not a keyword filter. Pure rules,
 * shared by the search box and the map page.
 */

export type SearchTextKind = { kind: "area"; area: AreaSuggestion } | { kind: "keyword"; q: string };

/**
 * Free text typed into the search box and sent with Enter: an area when it is exactly an active area's name
 * (`exact` is decided by the suggest endpoint with the search's own normalization, so Arabic and English names
 * both count), else a keyword. When several areas have that name (a city and its governorate, two areas called
 * the same) the area wins and the first in the suggestion order is taken; the user can still add the word as a
 * keyword from the suggestion list. Picking a suggestion never goes through here: it is always an area.
 */
export function classifySearchText(text: string, suggestions: readonly AreaSuggestion[]): SearchTextKind {
  const area = suggestions.find((s) => s.exact);
  return area ? { kind: "area", area } : { kind: "keyword", q: text };
}

/** Levels the view may be zoomed out from the area's own fit before the jump area is dropped. */
export const JUMP_ZOOM_LEVELS = 2;
/** Width in pixels of a typical map pane, to estimate the zoom that fits an area. */
const PANE_PX = 640;

/** The zoom at which the area fills a typical pane (MapLibre 512 px tiles); capped to MapLibre's range. */
export function boundsZoom(bbox: BBox): number {
  const span = Math.max(bbox[2] - bbox[0], bbox[3] - bbox[1], 1e-6);
  return Math.min(22, Math.max(0, Math.log2(PANE_PX / span)));
}

/** Whether the view is centred inside the area's bounds: a jump has landed once a view is. */
export function viewInArea(view: { lng: number; lat: number }, bbox: BBox): boolean {
  return view.lng >= bbox[0] && view.lng <= bbox[2] && view.lat >= bbox[1] && view.lat <= bbox[3];
}

/**
 * Whether the view has left the area of a jump, so the area is dropped and the results follow the map: its centre
 * is outside the area's bounds, or it is zoomed out more than JUMP_ZOOM_LEVELS below the zoom that fits the area.
 * Panning or zooming inside the area keeps it. `landedZoom`: the zoom the jump landed at. A short map (with its fixed
 * controls kept clear) fits the area lower than the typical pane, and the tolerance then counts from that zoom.
 */
export function viewLeftArea(view: { lng: number; lat: number; zoom: number }, bbox: BBox, landedZoom?: number): boolean {
  const fitZoom = Math.min(boundsZoom(bbox), landedZoom ?? Number.POSITIVE_INFINITY);
  return !viewInArea(view, bbox) || view.zoom < fitZoom - JUMP_ZOOM_LEVELS;
}
