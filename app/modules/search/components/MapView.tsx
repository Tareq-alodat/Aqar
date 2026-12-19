import {
  AttributionControl,
  Map as MapLibreMap,
  type ExpressionSpecification,
  type FilterSpecification,
  type GeoJSONSource,
  type MapLayerMouseEvent,
  type MapGeoJSONFeature,
} from "maplibre-gl";
import "../../../kernel/map"; // the map kit: MapLibre worker and CSS
import { useEffect, useRef, type RefObject } from "react";
import { TerraDraw, TerraDrawPolygonMode } from "terra-draw";
import { TerraDrawMapLibreGLAdapter } from "terra-draw-maplibre-gl-adapter";
import type { BBox } from "~/kernel/shared";
import type { Locale } from "~/kernel/shared";
import type { LngLatPair } from "~/kernel/shared";
import { ATTRIBUTION, basemapPalette, controlPosition, OWN, transformStyle } from "../../../kernel/map";
import {
  ACTIVE_SCALE,
  buildingImageExpression,
  buildingTextColor,
  DOT_IMAGE_EXPRESSION,
  makeMarkerImage,
  PIN_TEXT_MAX_WIDTH,
  PIN_TEXT_SIZE,
  PIN_TIP_OFFSET_PX,
  pinImageExpression,
  pinTextColor,
  SEEN_OPACITY,
  themeColor,
} from "../../../kernel/map";
import { drawnActiveKeys, nextHoverKey } from "./hoverTarget";
import { CLUSTER_MAX_ZOOM, LABEL_MAX, LABEL_ZOOM, pickLabelled } from "./pinLabels";
import { fitPadding, measureOverlayInsets, NO_INSETS, syncControlFade } from "./overlayInsets";
import type { AreaLevelInfo, MapPoints, ViewChange } from "./types";
import { rememberMapSize } from "../mapSize";
import { useMapUi } from "../mapUiStore";

