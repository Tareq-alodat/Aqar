import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { data, useLoaderData, useLocation, useNavigate } from "react-router";
import { Button, IconButton, useAuth, useRootData } from "~/kernel";
import { ListingCard } from "~/modules/listings";
import { BuildingPreview } from "~/modules/search/components/Building";
import { LoaderCircle, Minus, Plus, X } from "lucide-react";
import { ActiveFilters, DiscoveryBar, MoreFiltersDialog } from "~/modules/search/components/DiscoveryBar";
import { DiscoveryHero } from "~/modules/search/components/DiscoveryHero";
import { fetchCountryAt } from "~/modules/search/components/api";
import { ringBBox } from "~/modules/search/polygonBounds";
import { AreaChip, AreaPath, EmptyMapCard, ExpandMapToggle, JumpTo, LegendList, MapFullscreenToggle, MapLegend, MapToolbarStrip, NearUnavailable, Notice, ProgressLine, SearchThisArea } from "~/modules/search/components/MapChrome";
import { ResultsList } from "~/modules/search/components/ResultsList";
import { ClosedPricesPanel, LayersControl, ListTabs, SaveSearchButton } from "~/modules/search/components/MarketItems";
import { COUNTRY_TIME_ZONE } from "~/modules/search/components/dayHeaders";
import { isReady } from "~/modules/search/notYet";
import { NearMe, SearchBox } from "~/modules/search/components/SearchBar";
import { countUnits } from "~/modules/search/components/pointsCache";
import { isBuildingPoint, type AreaSuggestion, type AreaSummary, type ListingCard as Card, type ViewChange } from "~/modules/search/components/types";
import { useMapSearch } from "~/modules/search/components/useMapSearch";
import { useSelectedArea } from "~/modules/search/components/useSelectedArea";
import { useMapUrlState } from "~/modules/search/useMapUrlState";
import { useTheme } from "~/kernel";
import { getT } from "~/kernel";
import { useLocale, useT } from "~/kernel";
import { bboxAround, circleRing, type BBox } from "~/kernel/shared";
import { dirFor } from "~/kernel/shared";
import type { LngLatPair } from "~/kernel/shared";
import {
  clearAllFilters,
  DEFAULT_SORT,
  narrowingFilters,
  paramsForCountrySwitch,
  parseMapSearch,
  type LngLat,
  type NarrowingFilter,
  type RadiusKm,
  type SearchFilters,
  type Sort,
} from "~/modules/search/schemas/mapSearch";
import { mapParamsSchema, rememberCountry, type CountrySlug, type CountrySwitchHandle } from "~/kernel/shared";
import { viewInArea, viewLeftArea } from "~/modules/search/areaJump";
import { nearMeTarget } from "~/modules/search/countrySwitch";
import { viewPath as viewPathOf } from "~/modules/search/listPlace";
import { useMapUi } from "~/modules/search/mapUiStore";
import { loadMapPage } from "~/modules/search/mapSearch.server";
import { skipSearchOnlyRevalidation } from "~/kernel";
import type { Route } from "./+types/map";

// MapLibre needs the browser: load it only on the client.
const MapView = lazy(() => import("~/modules/search/components/MapView"));

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const parsed = mapParamsSchema.safeParse(params);
  if (!parsed.success) throw data(null, { status: 404 });
  return { country: parsed.data.country, ...(await loadMapPage(context, request, parsed.data.country, parsed.data.lang)) };
}

export const shouldRevalidate = skipSearchOnlyRevalidation;

/**
 * The header's country selector (SPEC §5.2): the other country's map at its default view (no position, area, drawn
 * area or "near me"), keeping only the filters that do not depend on the country (budget and price per m² go:
 * another currency).
 */
export const handle: CountrySwitchHandle = {
  countrySwitchSearch: (search) => paramsForCountrySwitch({ ...parseMapSearch(search).state, near: undefined }),
};

export function meta({ params }: Route.MetaArgs) {
  const parsed = mapParamsSchema.safeParse(params);
  if (!parsed.success) return [];
  const t = getT(parsed.data.lang);
  return [
    { title: `${t("map.title")} | ${t("app.name")}` },
    { name: "description", content: t("app.tagline") },
  ];
}

