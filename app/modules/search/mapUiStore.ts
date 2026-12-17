import { create } from "zustand";
import type { BBox } from "~/kernel/shared";
import { addSeen, loadSeen, saveSeen } from "./components/seenListings";

/**
 * Client-only UI state of the map page (SPEC §1: Zustand). Search state
 * itself lives in the URL (useMapUrlState), not here.
 */

export type NoticeKind = "rate_limited" | "load_error" | "draw_invalid" | "geo_denied" | "geo_unavailable" | "near_cleared_by_area" | "area_cleared_by_near" | "tiles_failed";

interface MapUiState {
  hoveredId: number | null;
  selectedId: number | null;
  /** A building (2+ matching units, SPEC §4.3): hovered (card ↔ pin) and opened (the building preview). */
  hoveredGroupId: string | null;
  selectedGroupId: string | null;
  /** The building card whose unit rows are open in the list. Set only by a user action (SPEC §5.4); never by a load. */
  expandedGroupId: string | null;
  drawing: boolean;
  searchAsMove: boolean;
  filtersOpen: boolean;
  notice: NoticeKind | null;
  /** Bounds to fit the map to; `key` changes on every request. */
  fit: { bbox: BBox; key: number } | undefined;
  /** A zoom step from the control rail (+1 in, -1 out); `key` changes on every request. */
  zoomStep: { delta: 1 | -1; key: number } | undefined;
  /** Listings opened on the map in this browser (their pins fade, SPEC §14.3); empty until `loadSeen` runs. */
  seen: number[];
  /** Reads the visited listings from localStorage (after hydration, so the first render matches the server's). */
  loadSeen(): void;
  /**
   * Desktop: the list pane folded away so the map fills the width (the expand-map button, SPEC §5.7). A browser
   * preference (localStorage), never in the URL or sent to the server; it never changes the search.
   */
  listCollapsed: boolean;
  setListCollapsed(on: boolean): void;
  /** Layers control: area outlines and names (on by default, SPEC §5.7). */
  outlines: boolean;
  /** Layers control: prices in the pins (on by default); off, every listing is a dot. */
  prices: boolean;
  setOutlines(on: boolean): void;
  setPrices(on: boolean): void;
  /** The list's tab: the available listings, or the aggregated closed prices (hidden until milestone 12b). */
  listTab: "available" | "closed";
  setListTab(tab: "available" | "closed"): void;
  setHovered(id: number | null): void;
  select(id: number | null): void;
  setHoveredGroup(id: string | null): void;
  /** Opens a building's preview (closes a selected listing, and the reverse). */
  selectGroup(id: string | null): void;
  /** The card's toggle: open that building's units, or close them when they are open. */
  toggleExpanded(id: string): void;
  /** A pin click opens its card's units; `null` closes (the list reloaded). */
  setExpandedGroup(id: string | null): void;
  setDrawing(on: boolean): void;
  setSearchAsMove(on: boolean): void;
  setFiltersOpen(open: boolean): void;
  setNotice(n: NoticeKind | null): void;
  fitTo(bbox: BBox): void;
  zoomBy(delta: 1 | -1): void;
}

const LIST_COLLAPSED_KEY = "aqar:list-collapsed";
function loadListCollapsed(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(LIST_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}
function saveListCollapsed(on: boolean) {
  try {
    if (on) localStorage.setItem(LIST_COLLAPSED_KEY, "1");
    else localStorage.removeItem(LIST_COLLAPSED_KEY);
  } catch {
    // Private mode or storage full: the choice lasts for this page only.
  }
}

export const useMapUi = create<MapUiState>((set) => ({
  hoveredId: null,
  selectedId: null,
  hoveredGroupId: null,
  selectedGroupId: null,
  expandedGroupId: null,
  drawing: false,
  searchAsMove: true,
  filtersOpen: false,
  notice: null,
  fit: undefined,
  zoomStep: undefined,
  seen: [],
  loadSeen: () => set({ seen: loadSeen(), listCollapsed: loadListCollapsed() }),
  listCollapsed: false,
  setListCollapsed: (listCollapsed) => {
    saveListCollapsed(listCollapsed);
    set({ listCollapsed });
  },
  outlines: true,
  setOutlines: (outlines) => set({ outlines }),
  prices: true,
  setPrices: (prices) => set({ prices }),
  listTab: "available",
  setListTab: (listTab) => set({ listTab }),
  setHovered: (hoveredId) => set({ hoveredId }),
  select: (selectedId) =>
    set((s) => {
      if (selectedId === null) return { selectedId };
      // Opening a listing marks its pin as visited.
      const seen = addSeen(s.seen, selectedId);
      saveSeen(seen);
      return { selectedId, selectedGroupId: null, seen };
    }),
  setHoveredGroup: (hoveredGroupId) => set({ hoveredGroupId }),
  selectGroup: (selectedGroupId) => set(selectedGroupId === null ? { selectedGroupId } : { selectedGroupId, selectedId: null }),
  toggleExpanded: (id) => set((s) => ({ expandedGroupId: s.expandedGroupId === id ? null : id })),
  setExpandedGroup: (expandedGroupId) => set({ expandedGroupId }),
  setDrawing: (drawing) => set({ drawing }),
  setSearchAsMove: (searchAsMove) => set({ searchAsMove }),
  setFiltersOpen: (filtersOpen) => set({ filtersOpen }),
  setNotice: (notice) => set({ notice }),
  fitTo: (bbox) => set((s) => ({ fit: { bbox, key: (s.fit?.key ?? 0) + 1 } })),
  zoomBy: (delta) => set((s) => ({ zoomStep: { delta, key: (s.zoomStep?.key ?? 0) + 1 } })),
}));