export interface MapViewProps {
  locale: Locale;
  dir: "rtl" | "ltr";
  country: string;
  styleUrl: string;
  initialView: { lng: number; lat: number; zoom: number };
  levels: AreaLevelInfo[];
  points: MapPoints;
  polygon?: LngLatPair[];
  /** Map padding (px) kept clear of overlays and the results sheet: fits and the centre use the rest. */
  padding?: { top: number; bottom: number };
  /**
   * The element holding the map and its fixed controls (`data-map-reserve`, overlayInsets.ts): fits keep their
   * bounds clear of those controls.
   */
  overlayRoot?: RefObject<HTMLElement | null>;
  /** The selected-area filter (`area=`): its outline stays highlighted (SPEC §5.2). */
  selectedArea?: { id: number; level: string } | null;
  /** Pin to emphasise (hovered card or selected pin). */
  activeId: number | null;
  /** Building pin to emphasise (hovered building card or the open building). */
  activeGroupId: string | null;
  /** Listings opened in this browser: their pins fade (SPEC §14.3). */
  seenIds: readonly number[];
  drawing: boolean;
  /** Fit the map to these bounds when `key` changes (jump-to, breadcrumb). */
  fit?: { bbox: BBox; key: number };
  /** MapLibre control labels in the page language. */
  controlLabels: Record<string, string>;
  onViewChange(view: ViewChange): void;
  /** The view right after the map is created, before the style and tiles load (defaults to `onViewChange`). */
  onInitialView?(view: ViewChange): void;
  onPinClick(id: number): void;
  onPinHover(id: number | null): void;
  /** A building pin (2+ matching units, SPEC §4.3): opens the building preview. */
  onBuildingClick(groupId: string): void;
  onBuildingHover(groupId: string | null): void;
  onDrawFinish(ring: LngLatPair[]): void;
  /** Basemap tiles failed to load (design State-Error: "some map tiles did not load"). */
  onTileError?(): void;
  /** The layers control's "Area outlines and names" (SPEC §5.7); on unless turned off. */
  outlines?: boolean;
  /** The layers control's "Prices in the pins": off, every listing is drawn as a dot (no price pins). */
  showPrices?: boolean;
  /** The first pins request has answered (or failed): `points` is a real answer, not the empty start. */
  pointsReady?: boolean;
  /** Once, when that first answer is drawn on the map (the page's loading overlay stays until then). */
  onPointsDrawn?(): void;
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
  // Clusters are neutral (SPEC §14.3): a `cluster` disc with a two-step halo and an `on-cluster` count; never a
  // type colour. Hover strengthens the halo instead of changing the colour.
  paint[`${OWN}cluster-halo-outer`] = { "circle-color": cluster, "circle-opacity": hoverCase(0.16, 0.1) };
  paint[`${OWN}cluster-halo`] = { "circle-color": cluster, "circle-opacity": hoverCase(0.36, 0.24) };
  paint[`${OWN}clusters`] = { "circle-color": cluster };
  paint[`${OWN}cluster-count`] = { "text-color": onCluster };
  // Visited pins and dots fade to 72 % (feature-state `seen`); the selected pin never does.
  const seen = ["case", ["boolean", ["feature-state", "seen"], false], SEEN_OPACITY, 1] as unknown as ExpressionSpecification;
  paint[`${OWN}dots`] = { "icon-opacity": seen };
  paint[`${OWN}pins`] = { "text-color": pinTextColor(), "icon-opacity": seen, "text-opacity": seen };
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

/** Cluster discs are 36 / 44 / 58 px (fewer than 10, fewer than 50, 50+ listings; a building counts its units). */
const CLUSTER_RADIUS: ExpressionSpecification = ["step", ["get", "units"], 18, 10, 22, 50, 29];
const CLUSTER_TEXT: ExpressionSpecification = ["step", ["get", "units"], 13, 10, 14, 50, 16];
/** Not a cluster, not a building: a listing's price pin. */
const IS_LISTING: FilterSpecification = ["all", ["!", ["has", "point_count"]], ["!", ["has", "count"]]];
/** A building with 2+ matching units (it has `count`). */
const IS_BUILDING: FilterSpecification = ["all", ["!", ["has", "point_count"]], ["has", "count"]];
/** Not a cluster: a listing or a building. */
const UNCLUSTERED: FilterSpecification = ["!", ["has", "point_count"]];
/** The feature's key (pinLabels.ts) is one of `keys`. */
const keyIn = (keys: readonly string[]) => ["in", ["get", "key"], ["literal", keys]] as unknown as FilterSpecification;
/** Price pins: the labelled listings (pinLabels.ts); dots: every other unclustered feature except the active one. */
const pinsFilter = (labelled: readonly string[]) => ["all", IS_LISTING, keyIn(labelled)] as unknown as FilterSpecification;
const buildingsFilter = (labelled: readonly string[]) => ["all", IS_BUILDING, keyIn(labelled)] as unknown as FilterSpecification;
const dotsFilter = (hidden: readonly string[]) => ["all", UNCLUSTERED, ["!", keyIn(hidden)]] as unknown as FilterSpecification;
/** The layers that draw the active (enlarged) pin: a hit there counts only for the target or a pin drawn enlarged (hoverTarget.ts). */
const ACTIVE_LAYERS = new Set([`${OWN}pin-active`, `${OWN}building-active`]);
/** Layers that set the hovered pin or building, topmost first (the active pin wins over what it covers). */
const HOVER_LAYERS = [`${OWN}pin-active`, `${OWN}building-active`, `${OWN}pins`, `${OWN}buildings`, `${OWN}building-hit`, `${OWN}dots`, `${OWN}dot-hit`];
/** Dots grow slightly with zoom (SPEC §5.7). */
const DOT_SIZE: ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 10, 0.85, 14, 1, 18, 1.3];

