/**
 * Room that a map fit keeps clear of the fixed controls over the map (SPEC §5.1): the legend at the bottom start,
 * the zoom buttons and the layers control at the top end, the address path / jump-to row and the draw toolbar at
 * the top, the attribution at the bottom end. Each control marks itself with `data-map-reserve="<side>"`, the side
 * of the map it takes room from (the cheaper side for a corner control: the zoom buttons are narrow but tall, so
 * they take room from the end; the legend is wide but short, so it takes room from the bottom).
 *
 * Only fits use it (jump-to, breadcrumb, area click): MapLibre's own padding (`setPadding`) also moves the map's
 * centre, so a control that appears or grows (a notice, the "search this area" button) would shift the map.
 * Measured when the fit runs, so it always matches the controls on screen at that width.
 */

export type ReserveSide = "top" | "bottom" | "start" | "end";

export interface Insets {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
}

export const NO_INSETS: Insets = { top: 0, bottom: 0, left: 0, right: 0 };

/**
 * The room (px) each side of `map` must keep so that none of `overlays` covers it; hidden (zero-size) ones count for
 * nothing. "start" / "end" follow the overlay's own direction when it has one (the control rail is laid out left to
 * right in both languages), else the page's.
 */
export function overlayInsets(map: Box, overlays: ReadonlyArray<{ side: ReserveSide; rect: Box; dir?: "rtl" | "ltr" }>, dir: "rtl" | "ltr"): Insets {
  const out = { ...NO_INSETS };
  for (const { side, rect, dir: own } of overlays) {
    if (rect.width <= 0 || rect.height <= 0) continue;
    const d = own ?? dir;
    const physical = side === "start" ? (d === "ltr" ? "left" : "right") : side === "end" ? (d === "ltr" ? "right" : "left") : side;
    const depth =
      physical === "top" ? rect.bottom - map.top : physical === "bottom" ? map.bottom - rect.top : physical === "left" ? rect.right - map.left : map.right - rect.left;
    out[physical] = Math.max(out[physical], Math.round(depth));
  }
  return out;
}

const SIDES: readonly string[] = ["top", "bottom", "start", "end"];

/** Measures the marked controls inside `root` against the map element. */
export function measureOverlayInsets(root: HTMLElement, mapEl: HTMLElement, dir: "rtl" | "ltr"): Insets {
  const overlays = [...root.querySelectorAll<HTMLElement>("[data-map-reserve]")]
    .filter((el) => SIDES.includes(el.dataset.mapReserve ?? ""))
    .map((el) => ({ side: el.dataset.mapReserve as ReserveSide, rect: el.getBoundingClientRect(), dir: getComputedStyle(el).direction === "rtl" ? ("rtl" as const) : ("ltr" as const) }));
  return overlayInsets(mapEl.getBoundingClientRect(), overlays, dir);
}

/**
 * Fit padding: `base` px beyond whatever the controls take, less what the map's own padding (the results sheet,
 * the phone overlays) already keeps clear, since MapLibre adds the two.
 */
export function fitPadding(insets: Insets, mapPadding: Insets, base = 48): Insets {
  const side = (k: keyof Insets) => base + Math.max(0, insets[k] - mapPadding[k]);
  return { top: side("top"), bottom: side("bottom"), left: side("left"), right: side("right") };
}

/**
 * The boxes to fade when a pin is under them (SPEC §5.1): a marked control, or, for a full-width wrapper that lets
 * clicks through (`pointer-events: none`, e.g. the top row), each of its visible children, so a pin under the
 * wrapper's empty part does not fade the row. A control marked `data-map-no-fade` (the jump-to dropdowns and the draw /
 * "search as I move" pill, which show a state) never fades.
 */
export function fadeTargets(root: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const el of root.querySelectorAll<HTMLElement>("[data-map-reserve]")) {
    const parts = getComputedStyle(el).pointerEvents === "none" ? [...el.children].filter((c): c is HTMLElement => c instanceof HTMLElement) : [el];
    for (const part of parts) {
      if (part.hasAttribute("data-map-no-fade")) continue;
      const r = part.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) out.push(part);
    }
  }
  return out;
}

/**
 * Marks each control with `data-map-fade` while one of our pins is drawn under it; CSS (app.css) then lowers its
 * opacity, back to full while the pointer or focus is on it, so it stays visible and usable. `pinsAt` returns
 * whether a pin is drawn in a box given in map pixels.
 */
export function syncControlFade(root: HTMLElement, mapEl: HTMLElement, pinsAt: (box: [[number, number], [number, number]]) => boolean): void {
  const m = mapEl.getBoundingClientRect();
  const marked = new Set<HTMLElement>();
  for (const el of fadeTargets(root)) {
    const r = el.getBoundingClientRect();
    if (pinsAt([[r.left - m.left, r.top - m.top], [r.right - m.left, r.bottom - m.top]])) marked.add(el);
  }
  for (const el of root.querySelectorAll<HTMLElement>("[data-map-fade]")) if (!marked.has(el)) el.removeAttribute("data-map-fade");
  for (const el of marked) el.setAttribute("data-map-fade", "");
}