const noSubscribe = () => () => {};
/** The map size the server assumes before the browser reports its own (as in `mapSearch.server.ts`). */
const SSR_VIEW = { width: 860, height: 760 };

/** Bounds of all top-level areas (the country), for the first breadcrumb. */
function unionBBox(boxes: BBox[]): BBox | null {
  if (boxes.length === 0) return null;
  return boxes.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
}

/**
 * One page per country: switching country (the header's selector, "near me" in another active country) mounts a new
 * page, so the map opens at the new country's view from its settings, and the list, count, pins, outlines, area levels
 * and the search's caches all start over for that country (SPEC §5.2).
 */
export default function MapRoute() {
  const { country } = useLoaderData<typeof loader>();
  return <MapPage key={country} />;
}

function MapPage() {
  const data = useLoaderData<typeof loader>();
  const t = useT();
  const locale = useLocale();
  const dir = dirFor(locale);
  const theme = useTheme();
  const { state: urlState, update } = useMapUrlState();
  // A shared link whose "near me" the server refused (outside every active country): ignored from the first render
  // (same HTML as the server's), and taken out of the URL below. A new "near me" search turns this off.
  const [dropNear, setDropNear] = useState(data.nearUnavailable);
  const state = useMemo(() => (dropNear && urlState.near ? { ...urlState, near: undefined } : urlState), [dropNear, urlState]);

  const hoveredId = useMapUi((s) => s.hoveredId);
  const selectedId = useMapUi((s) => s.selectedId);
  const hoveredGroupId = useMapUi((s) => s.hoveredGroupId);
  const selectedGroupId = useMapUi((s) => s.selectedGroupId);
  const seenIds = useMapUi((s) => s.seen);
  // Expand map (a browser preference): the map takes the full width and grows taller; the list follows below it.
  const expanded = useMapUi((s) => s.listCollapsed);
  const setExpanded = useMapUi((s) => s.setListCollapsed);
  const outlines = useMapUi((s) => s.outlines);
  const setOutlines = useMapUi((s) => s.setOutlines);
  const prices = useMapUi((s) => s.prices);
  const setPrices = useMapUi((s) => s.setPrices);
  const listTab = useMapUi((s) => s.listTab);
  // Feature flags from the root loader (SPEC §32.2): save search (`alerts`) and the closed-prices tab.
  const flags = useRootData()?.flags;
  const setListTab = useMapUi((s) => s.setListTab);
  const signedIn = useAuth() !== null;
  const location = useLocation();
  const loginHref = `/${locale}/login?next=${encodeURIComponent(location.pathname + location.search)}`;
  const drawing = useMapUi((s) => s.drawing);
  const fit = useMapUi((s) => s.fit);
  const filtersOpen = useMapUi((s) => s.filtersOpen);
  const { setHovered, select, setHoveredGroup, selectGroup, setDrawing, setFiltersOpen, fitTo, setNotice } = useMapUi.getState();
  const navigate = useNavigate();
  // A fit asked for on the previous country's page must not move this country's new map (see MapRoute).
  const [staleFitKey] = useState(() => useMapUi.getState().fit?.key);
  // The previous country's selection, preview and drawing end with its page.
  useEffect(() => {
    const ui = useMapUi.getState();
    ui.select(null);
    ui.selectGroup(null);
    ui.setExpandedGroup(null);
    ui.setHovered(null);
    ui.setHoveredGroup(null);
    ui.setDrawing(false);
  }, []);

  // "Near me" outside every active country (SPEC §5.6): a message with the countries where AQAR is available.
  // null: as the server found it (a shared link); true/false once the user acts.
  const [nearMessage, setNearUnavailable] = useState<boolean | null>(null);
  const nearUnavailable = nearMessage ?? data.nearUnavailable;
  /** "Near me" found the user in another active country: search there (same language, country-neutral filters). */
  const switchCountry = (slug: CountrySlug, near: LngLat) => {
    const params = paramsForCountrySwitch({ ...state, near }).toString();
    rememberCountry(slug);
    setNearUnavailable(null);
    setDropNear(false);
    void navigate(`/${locale}/${slug}/map${params ? `?${params}` : ""}`);
  };
  const onNearOutside = (country: string | null) => {
    const target = nearMeTarget(country, data.country);
    if (target.kind === "switch" && state.near) return switchCountry(target.country, state.near);
    setNearUnavailable(true);
    update({ near: undefined, page: 1 });
  };
  // A shared link whose "near me" is outside every active country: the server searched without it; drop it here too.
  useEffect(() => {
    if (dropNear && urlState.near) update({ near: undefined, page: 1 });
  }, [dropNear, urlState.near, update]);

  const clearPolygon = useCallback(() => update({ poly: undefined, page: 1 }, { push: true }), [update]);
  // Re-center (SPEC §5.2): only the camera moves back to the drawn area, like an area jump; the search is unchanged.
  const recenterPolygon = () => {
    const bbox = state.poly && ringBBox(state.poly);
    if (bbox) fitTo(bbox);
  };
  const search = useMapSearch({
    country: data.countryCode,
    locale,
    t,
    state,
    initialListings: data.listings,
    initialCountKnown: data.mapSizeKnown,
    initialPath: data.path,
    onInvalidPolygon: clearPolygon,
    onNearOutside,
  });

  /** The first pins answer is drawn on the map (MapView says so once): until then the loading overlay stays. */
  const [pinsDrawn, setPinsDrawn] = useState(false);
  const onPointsDrawn = useCallback(() => setPinsDrawn(true), []);
  const pinsShown = search.pointsReady && pinsDrawn;

  // False during SSR and hydration, true afterwards: the map renders only in the browser.
  const mounted = useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
  // Visited pins: read from this browser after hydration (the server knows nothing of them).
  useEffect(() => useMapUi.getState().loadSeen(), []);

  // The area of a search-box jump (SPEC §5.6) and what the view-change callback needs to drop it. The callback is
  // created once, so it reads the latest values from here.
  const jumpLanded = useRef(false);
  /** The zoom the jump landed at: the zoom-out tolerance counts from it (a short map fits the area lower). */
  const jumpZoom = useRef<number | undefined>(undefined);
  const jumpRef = useRef<{ bbox: BBox; areaId: number } | null>(null);
  const filtersRef = useRef(state.filters);
  const jumpInUrl = useRef(false);
  const onViewChange = useCallback(
    (v: ViewChange) => {
      search.onViewChange(v);
      const jump = jumpRef.current;
      if (jump) {
        // Landed: the first view centred inside the area, at whatever zoom the fit gave on this map's size.
        if (!jumpLanded.current && viewInArea(v, jump.bbox)) {
          jumpLanded.current = true;
          jumpZoom.current = v.zoom;
        }
        // Only once the map has landed in the area, and only while "search as I move" is on: with it off the area
        // stays until "Search this area". The old results are cancelled by the search key change (useMapSearch).
        else if (jumpLanded.current && viewLeftArea(v, jump.bbox, jumpZoom.current) && useMapUi.getState().searchAsMove) {
          update({ filters: { ...filtersRef.current, area: undefined }, jump: false, page: 1, view: { lat: v.lat, lng: v.lng, z: v.zoom } });
          return;
        }
      }
      update({ view: { lat: v.lat, lng: v.lng, z: v.zoom } });
    },
    [search.onViewChange, update], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const onFilters = (filters: SearchFilters) => update({ filters, page: 1 }, { push: true });
  const onSort = (sort: Sort) => update({ sort, page: 1 }, { push: true });
  const onPage = (page: number) => update({ page }, { push: true });
  const onDrawFinish = (ring: LngLatPair[]) => {
    setDrawing(false);
    // A drawn area replaces "near me" (they are mutually exclusive, SPEC §5.6).
    update({ poly: ring, near: undefined, page: 1 }, { push: true });
  };

  // Text search (§5.6): a query searches the whole country until "Search this area".
  const onSearch = (q: string | undefined) => {
    const sort = q ? (state.sort === DEFAULT_SORT ? "relevance" : state.sort) : state.sort === "relevance" ? DEFAULT_SORT : state.sort;
    update({ q, inView: false, sort, page: 1 }, { push: true });
  };
  // Selected-area filter (SPEC §5.2): `area=` is the only source of truth for the chip,
  // the jump dropdowns, the filters' area select and the highlighted outline.
  const selectedArea = useSelectedArea(data.countryCode, state.filters.area, data.selectedAreaPath, () =>
    update({ filters: { ...state.filters, area: undefined }, page: 1 }),
  );
  /** Filters results to the area (and its descendants) and fits the map to it; a text search then follows the map. */
  const applyArea = (area: { id: number; bbox: BBox }, jump = false) => {
    fitTo(area.bbox);
    // A jump is armed once the map has landed in the area (the first view inside it): see `onViewChange`.
    jumpLanded.current = false;
    jumpZoom.current = undefined;
    jumpRef.current = jump ? { bbox: area.bbox, areaId: area.id } : null;
    // An area and "near me" are mutually exclusive (SPEC §5.6): choosing an area turns "near me" off.
    if (state.near) setNotice("near_cleared_by_area");
    update(
      { filters: { ...state.filters, area: area.id }, jump, near: undefined, page: 1, ...(search.scope === "country" || search.scope === "near" ? { inView: true } : {}) },
      { push: true },
    );
  };
  const onArea = (path: AreaSummary[] | null) => {
    if (!path?.length) return update({ filters: { ...state.filters, area: undefined }, jump: false, page: 1 }, { push: true });
    selectedArea.remember(path);
    applyArea(path.at(-1)!);
  };
  useEffect(() => {
    filtersRef.current = state.filters;
    const areaId = state.filters.area;
    if (state.jump && areaId !== undefined) {
      jumpInUrl.current = true;
      // A link (or Back) with a jump area: its bounds come with the resolved area.
      if (selectedArea.area && jumpRef.current?.areaId !== areaId) jumpRef.current = { bbox: selectedArea.area.bbox, areaId };
    } else if (jumpInUrl.current) {
      // The jump is over (dropped, removed, or another area chosen). Until the URL shows it, a new jump is pending.
      jumpInUrl.current = false;
      jumpRef.current = null;
      jumpLanded.current = false;
      jumpZoom.current = undefined;
    }
  });
  // A link with an area but no map position: fit the real map size to the area once (the server started from a guess).
  const fitOnOpen = useRef(state.filters.area !== undefined && !state.view);
  useEffect(() => {
    if (fitOnOpen.current && selectedArea.area) {
      fitOnOpen.current = false;
      fitTo(selectedArea.area.bbox);
    }
  }, [selectedArea.area, fitTo]);
  // A place chosen in the search box: same as a dropdown choice (its ancestors are looked up).
  // From the search box (a picked suggestion, or text that is exactly an area name): a jump, not a filter. The area
  // limits the results while the map stays in it and is dropped when the view leaves it (SPEC §5.6).
  const onLocation = (area: AreaSuggestion) => applyArea(area, true);
  const clearArea = () => onArea(null);
  const onNear = async (near: LngLat | undefined) => {
    setDrawing(false);
    if (!near) return update({ near: undefined, page: 1 }, { push: true });
    // Near me follows the user's real location across the active countries (SPEC §5.6).
    const target = nearMeTarget(await fetchCountryAt(near), data.country);
    if (target.kind === "unavailable") return setNearUnavailable(true);
    if (target.kind === "switch") return switchCountry(target.country, near);
    setNearUnavailable(false);
    setDropNear(false);
    // Exclusive with a drawn area and with the area filter.
    if (state.filters.area !== undefined) setNotice("area_cleared_by_near");
    update({ near, poly: undefined, filters: { ...state.filters, area: undefined }, inView: false, page: 1 }, { push: true });
  };
  const narrowing = narrowingFilters(state);
  const onRemoveFilter = (key: NarrowingFilter) => {
    const hit = narrowing.find((n) => n.key === key);
    if (hit) update(hit.remove, { push: true });
  };
  const onClearAll = () => update(clearAllFilters(state), { push: true });
  const onRadius = (radius: RadiusKm) => update({ radius, page: 1 }, { push: true });
  const searchThisArea = () => {
    // The user chose to search the map: an area the search box jumped to gives way to the view.
    if (state.jump) update({ filters: { ...state.filters, area: undefined }, jump: false, page: 1 }, { push: true });
    else if (search.scope === "country") update({ inView: true, page: 1 }, { push: true });
    search.searchThisArea();
  };
  const searchEverywhere = () => update({ inView: false, page: 1 }, { push: true });

  // The "near me" circle is drawn like a drawn area.
  const nearRing = useMemo(
    () => (state.near ? circleRing(state.near.lng, state.near.lat, state.radius * 1000) : undefined),
    [state.near, state.radius],
  );


  // The map and its fixed controls: fits keep clear of every control marked `data-map-reserve` (overlayInsets.ts).
  const mapAreaRef = useRef<HTMLDivElement>(null);
  /** The map card (strip and map): the phone full-screen target. */
  const mapCardRef = useRef<HTMLDivElement>(null);
  const zoomBy = useMapUi((s) => s.zoomBy);
  // The toolbar is a strip above the map, not over it: the map needs no padding of its own for it.
  const mapPadding = useMemo(() => ({ top: 0, bottom: 0 }), []);

  const countryBBox = useMemo(
    () => unionBBox(data.jumpAreas.filter((a) => a.level === data.levels[0]?.level).map((a) => a.bbox)),
    [data.jumpAreas, data.levels],
  );
  // The jump dropdowns: as `onArea`, but "All governorates" with no area filter (the dropdown showed the view's
  // governorate) zooms out to the country, so the choice is not undone by the view (SPEC §5.2).
  const onJump = (path: AreaSummary[] | null) => {
    if (!path?.length && state.filters.area === undefined) return countryBBox && fitTo(countryBBox);
    onArea(path);
  };
  const controlLabels = useMemo(
    () => ({
      "NavigationControl.ZoomIn": t("map.controls.zoomIn"),
      "NavigationControl.ZoomOut": t("map.controls.zoomOut"),
      "AttributionControl.ToggleAttribution": t("map.controls.attribution"),
      "Map.Title": t("map.mapLabel"),
    }),
    [t],
  );

  // Mini card for a clicked pin (mobile): from the list if loaded, else from the pin's own data.
  const selected: Card | null = useMemo(() => {
    if (selectedId === null) return null;
    const fromList = search.listings.items.find((i) => i.id === selectedId);
    if (fromList) return fromList;
    const feature = search.points.features.find((f) => f.id === selectedId);
    const p = feature && !isBuildingPoint(feature.properties) ? feature.properties : null;
    if (!p) return null;
    return {
      id: p.id,
      slug: null, // the detail page redirects to the full URL
      title: t(`propertyTypes.${p.property_type}`),
      price: p.price,
      currency: p.currency,
      listingType: p.listing_type,
      rentPeriod: p.rent_period,
      propertyType: p.property_type,
      areaName: null,
      bedrooms: null,
      bathrooms: null,
      areaSqm: null,
      thumbnailUrl: null,
      publishedAt: null,
      priceDrop: null,
    };
  }, [selectedId, search.listings.items, search.points.features, t]);

  const countryName = t(`countries.${data.country}`);
  // The view's address path ends at the deepest area holding the whole view; at a wide zoom it is empty and the list is
  // named after the country (SPEC §5.2). The list heading, the breadcrumb and the jump dropdowns all use it, so they
  // change together (the path follows the debounced view) and never disagree.
  const viewPath = viewPathOf(search.path, search.view?.bbox ?? bboxAround(data.view.lng, data.view.lat, data.view.z, SSR_VIEW.width, SSR_VIEW.height));
  const placeArea = viewPath.at(-1) ?? null;
  const place = placeArea ? (locale === "ar" ? placeArea.nameAr : placeArea.nameEn) : countryName;
  const list = (
    <ResultsList
      place={place}
      listings={search.listings}
      total={search.total}
      loading={search.listingsLoading}
      truncated={search.truncated}
      sort={state.sort}
      hasQuery={Boolean(state.q)}
      searching={search.scope === "country" || search.scope === "near"}
      currencyDecimals={data.currencyDecimals}
      filters={state.filters}
      q={state.q}
      error={search.listingsError}
      onRetry={search.retryListings}
      narrowing={narrowing.map((n) => n.key)}
      onRemoveFilter={onRemoveFilter}
      onClearAll={onClearAll}
      onSort={onSort}
      onPage={onPage}
      timeZone={COUNTRY_TIME_ZONE[data.country]}
      breadcrumb={<AreaPath country={data.country} countryBBox={countryBBox} path={viewPath} plain />}
      tabs={<ListTabs tab={listTab} onTab={setListTab} ready={flags} />}
      replacement={listTab === "closed" && isReady("closedPrices", flags) ? <ClosedPricesPanel summary={null} /> : undefined}
    />
  );
  // No results in the view: a card over the map zooms out (four times the area around the same centre).
  const zoomOut = () => {
    const v = search.view;
    if (!v) return;
    const [w, so, e, n] = v.bbox;
    const dx = (e - w) / 2;
    const dy = (n - so) / 2;
    fitTo([Math.max(-180, w - dx), Math.max(-85, so - dy), Math.min(180, e + dx), Math.min(85, n + dy)]);
  };
  const showEmptyMap = !search.listingsLoading && !search.listingsError && search.total === 0 && search.scope === "view" && !drawing;
  const areaChip = selectedArea.area && <AreaChip area={selectedArea.area} onRemove={clearArea} jump={Boolean(state.jump)} />;
  const saveSearch = isReady("saveSearch", flags) && <SaveSearchButton signedIn={signedIn} loginHref={loginHref} ready={flags} />;
  const tilesFailed = useCallback(() => setNotice("tiles_failed"), [setNotice]);
  // From md the map and the results panel share one height (SPEC §14.10): the viewport less the header (4.625 rem
  // from md, Header.tsx), 2 rem and the staging strip (StagingBanner.tsx; 0 elsewhere), at least 40 rem. They extend
  // below the hero; the list scrolls inside its panel, so the page never grows with it.
  const panelHeight = "md:h-[max(40rem,calc(100dvh-4.625rem-2rem-var(--aqar-banner-h,0rem)))]";

  return (
    <div className="mx-auto flex w-full max-w-[100rem] flex-col gap-4 px-4 pt-4 pb-10 md:gap-5 md:px-6 md:pt-6">
      <DiscoveryHero
        countryCode={data.countryCode}
        countryName={countryName}
        search={<SearchBox country={data.countryCode} q={state.q} onSearch={onSearch} onLocation={onLocation} />}
        filters={<DiscoveryBar filters={state.filters} currency={data.currency} onChange={onFilters} onMore={() => setFiltersOpen(true)} />}
      />

      {(areaChip || narrowing.length > 0 || saveSearch) && (
        <div className="flex flex-wrap items-center gap-2">
          {areaChip}
          <ActiveFilters narrowing={narrowing.filter((n) => n.key !== "area").map((n) => n.key)} onRemove={onRemoveFilter} onReset={onClearAll} />
          {saveSearch && <div className="ms-auto">{saveSearch}</div>}
        </div>
      )}

      {/* Map and results together. Phones: the map first, then the list (the page scrolls). From md: side by side,
          the map on the left in both languages; expanded, the map takes the full width and the list follows. */}
      <div className="flex flex-col gap-2">
        {/* While the pins or the list load: a 2 px line above the map and the list (never loops). */}
        <ProgressLine active={search.loading} />
        {/* The grid is laid out left to right in both languages (the map on the left, 2fr : 1fr); each panel keeps the
            page's direction inside. */}
        <div dir="ltr" className={`grid grid-cols-1 gap-3 md:gap-4 ${expanded ? "" : "md:grid-cols-[minmax(0,2fr)_minmax(20rem,1fr)]"}`}>
          {/* The map card: the toolbar strip, then the map. Pins drawn and the results total, for the dev hydration check
              (both are public counts). */}
          <div
            ref={mapCardRef}
            dir={dir}
            className={`flex flex-col overflow-hidden rounded-aq-lg border border-border bg-card ${panelHeight} [&:fullscreen]:h-dvh [&:fullscreen]:rounded-none`}
            data-map-pins={countUnits(search.points.features)}
            data-map-total={search.listingsLoading || search.listingsError ? undefined : (search.total ?? undefined)}
            data-map-truncated={search.truncated || undefined}
            data-map-expanded={expanded || undefined}
          >
            <MapToolbarStrip
              jumpTo={<JumpTo plain areas={data.jumpAreas} selectedPath={selectedArea.path} viewPath={viewPath} onArea={onJump} />}
              hasPolygon={Boolean(state.poly)}
              onClearPolygon={clearPolygon}
              onRecenterPolygon={recenterPolygon}
            />
            <div ref={mapAreaRef} className="relative h-[clamp(17rem,45vh,24rem)] overflow-hidden bg-map-land md:h-auto md:min-h-0 md:flex-1 [:fullscreen>&]:h-auto [:fullscreen>&]:min-h-0 [:fullscreen>&]:flex-1">
              {/* First load (SPEC §5.2): the overlay stays until the first pins answer is drawn on the map, not only fetched
                  (the basemap can still be loading on a phone network). */}
              {mounted && !pinsShown && <MapLoading label={t("map.loadingProperties")} overlay />}
              {mounted ? (
                <Suspense fallback={pinsShown ? <MapLoading label={t("map.loadingMap")} /> : null}>
                  <MapView
                    locale={locale}
                    dir={dir}
                    country={data.countryCode}
                    styleUrl={data.styles[theme]}
                    initialView={{ lng: data.view.lng, lat: data.view.lat, zoom: data.view.z }}
                    levels={data.levels}
                    points={search.points}
                    polygon={state.poly ?? nearRing}
                    padding={mapPadding}
                    overlayRoot={mapAreaRef}
                    selectedArea={selectedArea.area ? { id: selectedArea.area.id, level: selectedArea.area.level } : null}
                    activeId={hoveredId ?? selectedId}
                    seenIds={seenIds}
                    activeGroupId={hoveredGroupId ?? selectedGroupId}
                    drawing={drawing}
                    fit={fit && fit.key !== staleFitKey ? fit : undefined}
                    controlLabels={controlLabels}
                    onViewChange={onViewChange}
                    onInitialView={search.onViewChange}
                    onPinClick={select}
                    onPinHover={setHovered}
                    onBuildingClick={(id) => {
                      selectGroup(id);
                      if (id) useMapUi.getState().setExpandedGroup(id);
                    }}
                    onBuildingHover={setHoveredGroup}
                    onDrawFinish={onDrawFinish}
                    onTileError={tilesFailed}
                    outlines={outlines}
                    showPrices={prices}
                    pointsReady={search.pointsReady}
                    onPointsDrawn={onPointsDrawn}
                  />
                </Suspense>
              ) : (
                <MapLoading label={t("map.loadingMap")} />
              )}

              {/* "Search this area": top centre, just under the toolbar strip's bottom edge, so it never covers the pins in
                  the lower part of the map. Only after the user moved the view with "search as I move" off. Beside it, a
                  text search limited to the view goes back to the whole country. */}
              {(search.pendingMove || (state.q && state.inView && search.scope === "view")) && (
                <div className="pointer-events-none absolute inset-x-16 top-3 z-10 flex flex-wrap justify-center gap-2" data-search-this-area>
                  {search.pendingMove && <SearchThisArea onClick={searchThisArea} />}
                  {state.q && state.inView && search.scope === "view" && (
                    <Button variant="secondary" size="sm" pill onClick={searchEverywhere} className="pointer-events-auto shadow-lg">
                      {t("search.everywhere", { country: countryName })}
                    </Button>
                  )}
                </div>
              )}
              {/* Fits keep the top clear for that pill even while it is hidden (overlayInsets.ts), so no pin or cluster
                  lands under it when it appears. */}
              <div aria-hidden="true" data-map-reserve="top" data-map-no-fade className="pointer-events-none invisible absolute inset-x-0 top-3 h-9" />

              {/* One control rail on the map's left edge in both languages (laid out left to right), icon-only:
                  [zoom in, zoom out] then [near me, layers, full screen, map guide]. Up to 680 px (and on touch-only
                  screens) no zoom buttons, since pinch zooms, and the guide is inside the layers panel. Fits keep its
                  width clear (data-map-reserve). */}
              <div dir="ltr" className="pointer-events-none absolute start-3 top-3 z-20">
                <div data-map-reserve="start" data-map-rail className="pointer-events-auto flex flex-col gap-3">
                  <div className="flex flex-col gap-1.5 max-[680px]:hidden [@media(hover:none)_and_(pointer:coarse)]:hidden">
                    <IconButton size="rail" tone="onMap" label={t("map.controls.zoomIn")} onClick={() => zoomBy(1)} data-zoom-in>
                      <Plus aria-hidden="true" className="size-5" strokeWidth={1.75} />
                    </IconButton>
                    <IconButton size="rail" tone="onMap" label={t("map.controls.zoomOut")} onClick={() => zoomBy(-1)} data-zoom-out>
                      <Minus aria-hidden="true" className="size-5" strokeWidth={1.75} />
                    </IconButton>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <NearMe rail near={state.near} radius={state.radius} onNear={onNear} onRadius={onRadius} />
                    <LayersControl
                      rail
                      outlines={outlines}
                      onOutlines={setOutlines}
                      prices={prices}
                      onPrices={setPrices}
                      extra={
                        <div className="border-t border-border pt-2 min-[681px]:hidden">
                          <p className="mb-2 font-semibold">{t("map.legend.title")}</p>
                          <LegendList />
                        </div>
                      }
                    />
                    <ExpandMapToggle expanded={expanded} onExpanded={setExpanded} />
                    <MapFullscreenToggle target={mapCardRef} />
                    <MapLegend />
                  </div>
                </div>
              </div>

              {showEmptyMap && (
                <div className="pointer-events-none absolute inset-x-3 top-1/3 z-10 flex justify-center">
                  <EmptyMapCard onZoomOut={zoomOut} />
                </div>
              )}

              <div className="pointer-events-none absolute inset-x-3 bottom-28 z-10">
                {nearUnavailable && <NearUnavailable countries={data.activeCountries} onDismiss={() => setNearUnavailable(false)} />}
                <Notice />
              </div>

              {/* A building pin's preview (SPEC §4.3): the same place as a listing's preview card. */}
              <div className="pointer-events-none absolute inset-x-3 bottom-3 z-30 flex justify-center">
                <BuildingPreview filters={state.filters} q={state.q} currencyDecimals={data.currencyDecimals} />
              </div>

              {/* One preview card for a clicked pin (no popups), at the map's bottom centre. */}
              {selected && (
                <div className="absolute inset-x-3 bottom-3 z-30 flex justify-center" data-pin-preview={selected.id}>
                  <div className="relative w-full max-w-[30rem] shadow-lg">
                    <ListingCard item={selected} currencyDecimals={data.currencyDecimals} active />
                    <IconButton onClick={() => select(null)} label={t("map.closeCard")} className="absolute -top-2 end-2 border border-border bg-surface shadow">
                      <X aria-hidden="true" className="size-4" />
                    </IconButton>
                  </div>
                </div>
              )}
            </div>
          </div>

          <aside dir={dir} aria-label={t("map.listHeading")} className={`flex flex-col overflow-hidden rounded-aq-lg border border-border bg-card ${panelHeight}`}>
            {list}
          </aside>
        </div>
      </div>

      <MoreFiltersDialog
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        filters={state.filters}
        areas={data.jumpAreas}
        selectedPath={selectedArea.path}
        onChange={onFilters}
        onArea={onArea}
      />
    </div>
  );
}

/** The map's loading state: a soft pulsing skeleton with a spinner and a label (over the map once it is drawn). */
function MapLoading({ label, overlay = false }: { label: string; overlay?: boolean }) {
  return (
    <div
      role="status"
      aria-busy="true"
      data-map-loading
      className={`pointer-events-none absolute inset-0 flex items-center justify-center ${overlay ? "z-20 bg-map-land/40" : "animate-pulse bg-map-land"}`}
    >
      <span className="flex items-center gap-2 rounded-full border border-border bg-card px-4 py-2 text-sm text-muted shadow-lg">
        <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
        {label}
      </span>
    </div>
  );
}
