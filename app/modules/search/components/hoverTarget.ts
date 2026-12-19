/**
 * Which pin, building or dot the mouse hovers (SPEC §5.7), decided on every mouse move from everything under the
 * cursor. A hit on a layer that draws the active (enlarged) pin counts only when it is the current hover target or
 * a pin the map draws enlarged right now (hovered or selected). MapLibre keeps a symbol queryable for a moment
 * after its layer's filter drops it (it fades out), so an enlarged pin that was just un-hovered still answered the
 * query there; letting that ghost count turned the hover back on for a few hundred milliseconds when the mouse
 * rested just outside the pin (a one-off flash).
 */

/** A feature under the cursor: its hover key (`l:<id>` / `b:<group>`, or null for clusters) and whether its layer draws the active pin. */
export type HoverHit = { key: string | null; active: boolean };

/** The hits that count: every plain hit, and an active-layer hit only when it is the current target or drawn enlarged now. */
export function usableHits<T extends HoverHit>(current: string | null, drawn: readonly string[], hits: readonly T[]): T[] {
  return hits.filter((h) => !h.active || (h.key !== null && (h.key === current || drawn.includes(h.key))));
}

/** The next hover key: the current one while any usable hit is it, else the topmost usable hit, else none. */
export function nextHoverKey(current: string | null, drawn: readonly string[], hits: readonly HoverHit[]): string | null {
  const keys = usableHits(current, drawn, hits)
    .map((h) => h.key)
    .filter((k): k is string => k !== null);
  if (current !== null && keys.includes(current)) return current;
  return keys[0] ?? null;
}

/** The keys the active layers draw now (as `syncData` filters them): the hovered-or-selected listing and building. */
export function drawnActiveKeys(activeId: number | null, activeGroupId: string | null): string[] {
  return [...(activeId !== null ? [`l:${activeId}`] : []), ...(activeGroupId ? [`b:${activeGroupId}`] : [])];
}
