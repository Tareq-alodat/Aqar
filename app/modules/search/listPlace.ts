import type { BBox } from "~/kernel/shared";

/** How far the view may reach past an area's bounds (a share of the view's own size) and still be "in" it. */
const SLACK = 0.15;

/**
 * The place the results list is named after (SPEC §5.2 list heading): the deepest area of the address path whose
 * bounds hold the whole map view, so "Properties in Amman" only while the map shows Amman. At a wide zoom (the view
 * spans several governorates, or the whole country) no area holds it and the list is named after the country.
 */
export function listPlace<A extends { bbox: BBox }>(path: readonly A[], view: BBox | null): A | null {
  if (!view) return path.at(-1) ?? null;
  const [w, s, e, n] = view;
  const dx = (e - w) * SLACK;
  const dy = (n - s) * SLACK;
  for (let i = path.length - 1; i >= 0; i--) {
    const [aw, as, ae, an] = path[i]!.bbox;
    if (w >= aw - dx && s >= as - dy && e <= ae + dx && n <= an + dy) return path[i]!;
  }
  return null;
}
