import type { ControlPosition, ExpressionSpecification, StyleSpecification } from "maplibre-gl";
import type { Locale } from "~/kernel/shared/locales";

/**
 * Basemap (SPEC §1, §5): OpenFreeMap styles (no API key). Labels are rewritten
 * per page language; MapLibre 6 shapes Arabic and orders RTL text itself (the
 * RTL text plugin is deprecated there and not loaded).
 */

export const DEFAULT_STYLE_URLS = {
  dark: "https://tiles.openfreemap.org/styles/dark",
  light: "https://tiles.openfreemap.org/styles/positron",
} as const;

/**
 * Required credit, always visible (also on mobile, where MapLibre would collapse it).
 * OpenFreeMap's tiles add their own "OpenFreeMap © OpenMapTiles Data from OpenStreetMap";
 * the wording "© OpenStreetMap contributors" is ours (it also covers our OSM-derived boundaries).
 */
export const ATTRIBUTION = [
  '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>',
];

/** Label in the page language, falling back to the local name. */
export function nameExpression(locale: Locale): ExpressionSpecification {
  return locale === "ar"
    ? ["coalesce", ["get", "name:ar"], ["get", "name"]]
    : ["coalesce", ["get", "name:en"], ["get", "name_en"], ["get", "name:latin"], ["get", "name"]];
}

const usesName = (v: unknown) => JSON.stringify(v ?? null).includes('"name');

/** Prefix of our own sources/layers, carried over when the basemap style is swapped (theme change). */
export const OWN = "aqar-";

/**
 * The custom basemap (SPEC §14.8, UI-2): OpenFreeMap's vector tiles drawn in the `map-*` theme tokens, so the
 * basemap is calm, quiet behind the pins and the same in both themes' structure. Colours come from app.css.
 */
export interface BasemapPalette {
  land: string;
  road: string;
  casing: string;
  label: string;
  water: string;
  green: string;
}

/** Reads the basemap palette from the current theme tokens (client only; read again when the style reloads). */
export function basemapPalette(): BasemapPalette {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return {
    land: v("--color-map-land", "#eef1ef"),
    road: v("--color-map-road", "#ffffff"),
    casing: v("--color-map-casing", "#d5dcd9"),
    label: v("--color-map-label", "#44505a"),
    water: v("--color-map-water", "#cce2ec"),
    green: v("--color-map-green", "#ddeadb"),
  };
}

type AnyLayer = StyleSpecification["layers"][number] & { "source-layer"?: string; paint?: Record<string, unknown>; layout?: Record<string, unknown> };

/** Green areas: parks and wooded or grassy land cover (OpenMapTiles `park`, `landcover`, `landuse` park ids). */
const isGreen = (layer: AnyLayer) =>
  layer["source-layer"] === "park" || /(^|_)(park|wood|grass|forest|garden|pitch|cemetery)/.test(layer.id);

/**
 * The colour a basemap layer takes in the palette, by what it draws (its source layer, then its id), so it works
 * for OpenFreeMap's positron and dark styles alike. Undefined: leave the layer as it is (icons, extrusions).
 */
export function basemapPaint(layer: AnyLayer, p: BasemapPalette): Record<string, unknown> | undefined {
  const src = layer["source-layer"] ?? "";
  const id = layer.id;
  switch (layer.type) {
    case "background":
      return { "background-color": p.land };
    case "fill":
      if (src === "water" || id.startsWith("water")) return { "fill-color": p.water };
      if (isGreen(layer)) return { "fill-color": p.green };
      // Buildings: a faint casing tone, so streets read without competing with the pins.
      if (src === "building" || id.startsWith("building")) return { "fill-color": p.casing, "fill-outline-color": p.casing };
      if (src === "transportation" || src === "aeroway") return { "fill-color": p.road };
      return { "fill-color": p.land };
    case "line":
      if (src === "waterway" || id.startsWith("waterway") || src === "water") return { "line-color": p.water };
      if (src === "boundary" || id.startsWith("boundary")) return { "line-color": p.label };
      if (src === "transportation" || src === "aeroway" || /^(highway|road|bridge|tunnel|railway|aeroway)/.test(id)) {
        return { "line-color": /casing|rail/.test(id) ? p.casing : p.road };
      }
      return { "line-color": p.casing };
    case "symbol":
      if (!layer.layout?.["text-field"]) return undefined;
      return { "text-color": p.label, "text-halo-color": p.land };
    default:
      return undefined;
  }
}

/**
 * Basemap labels in one language (OpenFreeMap shows Latin + local names together), the basemap redrawn in the
 * palette's colours (UI-2), and our own sources/layers kept across style swaps.
 */
export function transformStyle(locale: Locale, palette?: BasemapPalette) {
  return (previous: StyleSpecification | undefined, next: StyleSpecification): StyleSpecification => {
    const layers = next.layers.map((original) => {
      let layer = original as AnyLayer;
      const paint = palette ? basemapPaint(layer, palette) : undefined;
      if (paint) layer = { ...layer, paint: { ...layer.paint, ...paint } } as AnyLayer;
      if (layer.type !== "symbol" || !usesName(layer.layout?.["text-field"])) return layer as StyleSpecification["layers"][number];
      return { ...layer, layout: { ...layer.layout, "text-field": nameExpression(locale) } } as StyleSpecification["layers"][number];
    });
    if (!previous) return { ...next, layers };
    const ownSources = Object.fromEntries(Object.entries(previous.sources).filter(([id]) => id.startsWith(OWN)));
    const ownLayers = previous.layers.filter((l) => l.id.startsWith(OWN));
    return { ...next, sources: { ...next.sources, ...ownSources }, layers: [...layers, ...ownLayers] };
  };
}

export type LogicalPosition = "top-start" | "top-end" | "bottom-start" | "bottom-end";

/** MapLibre control corners are physical; map them from logical ones so controls mirror in RTL. */
export function controlPosition(position: LogicalPosition, dir: "rtl" | "ltr"): ControlPosition {
  const [vertical, side] = position.split("-") as ["top" | "bottom", "start" | "end"];
  const physical = (side === "start") === (dir === "ltr") ? "left" : "right";
  return `${vertical}-${physical}` as ControlPosition;
}

/** Touch-only devices (no hover, coarse pointer): they pinch to zoom, so the +/− buttons are left out. */
export function isTouchOnly(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(hover: none) and (pointer: coarse)").matches;
}
