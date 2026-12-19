/**
 * Which pin, building or dot the mouse hovers (SPEC §5.7), decided on every mouse move from everything under the
 * cursor. The layers that draw the active (enlarged) pin may only keep the current target: they never pick a new
 * one. MapLibre keeps a symbol queryable for a moment after its layer's filter drops it (it fades out), so an
 * enlarged pin that was just un-hovered still answers the query there; letting it choose turned the hover back
 * on for a few hundred milliseconds when the mouse rested just outside the pin (a one-off flash).
 */

/** A feature under the cursor: its hover key (`l:<id>` / `b:<group>`, or null for clusters) and whether its layer draws the active pin. */
export type HoverHit = { key: string | null; active: boolean };

/** The next hover key: the current one while anything under the cursor is it, else the topmost plain hit, else none. */
export function nextHoverKey(current: string | null, hits: readonly HoverHit[]): string | null {
  const keys = usableHits(current, hits)
    .map((h) => h.key)
    .filter((k): k is string => k !== null);
  if (current !== null && keys.includes(current)) return current;
  return keys[0] ?? null;
}

/** The hits that count: every plain hit, and an active-layer hit only when it is the current target. */
export function usableHits<T extends HoverHit>(current: string | null, hits: readonly T[]): T[] {
  return hits.filter((h) => !h.active || (current !== null && h.key === current));
}
