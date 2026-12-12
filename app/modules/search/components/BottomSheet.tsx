import { useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useT } from "~/kernel";
import { useMapUi, type SheetSnap } from "~/modules/search/mapUiStore";

/** Height of the peek (handle + the list's count and sort), also the map's bottom padding below lg (SPEC §14.3). */
export const SHEET_PEEK_PX = 96;
/** Height at half: about two cards. */
export const SHEET_HALF_PX = 352;

/** Visible height of each snap point: peek 96 px, half 352 px, full (the list only; the map is hidden). */
export const SNAP_HEIGHT: Record<SheetSnap, string> = {
  peek: `${SHEET_PEEK_PX}px`,
  half: `${SHEET_HALF_PX}px`,
  full: "100%",
};
const ORDER: SheetSnap[] = ["peek", "half", "full"];
/** A drag this long (px) moves the sheet one snap point. */
const DRAG_STEP = 40;

/**
 * The 280 ms spring of the design: a cubic-bezier whose overshoot stays under 4 % of the travel. Off under
 * `prefers-reduced-motion` (`motion-reduce:transition-none`).
 */
export const SHEET_EASING = "cubic-bezier(0.3, 1.1, 0.55, 1)";

/** The next snap point for a vertical drag of `dy` px (negative = up), or the same one for a short drag. */
export function snapAfterDrag(snap: SheetSnap, dy: number): SheetSnap {
  if (Math.abs(dy) < DRAG_STEP) return snap;
  const i = Math.min(ORDER.length - 1, Math.max(0, ORDER.indexOf(snap) + (dy < 0 ? 1 : -1)));
  return ORDER[i]!;
}

/**
 * Mobile results sheet over the map (SPEC §14.3): radius 22 at the top with a grab handle, three snap points and a
 * 280 ms spring. The content scrolls only at full; at peek and half a drag anywhere on the sheet moves it (a short
 * press still reaches the card under it). Only vertical movement, so nothing mirrors in RTL.
 */
export function BottomSheet({ children }: { children: ReactNode }) {
  const t = useT();
  const snap = useMapUi((s) => s.sheet);
  const setSnap = useMapUi((s) => s.setSheet);
  const drag = useRef<{ y: number; id: number; moved: boolean } | null>(null);
  /** The last drag moved the sheet: the click that ends it is not a tap on what it started on. */
  const suppressClick = useRef(false);
  const full = snap === "full";

  const start = (e: ReactPointerEvent) => {
    drag.current = { y: e.clientY, id: e.pointerId, moved: false };
  };
  const move = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const next = snapAfterDrag(snap, e.clientY - d.y);
    if (next === snap) return;
    setSnap(next);
    drag.current = { ...d, y: e.clientY, moved: true };
  };
  const end = () => {
    if (drag.current?.moved) suppressClick.current = true;
    drag.current = null;
  };
  const handlers = { onPointerDown: start, onPointerMove: move, onPointerUp: end, onPointerCancel: end };

  return (
    <div
      data-sheet={snap}
      className="absolute inset-x-0 bottom-0 z-20 flex flex-col rounded-t-[22px] border-t border-border bg-surface shadow-[0_-8px_24px_rgb(0_0_0/0.18)] transition-[height] duration-[280ms] motion-reduce:transition-none"
      style={{ height: SNAP_HEIGHT[snap], transitionTimingFunction: SHEET_EASING, touchAction: full ? "auto" : "none" }}
      // At peek and half the whole sheet is a drag surface; at full only the handle (the list scrolls).
      {...(full ? {} : handlers)}
      onClickCapture={(e) => {
        if (!suppressClick.current) return;
        suppressClick.current = false;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {/* eslint-disable-next-line aqar/no-raw-button -- the sheet's drag handle: a full-width grab area, not a labelled button */}
      <button
        type="button"
        aria-label={t("map.sheetHandle")}
        aria-expanded={snap !== "peek"}
        className="flex h-5 w-full shrink-0 touch-none items-center justify-center"
        {...(full ? handlers : {})}
        onClick={() => setSnap(snap === "peek" ? "half" : snap === "half" ? "full" : "peek")}
      >
        <span aria-hidden="true" className="h-1 w-10 rounded-full bg-muted/50" />
      </button>
      <div className={`flex min-h-0 flex-1 flex-col ${full ? "" : "overflow-hidden [&_[data-list-scroll]]:overflow-hidden"} ${snap === "peek" ? "[&_[data-list-scroll]]:invisible" : ""}`}>{children}</div>
    </div>
  );
}
