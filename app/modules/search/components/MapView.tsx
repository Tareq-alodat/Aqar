import {
  AttributionControl,
  Map as MapLibreMap,
  NavigationControl,
  type ExpressionSpecification,
  type FilterSpecification,
  type GeoJSONSource,
  type MapLayerMouseEvent,
} from "maplibre-gl";
import "../../../kernel/map"; // the map kit: MapLibre worker and CSS
import { useEffect, useRef } from "react";
import { TerraDraw, TerraDrawPolygonMode } from "terra-draw";
import { TerraDrawMapLibreGLAdapter } from "terra-draw-maplibre-gl-adapter";
import type { BBox } from "~/kernel/shared";
import type { Locale } from "~/kernel/shared";
import type { LngLatPair } from "~/kernel/shared";
import { ATTRIBUTION, controlPosition, isTouchOnly, OWN, transformStyle, type BasemapTint } from "../../../kernel/map";
import { BUILDING_IMAGE_EXPRESSION, buildingTextColor, makeBuildingImage, makePinImage, PIN_IMAGE_EXPRESSION, PIN_TIP_OFFSET_PX, pinTextColor, themeColor } from "../../../kernel/map";
import type { AreaLevelInfo, MapPoints, ViewChange } from "./types";

export interface MapViewProps {
  locale: Locale;
  dir: "rtl" | "ltr";
  country: string;
  styleUrl: string;
  initialView: { lng: number; lat: number; zoom: number };
  levels: AreaLevelInfo[];
  points: MapPoints;
  polygon?: LngLatPair[];
  /** Map padding (px) kept clear of the overlays: fits and the centre use the rest. */
  padding?: { top: number; bottom: number };
  /** The selected-area filter (`area=`): its outline stays highlighted (SPEC §5.2). */
  selectedArea?: { id: number; level: string } | null;
  /** Pin to emphasise (hovered card or selected pin). */
  activeId: number | null;
  /** Building pin to emphasise (hovered building card or the open building). */
  activeGroupId: string | null;
  drawing: boolean;
  /** Layers menu: the area names over the outlines, and the prices in the pins (off: plain markers). Default on. */
  showLabels?: boolean;
  showPrices?: boolean;
  /** Fit the map to these bounds when `key` changes (jump-to, breadcrumb). */
  fit?: { bbox: BBox; key: number };
  /** MapLibre control labels in the page language. */
  controlLabels: Record<string, string>;
  onViewChange(view: ViewChange): void;
  onPinClick(id: number): void;
  onPinHover(id: number | null): void;
  /** A building pin (2+ matching units, SPEC §4.3): opens the building preview. */
  onBuildingClick(groupId: string): void;
  onBuildingHover(groupId: string | null): void;
  onDrawFinish(ring: LngLatPair[]): void;
}

const SRC_POINTS = `${OWN}points`;
const SRC_POLY = `${OWN}poly`;
const SRC_SELECTED = `${OWN}selected-area`;
const areaSrc = (level: string) => `${OWN}area-${level}`;
const labelSrc = (level: string) => `${OWN}area-labels-${level}`;
const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const FONT = ["Noto Sans Bold"];

function viewOf(map: MapLibreMap): ViewChange {
  const b = map.getBounds();
  const c = map.getCenter();
  return { lng: c.lng, lat: c.lat, zoom: map.getZoom(), bbox: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] };
}

/** Basemap tint from the theme tokens (design v2): read when the style is (re)loaded, so it follows the theme. */
function basemapTint(): BasemapTint {
  return { water: themeColor("--color-map-water"), green: themeColor("--color-map-green") };
}

const hoverCase = (on: unknown, off: unknown) => ["case", ["boolean", ["feature-state", "hover"], false], on, off] as unknown as ExpressionSpecification;

/**
 * Paint of our layers from the current theme tokens (design v2). Applied when
 * the layers are added and again after a theme switch (style swaps carry the
 * layers over with the old theme's colours).
 */
