import type { BBox } from "~/kernel/shared";

/** How far the view may reach past an area's bounds (a share of the view's own size) and still be "in" it. */
const SLACK = 0.15;
/**
 * A view centred in an area also shows it when, in one dimension, it is at most this many times the area's size: the
 * map fitted to the area (a dropdown choice, a search-box jump, a click on its outline) is wider or taller than the
 * area in the other dimension (the map's shape) and keeps room for the controls (`overlayInsets.ts`).
 */
const FIT_RATIO = 1.5;

/** Whether the map view shows the area: it lies inside the area's bounds (with `SLACK`), or it is the area fitted. */
function holdsView([aw, as, ae, an]: BBox, [w, s, e, n]: BBox): boolean {
  const dx = (e - w) * SLACK;
  const dy = (n - s) * SLACK;
  if (w >= aw - dx && s >= as - dy && e <= ae + dx && n <= an + dy) return true;
  const cx = (w + e) / 2;
  const cy = (s + n) / 2;
  if (cx < aw || cx > ae || cy < as || cy > an) return false;
  return (
    Math.min(
      (e - w) / Math.max(ae - aw, 1e-9),
      (n - s) / Math.max(an - as, 1e-9),
    ) <= FIT_RATIO
  );
}

/**
 * The place the results list is named after (SPEC §5.2 list heading): the deepest area of the address path that the
 * map view shows (inside its bounds, or the area fitted to the map), so "Properties in Amman" only while the map shows
 * Amman. At a wide zoom (the view spans several governorates, or the whole country) no area holds it and the list is
 * named after the country.
 */
export function listPlace<A extends { bbox: BBox }>(
  path: readonly A[],
  view: BBox | null,
): A | null {
  if (!view) return path.at(-1) ?? null;
  for (let i = path.length - 1; i >= 0; i--)
    if (holdsView(path[i]!.bbox, view)) return path[i]!;
  return null;
}

/**
 * The address path of the map view (SPEC §5.2): the path at the map centre up to and including `listPlace`, so the
 * results head's breadcrumb, the list heading and the governorate/city dropdowns always name the same place. At a wide
 * zoom it is empty (the country only).
 */
export function viewPath<A extends { bbox: BBox }>(
  path: readonly A[],
  view: BBox | null,
): A[] {
  const place = listPlace(path, view);
  return place ? path.slice(0, path.indexOf(place) + 1) : [];
}