/** Adds our sources/layers (once per style; style swaps carry them over via transformStyle). */
function addOwnLayers(map: MapLibreMap, levels: AreaLevelInfo[], locale: Locale, dir: "rtl" | "ltr") {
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
    clusterMaxZoom: CLUSTER_MAX_ZOOM,
    clusterProperties: { units: ["+", ["get", "units"]] },
  });
  map.addLayer({
    id: `${OWN}cluster-halo-outer`,
    type: "circle",
    source: SRC_POINTS,
    filter: ["has", "point_count"],
    paint: { ...paint[`${OWN}cluster-halo-outer`], "circle-radius": ["+", CLUSTER_RADIUS, 9] },
  });
  map.addLayer({
    id: `${OWN}cluster-halo`,
    type: "circle",
    source: SRC_POINTS,
    filter: ["has", "point_count"],
    paint: { ...paint[`${OWN}cluster-halo`], "circle-radius": ["+", CLUSTER_RADIUS, 5] },
  });
  map.addLayer({
    id: `${OWN}clusters`,
    type: "circle",
    source: SRC_POINTS,
    filter: ["has", "point_count"],
    paint: { ...paint[`${OWN}clusters`], "circle-radius": CLUSTER_RADIUS },
  });
  map.addLayer({
    id: `${OWN}cluster-count`,
    type: "symbol",
    source: SRC_POINTS,
    filter: ["has", "point_count"],
    layout: { "text-field": ["to-string", ["get", "units"]], "text-font": FONT, "text-size": CLUSTER_TEXT, "text-allow-overlap": true },
    paint: paint[`${OWN}cluster-count`],
  });
  // Dots: every unclustered listing or building without a price pin. An invisible 22 px-radius disc keeps the
  // touch target at least 44 px.
  map.addLayer({
    id: `${OWN}dot-hit`,
    type: "circle",
    source: SRC_POINTS,
    filter: dotsFilter([]),
    paint: { "circle-radius": 22, "circle-opacity": 0 },
  });
  map.addLayer({
    id: `${OWN}dots`,
    type: "symbol",
    source: SRC_POINTS,
    filter: dotsFilter([]),
    layout: { "icon-image": DOT_IMAGE_EXPRESSION, "icon-size": DOT_SIZE, "icon-allow-overlap": true, "icon-ignore-placement": true },
    paint: paint[`${OWN}dots`],
  });
  // Price pins: the label box sits inside the shape; lifting it by the tail's height puts the tail's tip on the listing.
  // The selected pin is the same image 1.15× larger (pins.ts) with its label scaled to match.
  const pinLayout = (image: ExpressionSpecification, size: number) => ({
    "icon-image": image,
    "icon-text-fit": "both" as const,
    "icon-allow-overlap": true,
    "text-allow-overlap": true,
    "text-field": ["get", "label"] as ExpressionSpecification,
    "text-font": FONT,
    "text-size": size,
    "text-max-width": PIN_TEXT_MAX_WIDTH,
    "text-anchor": "bottom" as const,
    "text-offset": [0, -PIN_TIP_OFFSET_PX / PIN_TEXT_SIZE] as [number, number],
  });
  const activeSize = PIN_TEXT_SIZE * ACTIVE_SCALE;
  map.addLayer({
    id: `${OWN}pins`,
    type: "symbol",
    source: SRC_POINTS,
    filter: pinsFilter([]),
    layout: pinLayout(pinImageExpression("plain", dir), PIN_TEXT_SIZE),
    paint: paint[`${OWN}pins`],
  });
  // Buildings: an invisible 22 px-radius disc under the pin keeps the touch target at least 44 px.
  map.addLayer({
    id: `${OWN}building-hit`,
    type: "circle",
    source: SRC_POINTS,
    filter: buildingsFilter([]),
    paint: { "circle-radius": 22, "circle-opacity": 0, "circle-translate": [0, -18] },
  });
  map.addLayer({
    id: `${OWN}buildings`,
    type: "symbol",
    source: SRC_POINTS,
    filter: buildingsFilter([]),
    layout: pinLayout(buildingImageExpression("plain", dir), PIN_TEXT_SIZE),
    paint: paint[`${OWN}buildings`],
  });
  // The hovered/selected pin, drawn on top whatever the zoom (a dot becomes its price pin while it is active).
  map.addLayer({
    id: `${OWN}pin-active`,
    type: "symbol",
    source: SRC_POINTS,
    filter: ["==", ["get", "id"], -1],
    layout: pinLayout(pinImageExpression("active", dir), activeSize),
    paint: paint[`${OWN}pin-active`],
  });
  map.addLayer({
    id: `${OWN}building-active`,
    type: "symbol",
    source: SRC_POINTS,
    filter: ["==", ["get", "group_id"], ""],
    layout: pinLayout(buildingImageExpression("active", dir), activeSize),
    paint: paint[`${OWN}building-active`],
  });
}