function ownPaint(levels: AreaLevelInfo[]): Record<string, Record<string, unknown>> {
  const fg = themeColor("--color-foreground");
  const muted = themeColor("--color-muted");
  const primary = themeColor("--color-primary");
  const cluster = themeColor("--color-cluster");
  const onCluster = themeColor("--color-on-cluster");
  const bg = themeColor("--color-background");
  const paint: Record<string, Record<string, unknown>> = {};
  levels.forEach((lv, i) => {
    const last = i === levels.length - 1;
    // Hovered (selected) area: primary colour, 2 px outline, 8 % fill.
    paint[`${OWN}area-fill-${lv.level}`] = { "fill-color": primary, "fill-opacity": hoverCase(0.08, 0) };
    paint[`${OWN}area-line-${lv.level}`] = {
      "line-color": hoverCase(primary, last ? muted : fg),
      "line-opacity": hoverCase(1, 0.45),
      "line-width": hoverCase(2, Math.max(0.6, 2 - i * 0.6)),
    };
    paint[`${OWN}area-label-${lv.level}`] = { "text-color": fg, "text-halo-color": bg };
  });
  // Selected area (the `area=` filter): primary 2 px outline, 8 % fill, whatever the zoom.
  paint[`${OWN}selected-fill`] = { "fill-color": primary, "fill-opacity": 0.08 };
  paint[`${OWN}selected-line`] = { "line-color": primary, "line-width": 2 };
  paint[`${OWN}poly-fill`] = { "fill-color": primary, "fill-opacity": 0.08 };
  paint[`${OWN}poly-line`] = { "line-color": primary, "line-width": 2 };
  // Clusters are neutral (SPEC §14): `cluster` disc and halo, `on-cluster` count and ring; never a type colour.
  // Hover strengthens the halo instead of changing the colour.
  paint[`${OWN}cluster-halo`] = { "circle-color": cluster, "circle-opacity": hoverCase(0.3, 0.18) };
  paint[`${OWN}clusters`] = { "circle-color": cluster, "circle-stroke-color": onCluster };
  paint[`${OWN}cluster-count`] = { "text-color": onCluster };
  paint[`${OWN}pins`] = { "text-color": pinTextColor() };
  paint[`${OWN}buildings`] = { "text-color": buildingTextColor() };
  paint[`${OWN}building-active`] = { "text-color": buildingTextColor() };
  paint[`${OWN}pin-active`] = { "text-color": pinTextColor() };
  return paint;
}

function applyOwnPaint(map: MapLibreMap, levels: AreaLevelInfo[]) {
  for (const [layer, props] of Object.entries(ownPaint(levels))) {
    if (!map.getLayer(layer)) continue;
    for (const [prop, value] of Object.entries(props)) map.setPaintProperty(layer, prop as never, value as never);
  }
}

/** Cluster size grows with the number of listings it holds (a building counts its units). */
const CLUSTER_RADIUS: ExpressionSpecification = ["step", ["get", "units"], 17, 10, 21, 50, 26, 200, 32];
/** Not a cluster, not a building: a listing's price pin. */
const IS_LISTING: FilterSpecification = ["all", ["!", ["has", "point_count"]], ["!", ["has", "count"]]];
/** A building with 2+ matching units (it has `count`). */
const IS_BUILDING: FilterSpecification = ["all", ["!", ["has", "point_count"]], ["has", "count"]];

