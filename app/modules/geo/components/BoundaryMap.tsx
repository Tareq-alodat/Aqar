import { AttributionControl, LngLatBounds, Map as MapLibreMap, NavigationControl } from "maplibre-gl";
import "~/kernel/map"; // the map kit: MapLibre worker and CSS
import { useEffect, useRef } from "react";
import { ATTRIBUTION, basemapPalette, controlPosition, themeColor, transformStyle } from "~/kernel/map";
import type { Locale } from "~/kernel/shared";

export interface BoundaryMapProps {
  collection: { type: "FeatureCollection"; features: Array<{ geometry: unknown; properties: { generated: boolean; name_en_reviewed: boolean } }> };
  styleUrl: string;
  locale: Locale;
  dir: "rtl" | "ltr";
  controlLabels: Record<string, string>;
}

/** Collects every coordinate of a GeoJSON geometry into the bounds. */
function extend(bounds: LngLatBounds, coords: unknown): void {
  if (Array.isArray(coords) && typeof coords[0] === "number") bounds.extend([coords[0] as number, coords[1] as number]);
  else if (Array.isArray(coords)) for (const c of coords) extend(bounds, c);
}

/**
 * The boundaries viewer's map (SPEC §9, milestone 7g; read-only): one level's areas; generated boundaries are drawn
 * dashed in the accent outline, areas whose English name still needs review are filled in amber (accent).
 */
export default function BoundaryMap({ collection, styleUrl, locale, dir, controlLabels }: BoundaryMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!containerRef.current) return;
    const map = new MapLibreMap({ container: containerRef.current, style: styleUrl, transformStyle: transformStyle(locale, basemapPalette()), center: [36, 31.5], zoom: 6, attributionControl: false, locale: controlLabels, dragRotate: false });
    map.addControl(new NavigationControl({ showCompass: false }), controlPosition("top-end", dir));
    map.addControl(new AttributionControl({ compact: true, customAttribution: ATTRIBUTION }), controlPosition("bottom-end", dir));
    map.on("load", () => {
      const primary = themeColor("--color-primary-text");
      const accent = themeColor("--color-accent");
      map.addSource("aqar-boundaries", { type: "geojson", data: collection as never });
      map.addLayer({ id: "aqar-boundaries-fill", type: "fill", source: "aqar-boundaries", paint: { "fill-color": ["case", ["get", "name_en_reviewed"], primary, accent], "fill-opacity": ["case", ["get", "name_en_reviewed"], 0.06, 0.22] } });
      map.addLayer({ id: "aqar-boundaries-line", type: "line", source: "aqar-boundaries", filter: ["!", ["get", "generated"]], paint: { "line-color": primary, "line-width": 1.5 } });
      map.addLayer({ id: "aqar-boundaries-generated", type: "line", source: "aqar-boundaries", filter: ["get", "generated"], paint: { "line-color": primary, "line-width": 1.5, "line-dasharray": [2, 2] } });
      const bounds = new LngLatBounds();
      for (const f of collection.features) extend(bounds, (f.geometry as { coordinates?: unknown }).coordinates);
      if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 24, duration: 0 });
    });
    return () => map.remove();
  }, [collection, styleUrl, locale, dir, controlLabels]);
  return (
    <div className="absolute inset-0">
      <div ref={containerRef} className="size-full" />
    </div>
  );
}
