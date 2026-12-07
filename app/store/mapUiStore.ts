import { create } from "zustand";
import type { BBox } from "~/kernel/shared";

/**
 * Client-only UI state of the map page (SPEC §1: Zustand). Search state
 * itself lives in the URL (useMapUrlState), not here.
 */

export type SheetSnap = "peek" | "half" | "full";
export type NoticeKind = "rate_limited" | "load_error" | "draw_invalid" | "geo_denied" | "geo_unavailable" | "near_cleared_by_area" | "area_cleared_by_near";

interface MapUiState {
  hoveredId: number | null;
  selectedId: number | null;
  /** A building (2+ matching units, SPEC §4.3): hovered (card ↔ pin) and opened (the building preview). */
  hoveredGroupId: string | null;
  selectedGroupId: string | null;
  sheet: SheetSnap;
  drawing: boolean;
  searchAsMove: boolean;
  filtersOpen: boolean;
  notice: NoticeKind | null;
  /** Bounds to fit the map to; `key` changes on every request. */
  fit: { bbox: BBox; key: number } | undefined;
  setHovered(id: number | null): void;
  select(id: number | null): void;
  setHoveredGroup(id: string | null): void;
  /** Opens a building's preview (closes a selected listing, and the reverse). */
  selectGroup(id: string | null): void;
  setSheet(s: SheetSnap): void;
  setDrawing(on: boolean): void;
  setSearchAsMove(on: boolean): void;
  setFiltersOpen(open: boolean): void;
  setNotice(n: NoticeKind | null): void;
  fitTo(bbox: BBox): void;
}

export const useMapUi = create<MapUiState>((set) => ({
  hoveredId: null,
  selectedId: null,
  hoveredGroupId: null,
  selectedGroupId: null,
  sheet: "peek",
  drawing: false,
  searchAsMove: true,
  filtersOpen: false,
  notice: null,
  fit: undefined,
  setHovered: (hoveredId) => set({ hoveredId }),
  select: (selectedId) => set(selectedId === null ? { selectedId } : { selectedId, selectedGroupId: null }),
  setHoveredGroup: (hoveredGroupId) => set({ hoveredGroupId }),
  selectGroup: (selectedGroupId) => set(selectedGroupId === null ? { selectedGroupId } : { selectedGroupId, selectedId: null }),
  setSheet: (sheet) => set({ sheet }),
  setDrawing: (drawing) => set({ drawing }),
  setSearchAsMove: (searchAsMove) => set({ searchAsMove }),
  setFiltersOpen: (filtersOpen) => set({ filtersOpen }),
  setNotice: (notice) => set({ notice }),
  fitTo: (bbox) => set((s) => ({ fit: { bbox, key: (s.fit?.key ?? 0) + 1 } })),
}));