/** Adds our sources/layers (once per style; style swaps carry them over via transformStyle). */
function addOwnLayers(map: MapLibreMap, levels: AreaLevelInfo[], locale: Locale) {
  if (map.getSource(SRC_POINTS)) return;
  const paint = ownPaint(levels);
  const name: ExpressionSpecification = locale === "ar" ? ["get", "name_ar"] : ["get", "name_en"];

  levels.forEach((lv, i) => {
    const next = levels[i + 1];
    map.addSource(areaSrc(lv.level), { type: "geojson", data: EMPTY, promoteId: "id" });
    map.addSource(labelSrc(lv.level), { type: "geojson", data: EMPTY });
    map.addLayer({
      id: `${OWN}area-fill-${lv.level}`,
      type: "fill",
      source: areaSrc(lv.level),
      minzoom: lv.minZoom,
      ...(next ? { maxzoom: next.minZoom } : {}),
      paint: paint[`${OWN}area-fill-${lv.level}`],
    });
    map.addLayer({
      id: `${OWN}area-line-${lv.level}`,
      type: "line",
      source: areaSrc(lv.level),
      minzoom: lv.minZoom,
      paint: { ...paint[`${OWN}area-line-${lv.level}`], ...(i === levels.length - 1 ? { "line-dasharray": [2, 2] } : {}) },
    });
  });

  map.addSource(SRC_SELECTED, { type: "geojson", data: EMPTY });
  map.addLayer({ id: `${OWN}selected-fill`, type: "fill", source: SRC_SELECTED, paint: paint[`${OWN}selected-fill`] });
  map.addLayer({ id: `${OWN}selected-line`, type: "line", source: SRC_SELECTED, paint: paint[`${OWN}selected-line`] });

  map.addSource(SRC_POLY, { type: "geojson", data: EMPTY });
  map.addLayer({ id: `${OWN}poly-fill`, type: "fill", source: SRC_POLY, paint: paint[`${OWN}poly-fill`] });
  map.addLayer({ id: `${OWN}poly-line`, type: "line", source: SRC_POLY, paint: paint[`${OWN}poly-line`] });

  // Area names above outlines, below pins; a level's labels give way to the next level's.
  levels.forEach((lv, i) => {
    const next = levels[i + 1];
    map.addLayer({
      id: `${OWN}area-label-${lv.level}`,
      type: "symbol",
      source: labelSrc(lv.level),
      minzoom: lv.minZoom,
      ...(next ? { maxzoom: next.minZoom } : {}),
      layout: { "text-field": name, "text-font": FONT, "text-size": 13 - i, "text-padding": 4 },
      paint: { ...paint[`${OWN}area-label-${lv.level}`], "text-halo-width": 1.5, "text-opacity": 0.85 },
    });
  });

  // Clusters sum the listings they hold: a building pin counts its matching units (`units`), a listing 1.
  map.addSource(SRC_POINTS, {
    type: "geojson",
    data: EMPTY,
    cluster: true,
    clusterRadius: 48,
    clusterMaxZoom: 14,
    clusterProperties: { units: ["+", ["get", "units"]] },
  });
  map.addLayer({
    id: `${OWN}cluster-halo`,
    type: "circle",
    source: SRC_POINTS,
    filter: ["has", "point_count"],
    paint: { ...paint[`${OWN}cluster-halo`], "circle-radius": ["+", CLUSTER_RADIUS, 6] },
  });
  map.addLayer({
    id: `${OWN}clusters`,
    type: "circle",
    source: SRC_POINTS,
    filter: ["has", "point_count"],
    paint: { ...paint[`${OWN}clusters`], "circle-radius": CLUSTER_RADIUS, "circle-stroke-width": 2.5 },
  });
  map.addLayer({
    id: `${OWN}cluster-count`,
    type: "symbol",
    source: SRC_POINTS,
    filter: ["has", "point_count"],
    layout: { "text-field": ["to-string", ["get", "units"]], "text-font": FONT, "text-size": 13, "text-allow-overlap": true },
    paint: paint[`${OWN}cluster-count`],
  });
  // Callout pins: the text box sits inside the pill; lifting it by the tail's height puts the tail's tip on the listing.
  const pinLayout = (size: number) => ({
    "icon-image": PIN_IMAGE_EXPRESSION as unknown as ExpressionSpecification,
    "icon-text-fit": "both" as const,
    "icon-allow-overlap": true,
    "text-allow-overlap": true,
    "text-field": ["get", "label"] as ExpressionSpecification,
    "text-font": FONT,
    "text-size": size,
    "text-anchor": "bottom" as const,
    "text-offset": [0, -PIN_TIP_OFFSET_PX / size] as [number, number],
  });
  map.addLayer({
    id: `${OWN}pins`,
    type: "symbol",
    source: SRC_POINTS,
    filter: IS_LISTING,
    layout: pinLayout(13),
    paint: paint[`${OWN}pins`],
  });
  // Buildings: an invisible 22 px-radius disc under the pin keeps the touch target at least 44 px.
  map.addLayer({
    id: `${OWN}building-hit`,
    type: "circle",
    source: SRC_POINTS,
    filter: IS_BUILDING,
    paint: { "circle-radius": 22, "circle-opacity": 0, "circle-translate": [0, -18] },
  });
  const buildingLayout = (size: number) => ({
    ...pinLayout(size),
    "icon-image": BUILDING_IMAGE_EXPRESSION as unknown as ExpressionSpecification,
    "icon-text-fit-padding": [2, 4, 2, 4] as [number, number, number, number],
  });
  map.addLayer({
    id: `${OWN}buildings`,
    type: "symbol",
    source: SRC_POINTS,
    filter: IS_BUILDING,
    layout: buildingLayout(13),
    paint: paint[`${OWN}buildings`],
  });
  // The hovered/selected pin, drawn on top, slightly larger with a stronger shadow
  // (feature-state cannot change layout images or sizes).
  map.addLayer({
    id: `${OWN}pin-active`,
    type: "symbol",
    source: SRC_POINTS,
    filter: ["==", ["get", "id"], -1],
    layout: {
      ...pinLayout(14.5),
      "icon-image": ["concat", "aqar-pin-", ["get", "listing_type"], "-active"],
      "icon-text-fit-padding": [1, 2, 1, 2],
    },
    paint: paint[`${OWN}pin-active`],
  });
  map.addLayer({
    id: `${OWN}building-active`,
    type: "symbol",
    source: SRC_POINTS,
    filter: ["==", ["get", "group_id"], ""],
    layout: { ...buildingLayout(14.5), "icon-image": ["concat", "aqar-building-", ["get", "style"], "-active"] },
    paint: paint[`${OWN}building-active`],
  });
}