/** A fit's padding: 48 px beyond the fixed controls over the map (overlayInsets.ts). */
function fitPaddingFor(map: MapLibreMap, props: MapViewProps) {
  const root = props.overlayRoot?.current;
  const insets = root ? measureOverlayInsets(root, map.getContainer(), props.dir) : NO_INSETS;
  const p = map.getPadding();
  return fitPadding(insets, { top: p.top ?? 0, bottom: p.bottom ?? 0, left: p.left ?? 0, right: p.right ?? 0 });
}

export default function MapView(props: MapViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const drawRef = useRef<TerraDraw | null>(null);
  const loadedLevels = useRef(new Set<string>());
  /** Outline collections per level, shared by the level layers and the selected-area highlight. */
  const outlines = useRef(new Map<string, Promise<OutlineFC>>());
  /** Keys of the features drawn as price pins in this view (pinLabels.ts). */
  const labelled = useRef<string[]>([]);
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
      transformStyle: transformStyle(locale, basemapPalette()),
      dragRotate: false,
      pitchWithRotate: false,
      maxZoom: 18,
      minZoom: 5,
    });
    mapRef.current = map;
    // The view is known as soon as the map exists (its container gives the size): search it now, in parallel with
    // the basemap. Waiting for "load" waited for the style and the first tiles too, seconds on a phone network.
    // Only the search: the URL is written from "load" on as before (a navigation then would also close an open menu).
    (latest.current.onInitialView ?? latest.current.onViewChange)(viewOf(map));
    // Development only: lets browser tests inspect what the map renders.
    if (import.meta.env.DEV) (window as unknown as { __aqarMap?: MapLibreMap }).__aqarMap = map;
    map.touchZoomRotate.disableRotation();
    // The zoom buttons are the page's control rail (MapRail), not MapLibre's: see the zoomStep effect below.
    const pad = latest.current.padding;
    if (pad) map.setPadding({ top: pad.top, bottom: pad.bottom, left: 0, right: 0 });
    map.addControl(new AttributionControl({ compact: false, customAttribution: ATTRIBUTION }), controlPosition("bottom-end", dir));
    map.getContainer().querySelector(".maplibregl-ctrl-attrib")?.setAttribute("data-map-reserve", "bottom");

    // Pin images are drawn on demand; MapLibre awaits the resolver for every tile that needs one
    // (the older `styleimagemissing` event only served the first tile).
    map.setMissingStyleImageResolver((id) => {
      const image = makeMarkerImage(id);
      if (image && !map.hasImage(id)) map.addImage(id, image.data, image.options);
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
    // Load / theme swap: the source is new, so its data is set again.
    const sync = () => {
      lastPoints.delete(map);
      labelled.current = labelledKeys(map, latest.current);
      syncData(map, latest.current, labelled.current);
    };

    map.on("load", () => {
      addOwnLayers(map, latest.current.levels, latest.current.locale, latest.current.dir);
      watchFirstDraw(map);
      sync();
      loadOutlines();
      showSelected();
      latest.current.onViewChange(viewOf(map));
      // The next server render counts the view at this size (stable count, mapSize.ts).
      rememberMapSize({ width: map.getContainer().clientWidth, height: map.getContainer().clientHeight });
    });
    // After a theme swap our layers come back through transformStyle; refill outline data if it was lost.
    map.on("style.load", () => {
      if (!map.getSource(SRC_POINTS)) {
        addOwnLayers(map, latest.current.levels, latest.current.locale, latest.current.dir);
        loadedLevels.current.clear();
      } else {
        // Carried over from the previous theme: recolour for the current one.
        applyOwnPaint(map, latest.current.levels);
      }
      // The first style load comes before "load" (which also waits for the basemap tiles): pins can show from here.
      watchFirstDraw(map);
      sync();
      loadOutlines();
      showSelected();
    });
    // A basemap tile that failed (not our own GeoJSON sources): tell the page once a minute at most.
    let lastTileError = 0;
    map.on("error", (ev) => {
      const e = ev as unknown as { sourceId?: string; tile?: unknown };
      if (!e.tile || !e.sourceId || e.sourceId.startsWith(OWN)) return;
      const now = Date.now();
      if (now - lastTileError < 60_000) return;
      lastTileError = now;
      latest.current.onTileError?.();
    });
    // Which pins get a label depends on the view (nearest the centre first) and, up to the last clustering zoom,
    // on which points are drawn on their own: relabel after a move and once the clustered tiles are ready.
    const relabel = () => {
      const next = labelledKeys(map, latest.current);
      if (!sameKeys(next, labelled.current)) {
        labelled.current = next;
        syncData(map, latest.current, next);
      }
    };
    map.on("sourcedata", (e) => {
      if (e.sourceId === SRC_POINTS && e.isSourceLoaded && map.getZoom() < CLUSTER_MAX_ZOOM + 1) relabel();
    });
    // A fixed control with a pin under it fades (overlayInsets.ts, app.css): checked once per frame while the map
    // moves and once it settles (new pins, a resize).
    const FADE_LAYERS = [`${OWN}pins`, `${OWN}pin-active`, `${OWN}buildings`, `${OWN}building-active`, `${OWN}dots`, `${OWN}clusters`];
    let fadeFrame = 0;
    const scheduleFade = () => {
      if (fadeFrame) return;
      fadeFrame = requestAnimationFrame(() => {
        fadeFrame = 0;
        const root = latest.current.overlayRoot?.current;
        if (!root || !map.getLayer(`${OWN}pins`)) return;
        syncControlFade(root, map.getContainer(), (box) => map.queryRenderedFeatures(box, { layers: FADE_LAYERS }).length > 0);
      });
    };
    map.on("move", scheduleFade);
    map.on("idle", scheduleFade);
    map.on("moveend", () => {
      relabel();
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
    // Dots: a listing's opens like its pin, a building's like the building pin.
    for (const layer of [`${OWN}dots`, `${OWN}dot-hit`]) {
      map.on("click", layer, (e) => {
        const props = e.features?.[0]?.properties;
        if (props?.count !== undefined && props.group_id) latest.current.onBuildingClick(String(props.group_id));
        else if (props?.id !== undefined) latest.current.onPinClick(Number(props.id));
      });
    }
    for (const layer of [`${OWN}pins`, `${OWN}pin-active`]) map.on("click", layer, (e) => latest.current.onPinClick(pinId(e)));
    // Buildings: the preview opens on click (the pin or its 44 px touch disc).
    const groupOf = (e: MapLayerMouseEvent) => String(e.features?.[0]?.properties?.group_id ?? "");
    for (const layer of [`${OWN}buildings`, `${OWN}building-active`, `${OWN}building-hit`]) {
      map.on("click", layer, (e) => {
        const id = groupOf(e);
        if (id) latest.current.onBuildingClick(id);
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

    // Pins, buildings and dots: one hover target, decided on every mouse move from everything under the cursor.
    // Per-layer mouseenter/mouseleave flickered: the active pin is drawn larger and above the point while its dot
    // and hit disc were hidden, so the cursor left the hit area the moment it became active, which cleared the
    // hover, which brought the dot back under the cursor (grow, leave, shrink, enter…). Now the hit discs stay
    // and the current target is kept while it is still anywhere under the cursor, so the hovered area only grows.
    let hoverKey: string | null = null;
    const setHoverKey = (key: string | null) => {
      if (key === hoverKey) return;
      hoverKey = key;
      latest.current.onPinHover(key?.startsWith("l:") ? Number(key.slice(2)) : null);
      latest.current.onBuildingHover(key?.startsWith("b:") ? key.slice(2) : null);
    };
    const hoverKeyOf = (f: MapGeoJSONFeature): string | null => {
      const p = f.properties;
      if (p?.count !== undefined && p.group_id) return `b:${String(p.group_id)}`;
      if (p?.id !== undefined && p.count === undefined) return `l:${Number(p.id)}`;
      return null;
    };
    map.on("mousemove", (e) => {
      const layers = HOVER_LAYERS.filter((l) => map.getLayer(l));
      const under = map.queryRenderedFeatures(e.point, { layers: [...layers, `${OWN}clusters`] });
      // An enlarged pin counts only while it is the target or drawn enlarged (hoverTarget.ts): a just un-hovered one
      // still answers the query while it fades out.
      const drawn = drawnActiveKeys(latest.current.activeId, latest.current.activeGroupId);
      const hits = under.map((f) => ({ key: hoverKeyOf(f), active: ACTIVE_LAYERS.has(f.layer.id) }));
      setHoverKey(nextHoverKey(hoverKey, drawn, hits));
      map.getCanvas().style.cursor = under.length ? "pointer" : "";
    });
    map.on("mouseout", () => {
      setHoverKey(null);
      map.getCanvas().style.cursor = "";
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
        const onPin = map.queryRenderedFeatures(e.point, {
          layers: [`${OWN}pins`, `${OWN}pin-active`, `${OWN}clusters`, `${OWN}buildings`, `${OWN}building-active`, `${OWN}building-hit`, `${OWN}dots`, `${OWN}dot-hit`],
        });
        if (onPin.length) return;
        const raw = e.features?.[0]?.properties?.bbox;
        const bbox = typeof raw === "string" ? (JSON.parse(raw) as BBox) : (raw as BBox | undefined);
        if (bbox) map.fitBounds([bbox[0], bbox[1], bbox[2], bbox[3]], { padding: fitPaddingFor(map, latest.current), maxZoom: 16 });
      });
    }

    return () => {
      cancelAnimationFrame(fadeFrame);
      drawRef.current?.stop();
      drawRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  /**
   * First draw (SPEC §5.2 map first load): once the first pins answer is in and our points source exists, wait until
   * MapLibre has processed that data and rendered it, then tell the page so its loading overlay goes. Armed before the
   * data is set (the next setData is forced), so the "content" event of that very data is the one that counts.
   */
  const firstDraw = useRef<"waiting" | "armed" | "done">("waiting");
  function watchFirstDraw(map: MapLibreMap) {
    if (firstDraw.current !== "waiting" || !latest.current.pointsReady || !map.getSource(SRC_POINTS)) return;
    firstDraw.current = "armed";
    lastPoints.delete(map);
    let content = false;
    const onData = (e: { sourceId?: string; sourceDataType?: string }) => {
      if (e.sourceId === SRC_POINTS && e.sourceDataType === "content") content = true;
    };
    const onRender = () => {
      if (!content || !map.isSourceLoaded(SRC_POINTS)) return;
      map.off("sourcedata", onData);
      map.off("render", onRender);
      firstDraw.current = "done";
      latest.current.onPointsDrawn?.();
    };
    map.on("sourcedata", onData);
    map.on("render", onRender);
  }

  // Data updates. Not gated on isStyleLoaded(): it is false while tiles load (e.g. right after a
  // zoom or fly), and skipping then left the old pins on the map while the list showed the new
  // search. Our sources exist from the first load on; before that, the load handler syncs.
  useEffect(() => {
    const map = mapRef.current;
    if (!map?.getSource(SRC_POINTS)) return;
    watchFirstDraw(map);
    labelled.current = labelledKeys(map, props);
    syncData(map, props, labelled.current);
  }, [props.points, props.polygon, props.activeId, props.activeGroupId, props.seenIds, props.showPrices, props.pointsReady]); // eslint-disable-line react-hooks/exhaustive-deps

  // Selected-area outline (`area=`).
  useEffect(() => {
    const map = mapRef.current;
    // Not gated on isStyleLoaded(): it is false while tiles load (e.g. during the fit animation), and the
    // source exists from the first load on (the load/style.load handlers sync it otherwise).
    if (map?.getSource(SRC_SELECTED)) void syncSelected(map, outlines.current, props);
  }, [props.selectedArea?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Padding for overlays (below md) and the results sheet (below lg).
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
    map.setStyle(props.styleUrl, { transformStyle: transformStyle(props.locale, basemapPalette()) });
  }, [props.styleUrl, props.locale]);

  // Zoom in / out from the control rail.
  const zoomStep = useMapUi((s) => s.zoomStep);
  useEffect(() => {
    const map = mapRef.current;
    if (!zoomStep || !map) return;
    if (zoomStep.delta > 0) map.zoomIn();
    else map.zoomOut();
  }, [zoomStep?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  // Jump-to / breadcrumb.
  useEffect(() => {
    const b = props.fit?.bbox;
    const map = mapRef.current;
    if (b && map) map.fitBounds([b[0], b[1], b[2], b[3]], { padding: fitPaddingFor(map, props), maxZoom: 15 });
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

  // The container changes size without a window resize (the expand-map button folds the list, SPEC §5.7).
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    // Only a real change: `resize()` ends with a moveend, which writes the URL, and the observer also calls back once
    // at the start (a write then could cancel a form the user has just sent, such as Log out).
    const observer = new ResizeObserver(([entry]) => {
      const map = mapRef.current;
      if (!map || !entry) return;
      const canvas = map.getCanvas();
      const { width, height } = entry.contentRect;
      rememberMapSize({ width, height });
      if (Math.round(width) === canvas.clientWidth && Math.round(height) === canvas.clientHeight) return;
      map.resize();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Area outlines and names on or off (the layers control); kept after a style swap brings our layers back.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const apply = () => setOutlineVisibility(map, latest.current.outlines !== false);
    apply();
    map.on("styledata", apply);
    return () => {
      map.off("styledata", apply);
    };
  }, [props.outlines]);

  // MapLibre's CSS makes its container `position: relative`, so it needs a sized wrapper.
  return (
    <div className="absolute inset-0">
      <div ref={containerRef} className="size-full" />
    </div>
  );
}

/** Shows or hides our area outline, fill and label layers (not the selected area's own outline). */
function setOutlineVisibility(map: MapLibreMap, on: boolean) {
  const visibility = on ? "visible" : "none";
  for (const layer of map.getStyle()?.layers ?? []) {
    if (!layer.id.startsWith(`${OWN}area-`)) continue;
    if (map.getLayoutProperty(layer.id, "visibility") !== visibility) map.setLayoutProperty(layer.id, "visibility", visibility);
  }
}

/** The features that get a price pin in the map's current view (pinLabels.ts). */
function labelledKeys(map: MapLibreMap, p: MapViewProps): string[] {
  const v = viewOf(map);
  if (p.showPrices === false || v.zoom < LABEL_ZOOM) return [];
  return [...pickLabelled(p.points.features, { zoom: v.zoom, center: [v.lng, v.lat], bbox: v.bbox }, LABEL_MAX, drawnAlone(map, v.zoom))];
}

/**
 * Up to the last clustering zoom: the keys of the points the map draws on their own (not inside a cluster), from the
 * source's loaded tiles. Above it nothing is clustered (undefined: every point qualifies).
 */
function drawnAlone(map: MapLibreMap, zoom: number): Set<string> | undefined {
  if (zoom >= CLUSTER_MAX_ZOOM + 1 || !map.getSource(SRC_POINTS)) return undefined;
  const keys = new Set<string>();
  for (const f of map.querySourceFeatures(SRC_POINTS, { filter: UNCLUSTERED })) {
    const key = f.properties?.key;
    if (typeof key === "string") keys.add(key);
  }
  return keys;
}

const sameKeys = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((k, i) => k === b[i]);

/** Last points collection set on each map: setData only when it changed (a relabel alone keeps the data). */
const lastPoints = new WeakMap<MapLibreMap, MapPoints>();

function syncData(map: MapLibreMap, p: MapViewProps, labelled: readonly string[]) {
  if (lastPoints.get(map) !== p.points) {
    lastPoints.set(map, p.points);
    (map.getSource(SRC_POINTS) as GeoJSONSource | undefined)?.setData(p.points as never);
  }
  // Visited listings (feature-state, so the paint fades them without touching the data).
  const seen = new Set(p.seenIds);
  for (const f of p.points.features) {
    if (typeof f.id === "number" && seen.has(f.id)) map.setFeatureState({ source: SRC_POINTS, id: f.id }, { seen: true });
  }
  const hidden = [...labelled, ...drawnActiveKeys(p.activeId, p.activeGroupId)];
  for (const layer of [`${OWN}pins`]) if (map.getLayer(layer)) map.setFilter(layer, pinsFilter(labelled));
  for (const layer of [`${OWN}buildings`, `${OWN}building-hit`]) if (map.getLayer(layer)) map.setFilter(layer, buildingsFilter(labelled));
  if (map.getLayer(`${OWN}dots`)) map.setFilter(`${OWN}dots`, dotsFilter(hidden));
  // The active feature keeps its hit disc under its enlarged pin, so hovering it never moves the hover target away.
  if (map.getLayer(`${OWN}dot-hit`)) map.setFilter(`${OWN}dot-hit`, dotsFilter(labelled));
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