export default function MapView(props: MapViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const drawRef = useRef<TerraDraw | null>(null);
  const loadedLevels = useRef(new Set<string>());
  /** Outline collections per level, shared by the level layers and the selected-area highlight. */
  const outlines = useRef(new Map<string, Promise<OutlineFC>>());
  // Latest props for map event handlers registered once (synced before the effects below run).
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });

  // Create the map once.
  useEffect(() => {
    if (!containerRef.current) return;
    const { locale, dir, initialView, styleUrl, controlLabels } = latest.current;
    const map = new MapLibreMap({
      container: containerRef.current,
      style: styleUrl,
      center: [initialView.lng, initialView.lat],
      zoom: initialView.zoom,
      attributionControl: false,
      locale: controlLabels,
      transformStyle: transformStyle(locale, basemapTint()),
      dragRotate: false,
      pitchWithRotate: false,
      maxZoom: 18,
      minZoom: 5,
    });
    mapRef.current = map;
    // Development only: lets browser tests inspect what the map renders.
    if (import.meta.env.DEV) (window as unknown as { __aqarMap?: MapLibreMap }).__aqarMap = map;
    map.touchZoomRotate.disableRotation();
    // Zoom buttons only where there is a mouse; touch devices pinch to zoom.
    if (!isTouchOnly()) map.addControl(new NavigationControl({ showCompass: false }), controlPosition("top-end", dir));
    const pad = latest.current.padding;
    if (pad) map.setPadding({ top: pad.top, bottom: pad.bottom, left: 0, right: 0 });
    map.addControl(new AttributionControl({ compact: false, customAttribution: ATTRIBUTION }), controlPosition("bottom-end", dir));

    // Pin images are drawn on demand; MapLibre awaits the resolver for every tile that needs one
    // (the older `styleimagemissing` event only served the first tile).
    map.setMissingStyleImageResolver((id) => {
      const pin = makePinImage(id) ?? makeBuildingImage(id);
      if (pin && !map.hasImage(id)) map.addImage(id, pin.data, pin.options);
    });

    const loadOutlines = () => {
      const zoom = map.getZoom();
      for (const lv of latest.current.levels) {
        if (zoom < lv.minZoom - 1 || loadedLevels.current.has(lv.level)) continue;
        loadedLevels.current.add(lv.level);
        levelOutlines(outlines.current, latest.current.country, lv.level)
          .then((fc) => {
            (map.getSource(areaSrc(lv.level)) as GeoJSONSource | undefined)?.setData(fc as never);
            (map.getSource(labelSrc(lv.level)) as GeoJSONSource | undefined)?.setData({
              type: "FeatureCollection",
              features: fc.features.map((f) => ({ type: "Feature", geometry: { type: "Point", coordinates: f.properties.label }, properties: f.properties })),
            } as never);
          })
          .catch(() => loadedLevels.current.delete(lv.level));
      }
    };
    const showSelected = () => void syncSelected(map, outlines.current, latest.current);

    map.on("load", () => {
      addOwnLayers(map, latest.current.levels, latest.current.locale);
      syncData(map, latest.current);
      syncLayers(map, latest.current);
      loadOutlines();
      showSelected();
      latest.current.onViewChange(viewOf(map));
    });
    // After a theme swap our layers come back through transformStyle; refill outline data if it was lost.
    map.on("style.load", () => {
      if (!map.getSource(SRC_POINTS)) {
        addOwnLayers(map, latest.current.levels, latest.current.locale);
        loadedLevels.current.clear();
      } else {
        // Carried over from the previous theme: recolour for the current one.
        applyOwnPaint(map, latest.current.levels);
      }
      syncData(map, latest.current);
      syncLayers(map, latest.current);
      loadOutlines();
      showSelected();
    });
    map.on("moveend", () => {
      loadOutlines();
      latest.current.onViewChange(viewOf(map));
    });

    // Pins and clusters.
    map.on("click", `${OWN}clusters`, async (e: MapLayerMouseEvent) => {
      const f = e.features?.[0];
      const id = f?.properties?.cluster_id as number | undefined;
      if (id === undefined || f?.geometry.type !== "Point") return;
      const zoom = await (map.getSource(SRC_POINTS) as GeoJSONSource).getClusterExpansionZoom(id);
      map.easeTo({ center: f.geometry.coordinates as [number, number], zoom });
    });
    const pinId = (e: MapLayerMouseEvent) => Number(e.features?.[0]?.properties?.id);
    for (const layer of [`${OWN}pins`, `${OWN}pin-active`]) {
      map.on("click", layer, (e) => latest.current.onPinClick(pinId(e)));
      map.on("mouseenter", layer, (e) => {
        map.getCanvas().style.cursor = "pointer";
        latest.current.onPinHover(pinId(e));
      });
      map.on("mouseleave", layer, () => {
        map.getCanvas().style.cursor = "";
        latest.current.onPinHover(null);
      });
    }
    // Buildings: the preview opens on click (the pin or its 44 px touch disc).
    const groupOf = (e: MapLayerMouseEvent) => String(e.features?.[0]?.properties?.group_id ?? "");
    for (const layer of [`${OWN}buildings`, `${OWN}building-active`, `${OWN}building-hit`]) {
      map.on("click", layer, (e) => {
        const id = groupOf(e);
        if (id) latest.current.onBuildingClick(id);
      });
      map.on("mouseenter", layer, (e) => {
        map.getCanvas().style.cursor = "pointer";
        latest.current.onBuildingHover(groupOf(e) || null);
      });
      map.on("mouseleave", layer, () => {
        map.getCanvas().style.cursor = "";
        latest.current.onBuildingHover(null);
      });
    }
    // Clusters: pointer cursor and a slightly darker colour on hover.
    let hoveredCluster: number | null = null;
    const clusterHover = (id: number | null) => {
      if (hoveredCluster !== null) map.setFeatureState({ source: SRC_POINTS, id: hoveredCluster }, { hover: false });
      hoveredCluster = id;
      if (id !== null) map.setFeatureState({ source: SRC_POINTS, id }, { hover: true });
    };
    map.on("mousemove", `${OWN}clusters`, (e: MapLayerMouseEvent) => {
      map.getCanvas().style.cursor = "pointer";
      const id = e.features?.[0]?.id;
      if (typeof id === "number" && id !== hoveredCluster) clusterHover(id);
    });
    map.on("mouseleave", `${OWN}clusters`, () => {
      map.getCanvas().style.cursor = "";
      clusterHover(null);
    });

    // Areas: hover highlight; click zooms to the area (unless a pin or cluster was hit).
    let hovered: { source: string; id: number } | null = null;
    const clearHover = () => {
      if (hovered) map.setFeatureState(hovered, { hover: false });
      hovered = null;
    };
    for (const lv of latest.current.levels) {
      const layer = `${OWN}area-fill-${lv.level}`;
      map.on("mousemove", layer, (e) => {
        const id = e.features?.[0]?.id;
        if (typeof id !== "number") return;
        if (hovered?.id === id && hovered.source === areaSrc(lv.level)) return;
        clearHover();
        hovered = { source: areaSrc(lv.level), id };
        map.setFeatureState(hovered, { hover: true });
      });
      map.on("mouseleave", layer, clearHover);
      map.on("click", layer, (e) => {
        if (latest.current.drawing) return;
        const onPin = map.queryRenderedFeatures(e.point, { layers: [`${OWN}pins`, `${OWN}pin-active`, `${OWN}clusters`, `${OWN}buildings`, `${OWN}building-active`, `${OWN}building-hit`] });
        if (onPin.length) return;
        const raw = e.features?.[0]?.properties?.bbox;
        const bbox = typeof raw === "string" ? (JSON.parse(raw) as BBox) : (raw as BBox | undefined);
        if (bbox) map.fitBounds([bbox[0], bbox[1], bbox[2], bbox[3]], { padding: 48, maxZoom: 16 });
      });
    }

    // The container changes size without a window resize (the map's expand button, the page layout).
    const container = containerRef.current;
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => map.resize());
    if (container) ro?.observe(container);

    return () => {
      ro?.disconnect();
      drawRef.current?.stop();
      drawRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Data updates. Not gated on isStyleLoaded(): it is false while tiles load (e.g. right after a
  // zoom or fly), and skipping then left the old pins on the map while the list showed the new
  // search. Our sources exist from the first load on; before that, the load handler syncs.
  useEffect(() => {
    const map = mapRef.current;
    if (map?.getSource(SRC_POINTS)) syncData(map, props);
  }, [props.points, props.polygon, props.activeId, props.activeGroupId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Layers menu.
  useEffect(() => {
    const map = mapRef.current;
    if (map?.getSource(SRC_POINTS)) syncLayers(map, props);
  }, [props.showLabels, props.showPrices]); // eslint-disable-line react-hooks/exhaustive-deps

  // Selected-area outline (`area=`).
  useEffect(() => {
    const map = mapRef.current;
    // Not gated on isStyleLoaded(): it is false while tiles load (e.g. during the fit animation), and the
    // source exists from the first load on (the load/style.load handlers sync it otherwise).
    if (map?.getSource(SRC_SELECTED)) void syncSelected(map, outlines.current, props);
  }, [props.selectedArea?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Padding for the overlays.
  useEffect(() => {
    const p = props.padding;
    if (p) mapRef.current?.setPadding({ top: p.top, bottom: p.bottom, left: 0, right: 0 });
  }, [props.padding?.top, props.padding?.bottom]); // eslint-disable-line react-hooks/exhaustive-deps

  // Theme change: swap the basemap; our layers are carried over by transformStyle.
  const firstStyle = useRef(props.styleUrl);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || props.styleUrl === firstStyle.current) return;
    firstStyle.current = props.styleUrl;
    map.setStyle(props.styleUrl, { transformStyle: transformStyle(props.locale, basemapTint()) });
  }, [props.styleUrl, props.locale]);

  // Jump-to / breadcrumb.
  useEffect(() => {
    const b = props.fit?.bbox;
    if (b) mapRef.current?.fitBounds([b[0], b[1], b[2], b[3]], { padding: 48, maxZoom: 15 });
  }, [props.fit?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  // Draw to search (terra-draw polygon mode).
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!props.drawing) {
      drawRef.current?.stop();
      drawRef.current = null;
      return;
    }
    const start = () => {
      const draw = new TerraDraw({
        adapter: new TerraDrawMapLibreGLAdapter({ map }),
        modes: [new TerraDrawPolygonMode()],
      });
      draw.start();
      draw.setMode("polygon");
      draw.on("finish", (id) => {
        const feature = draw.getSnapshotFeature(id);
        if (feature?.geometry.type === "Polygon") {
          latest.current.onDrawFinish(feature.geometry.coordinates[0] as LngLatPair[]);
        }
      });
      drawRef.current = draw;
    };
    if (map.isStyleLoaded()) start();
    else map.once("idle", start);
  }, [props.drawing]);

  // MapLibre's CSS makes its container `position: relative`, so it needs a sized wrapper.
  return (
    <div className="absolute inset-0">
      <div ref={containerRef} className="size-full" />
    </div>
  );
}

const PRICE_LAYERS = [`${OWN}pins`, `${OWN}pin-active`, `${OWN}buildings`, `${OWN}building-active`];

/** The layers menu: area-name visibility, and the price text in the pins (an empty text leaves a small marker). */
function syncLayers(map: MapLibreMap, p: MapViewProps) {
  for (const lv of p.levels) {
    const id = `${OWN}area-label-${lv.level}`;
    if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", p.showLabels === false ? "none" : "visible");
  }
  const text = (p.showPrices === false ? "" : ["get", "label"]) as ExpressionSpecification;
  for (const id of PRICE_LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, "text-field", text);
}

function syncData(map: MapLibreMap, p: MapViewProps) {
  (map.getSource(SRC_POINTS) as GeoJSONSource | undefined)?.setData(p.points as never);
  (map.getSource(SRC_POLY) as GeoJSONSource | undefined)?.setData(
    (p.polygon ? { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [p.polygon] } } : EMPTY) as never,
  );
  const filter = ["all", IS_LISTING, ["==", ["get", "id"], p.activeId ?? -1]] as unknown as FilterSpecification;
  if (map.getLayer(`${OWN}pin-active`)) map.setFilter(`${OWN}pin-active`, filter);
  const building = ["all", IS_BUILDING, ["==", ["get", "group_id"], p.activeGroupId ?? ""]] as unknown as FilterSpecification;
  if (map.getLayer(`${OWN}building-active`)) map.setFilter(`${OWN}building-active`, building);
}

type OutlineFC = { type: "FeatureCollection"; features: Array<{ id?: number; properties: { id: number; label: [number, number] } & Record<string, unknown> }> };

/** Outlines of one level, fetched once per map (the server caches them too). */
function levelOutlines(cache: Map<string, Promise<OutlineFC>>, country: string, level: string): Promise<OutlineFC> {
  let hit = cache.get(level);
  if (!hit) {
    hit = fetch(`/api/v1/areas/outlines?country=${country}&level=${encodeURIComponent(level)}`).then((r) =>
      r.ok ? (r.json() as Promise<OutlineFC>) : Promise.reject(new Error(String(r.status))),
    );
    // A failed request may be retried later.
    hit.catch(() => cache.delete(level));
    cache.set(level, hit);
  }
  return hit;
}

/** Draws the selected area's outline (or nothing), whatever the zoom. */
const latestSelected = new WeakMap<MapLibreMap, number | undefined>();

async function syncSelected(map: MapLibreMap, cache: Map<string, Promise<OutlineFC>>, p: MapViewProps) {
  const source = () => map.getSource(SRC_SELECTED) as GeoJSONSource | undefined;
  const sel = p.selectedArea;
  latestSelected.set(map, sel?.id);
  if (!sel) return source()?.setData(EMPTY as never);
  try {
    const fc = await levelOutlines(cache, p.country, sel.level);
    const feature = fc.features.find((f) => f.properties.id === sel.id);
    // The selection may have changed while the outlines were loading.
    if (latestSelected.get(map) !== sel.id) return;
    source()?.setData((feature ? { type: "FeatureCollection", features: [feature] } : EMPTY) as never);
  } catch {
    // The filter still applies; only the highlight is missing.
  }
}
