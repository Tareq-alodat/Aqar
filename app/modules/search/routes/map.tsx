import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { data, useLoaderData, useLocation, useNavigate } from "react-router";
import { Button, Chip, IconButton, MobileNav, useAuth } from "~/kernel";
import { ListingCard } from "~/modules/listings";
import { BottomSheet, SHEET_PEEK_PX } from "~/modules/search/components/BottomSheet";
import { BuildingPreview } from "~/modules/search/components/Building";
import { SlidersHorizontal, X } from "lucide-react";
import { FilterPanel } from "~/modules/search/components/FilterPanel";
import { LISTING_TYPES } from "~/kernel/shared";
import { fetchCountryAt } from "~/modules/search/components/api";
import { ringBBox } from "~/modules/search/polygonBounds";
import { AreaChip, AreaPath, EmptyMapCard, JumpTo, MapLegend, MapToolbar, MapToolsMenu, NearUnavailable, Notice, ProgressLine } from "~/modules/search/components/MapChrome";
import { ResultsList } from "~/modules/search/components/ResultsList";
import { ClosedPricesPanel, ExpandMapButton, LayersControl, ListTabs, SaveSearchButton, ShowListButton } from "~/modules/search/components/MarketItems";
import { COUNTRY_TIME_ZONE } from "~/modules/search/components/dayHeaders";
import { isReady } from "~/modules/search/notYet";
import { NearMe, SearchBox } from "~/modules/search/components/SearchBar";
import { countUnits } from "~/modules/search/components/pointsCache";
import { isBuildingPoint, type AreaSuggestion, type AreaSummary, type ListingCard as Card, type ViewChange } from "~/modules/search/components/types";
import { useMapSearch } from "~/modules/search/components/useMapSearch";
import { useSelectedArea } from "~/modules/search/components/useSelectedArea";
import { useMapUrlState } from "~/modules/search/useMapUrlState";
import { useMediaQuery } from "~/kernel";
import { useTheme } from "~/kernel";
import { getT } from "~/kernel";
import { useLocale, useT } from "~/kernel";
import { circleRing, type BBox } from "~/kernel/shared";
import { dirFor } from "~/kernel/shared";
import type { LngLatPair } from "~/kernel/shared";
import {
  clearAllFilters,
  countFilters,
  DEFAULT_SORT,
  narrowingFilters,
  paramsForCountrySwitch,
  type LngLat,
  type NarrowingFilter,
  type RadiusKm,
  type SearchFilters,
  type Sort,
} from "~/modules/search/schemas/mapSearch";
import { mapParamsSchema } from "~/kernel/shared";
import { viewLeftArea } from "~/modules/search/areaJump";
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

/** Bounds of all top-level areas (the country), for the first breadcrumb. */
function unionBBox(boxes: BBox[]): BBox | null {
  if (boxes.length === 0) return null;
  return boxes.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
}

export default function MapPage() {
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
  const listCollapsed = useMapUi((s) => s.listCollapsed);
  const setListCollapsed = useMapUi((s) => s.setListCollapsed);
  const outlines = useMapUi((s) => s.outlines);
  const setOutlines = useMapUi((s) => s.setOutlines);
  const listTab = useMapUi((s) => s.listTab);
  const setListTab = useMapUi((s) => s.setListTab);
  const signedIn = useAuth() !== null;
  const location = useLocation();
  const loginHref = `/${locale}/login?next=${encodeURIComponent(location.pathname + location.search)}`;
  const drawing = useMapUi((s) => s.drawing);
  const fit = useMapUi((s) => s.fit);
  const filtersOpen = useMapUi((s) => s.filtersOpen);
  const { setHovered, select, setHoveredGroup, selectGroup, setDrawing, setFiltersOpen, fitTo, setNotice } = useMapUi.getState();
  const navigate = useNavigate();

  // "Near me" outside every active country (SPEC §5.6): a message with the countries where AQAR is available.
  // null: as the server found it (a shared link); true/false once the user acts.
  const [nearMessage, setNearUnavailable] = useState<boolean | null>(null);
  const nearUnavailable = nearMessage ?? data.nearUnavailable;
  /** "Near me" found the user in another active country: search there (same language, country-neutral filters). */
  const switchCountry = (slug: string, near: LngLat) => {
    const params = paramsForCountrySwitch({ ...state, near }).toString();
    setNearUnavailable(null);
    setDropNear(false);
    void navigate(`/${locale}/${slug}/map${params ? `?${params}` : ""}`);
  };
  const onNearOutside = (country: string | null) => {
    if (country && country !== data.country && state.near) return switchCountry(country, state.near);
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
    initialPath: data.path,
    onInvalidPolygon: clearPolygon,
    onNearOutside,
  });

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
  const jumpRef = useRef<{ bbox: BBox; areaId: number } | null>(null);
  const filtersRef = useRef(state.filters);
  const jumpInUrl = useRef(false);
  const onViewChange = useCallback(
    (v: ViewChange) => {
      search.onViewChange(v);
      const jump = jumpRef.current;
      if (jump) {
        if (!viewLeftArea(v, jump.bbox)) jumpLanded.current = true;
        // Only once the map has landed in the area, and only while "search as I move" is on: with it off the area
        // stays until "Search this area". The old results are cancelled by the search key change (useMapSearch).
        else if (jumpLanded.current && useMapUi.getState().searchAsMove) {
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
    const at = await fetchCountryAt(near);
    if (at === null) return setNearUnavailable(true);
    if (at !== data.country) return switchCountry(at, near);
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

  const toolbarProps = { hasPolygon: Boolean(state.poly), pendingMove: search.pendingMove, onClearPolygon: clearPolygon, onRecenterPolygon: recenterPolygon, onSearchThisArea: searchThisArea };

  // Map padding (px) so fits and the centre stay clear of the overlays (below md) and the results sheet (below lg).
  const overlayRef = useRef<HTMLDivElement>(null);
  // The map and its fixed controls: fits keep clear of every control marked `data-map-reserve` (overlayInsets.ts).
  const mapAreaRef = useRef<HTMLDivElement>(null);
  const [overlayHeight, setOverlayHeight] = useState(0);
  useEffect(() => {
    const el = overlayRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => setOverlayHeight(Math.round(entry!.contentRect.height)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [mounted]);
  // The compact tools menu is used where the map is narrow: phones (< md) and the split view below xl.
  const compactTools = useMediaQuery("(max-width: 767.98px), (min-width: 1024px) and (max-width: 1279.98px)");
  const belowLg = useMediaQuery("(max-width: 1023.98px)");
  const mapPadding = useMemo(
    () => ({ top: compactTools ? overlayHeight + 12 : 0, bottom: belowLg ? SHEET_PEEK_PX : 0 }),
    [compactTools, belowLg, overlayHeight],
  );

  const countryBBox = useMemo(
    () => unionBBox(data.jumpAreas.filter((a) => a.level === data.levels[0]?.level).map((a) => a.bbox)),
    [data.jumpAreas, data.levels],
  );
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

  const renderList = (breadcrumb?: ReactNode) => (
    <ResultsList
      breadcrumb={breadcrumb}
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
      headEnd={<ExpandMapButton onExpand={() => setListCollapsed(true)} />}
      tabs={<ListTabs tab={listTab} onTab={setListTab} />}
      replacement={listTab === "closed" && isReady("closedPrices") ? <ClosedPricesPanel summary={null} /> : undefined}
    />
  );
  const areaPath = <AreaPath country={data.country} countryBBox={countryBBox} path={search.path} />;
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
  const activeFilters = countFilters(state.filters);
  const areaChip = selectedArea.area && <AreaChip area={selectedArea.area} onRemove={clearArea} jump={Boolean(state.jump)} />;
  const searchRow = (
    <>
      <SearchBox country={data.countryCode} q={state.q} onSearch={onSearch} onLocation={onLocation} />
      <NearMe near={state.near} radius={state.radius} onNear={onNear} onRadius={onRadius} />
    </>
  );
  const tilesFailed = useCallback(() => setNotice("tiles_failed"), [setNotice]);

  return (
    <div className="flex h-[calc(100dvh-3.5rem-var(--aqar-banner-h,0rem))] flex-col md:h-[calc(100dvh-4rem-var(--aqar-banner-h,0rem))]">
      {/* The one-row filter bar above both panes (desktop, SPEC §14.10 UI-2). */}
      <div className="hidden border-b border-border bg-card px-6 py-3 lg:block">
        <FilterPanel
          filters={state.filters}
          areas={data.jumpAreas}
          selectedPath={selectedArea.path}
          onChange={onFilters}
          onArea={onArea}
          layout="bar"
          search={
            <>
              {searchRow}
              {areaChip}
            </>
          }
          end={<SaveSearchButton signedIn={signedIn} loginHref={loginHref} />}
        />
      </div>

      {/* Mobile: search box and "near me" above the type chips. */}
      <div className="flex items-center gap-2 bg-card px-3 pt-1.5 lg:hidden">{searchRow}</div>
      {areaChip && <div className="flex bg-card px-3 pt-2 lg:hidden">{areaChip}</div>}

      {/* Mobile: listing-type chips (scroll sideways) and the filters button, on the same white bar (design v2). */}
      <div className="flex items-center gap-2 border-b border-border bg-card py-1.5 ps-3 lg:hidden">
        <div role="group" aria-label={t("filters.type")} className="flex min-w-0 flex-1 gap-2 overflow-x-auto pe-1 [scrollbar-width:none]">
          <Chip className="shrink-0" selected={!state.filters.type} onClick={() => onFilters({ ...state.filters, type: undefined })}>
            {t("filters.allTypes")}
          </Chip>
          {LISTING_TYPES.map((type) => (
            <Chip key={type} className="shrink-0" selected={state.filters.type === type} onClick={() => onFilters({ ...state.filters, type })}>
              {t(`listing.types.${type}`)}
            </Chip>
          ))}
        </div>
        <IconButton onClick={() => setFiltersOpen(true)} label={t("filters.button", { count: activeFilters })} className="relative me-3 border border-input-border bg-card">
          <SlidersHorizontal aria-hidden="true" className="size-5" />
          {activeFilters > 0 && (
            <span aria-hidden="true" className="absolute -top-1 -end-1 flex size-5 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-on-primary">
              {activeFilters}
            </span>
          )}
        </IconButton>
      </div>

      {/* While the pins or the list load: a 2 px line under the filter bar (never loops). */}
      <ProgressLine active={search.loading} />

      <div className={`relative grid min-h-0 flex-1 grid-cols-1 ${listCollapsed ? "" : "lg:grid-cols-[29.25rem_minmax(0,1fr)]"}`}>
        {/* Results on the start side (right in Arabic, left in English); folded away by the expand-map button. */}
        <aside className={`hidden min-h-0 flex-col border-e border-border bg-background ${listCollapsed ? "" : "lg:flex"}`}>{renderList(<AreaPath country={data.country} countryBBox={countryBBox} path={search.path} plain />)}</aside>

        {/* Pins drawn and the results total, for the dev hydration check (both are public counts). */}
        <div
          ref={mapAreaRef}
          className="relative min-h-0 overflow-hidden bg-card"
          data-map-pins={countUnits(search.points.features)}
          data-map-total={search.listingsLoading || search.listingsError ? undefined : search.total}
          data-map-truncated={search.truncated || undefined}
        >
          {mounted ? (
            <Suspense fallback={<MapLoading label={t("map.loadingMap")} />}>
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
                fit={fit}
                controlLabels={controlLabels}
                onViewChange={onViewChange}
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
              />
            </Suspense>
          ) : (
            <MapLoading label={t("map.loadingMap")} />
          )}

          {/* Overlays: address path, jump-to and tools at the top start corner. Below md the jump and draw
              controls sit behind one menu button (also in the narrow split view, lg–xl), so they do not cover the
              pins; the map is padded below them. */}
          <div ref={overlayRef} data-map-reserve="top" className="pointer-events-none absolute inset-x-3 top-3 z-10 flex flex-col items-start gap-2">
            {/* The list is folded away (desktop): bring it back. */}
            {listCollapsed && (
              <div className="pointer-events-auto hidden lg:block">
                <ShowListButton onShow={() => setListCollapsed(false)} count={t(search.scope === "country" || search.scope === "near" ? "map.resultsCountSearch" : "map.resultsCount", { count: search.total })} />
              </div>
            )}
            <div className="pointer-events-auto flex max-w-full items-start gap-2">
              <div className="md:max-lg:hidden xl:hidden">
                <MapToolsMenu>
                  <JumpTo areas={data.jumpAreas} selectedPath={selectedArea.path} onArea={onArea} />
                  <MapToolbar show="controls" {...toolbarProps} />
                </MapToolsMenu>
              </div>
              {/* From lg the path heads the results list instead. */}
              <div className="min-w-0 lg:hidden">{areaPath}</div>
            </div>
            <div className="pointer-events-auto flex flex-wrap items-start gap-2 max-md:hidden lg:max-xl:hidden">
              <JumpTo areas={data.jumpAreas} selectedPath={selectedArea.path} onArea={onArea} />
            </div>
            <div className="pointer-events-auto md:max-lg:hidden xl:hidden">
              <MapToolbar show="prompts" {...toolbarProps} />
            </div>
            {/* Text search: over the whole country ↔ in the map area. */}
            {search.scope === "country" && (
              <Button size="sm" onClick={searchThisArea} className="pointer-events-auto shadow-lg">
                {t("map.searchThisArea")}
              </Button>
            )}
            {state.q && state.inView && search.scope === "view" && (
              <Button variant="secondary" size="sm" onClick={searchEverywhere} className="pointer-events-auto shadow-lg">
                {t("search.everywhere", { country: t(`countries.${data.country}`) })}
              </Button>
            )}
          </div>

          {/* Draw area and "search as I move": one pill, centred at the top of the map (from md; below it the tools menu). */}
          <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center max-md:hidden lg:max-xl:hidden">
            <div data-map-reserve="top" className="pointer-events-auto">
              <MapToolbar {...toolbarProps} />
            </div>
          </div>

          {/* The layers control under the zoom buttons (hidden while it would have one entry, SPEC §5.7). */}
          <div data-map-reserve="end" className="absolute end-3 top-24 z-10">
            <LayersControl outlines={outlines} onOutlines={setOutlines} />
          </div>

          {showEmptyMap && (
            <div className="pointer-events-none absolute inset-x-3 top-1/3 z-10 flex justify-center">
              <EmptyMapCard onZoomOut={zoomOut} />
            </div>
          )}

          {/* The legend, collapsed, at the map's bottom start (desktop; the sheet covers it on mobile). */}
          <div className="pointer-events-none absolute bottom-10 start-3 z-10 hidden lg:flex">
            <MapLegend />
          </div>

          <div className="pointer-events-none absolute inset-x-3 bottom-24 z-10 lg:bottom-10">
            {nearUnavailable && <NearUnavailable countries={data.activeCountries} onDismiss={() => setNearUnavailable(false)} />}
            <Notice />
          </div>

          {/* A building pin's preview (SPEC §4.3): the same place as a listing's preview card. */}
          <div className="pointer-events-none absolute inset-x-3 bottom-28 z-30 flex justify-center lg:bottom-6">
            <BuildingPreview filters={state.filters} q={state.q} currencyDecimals={data.currencyDecimals} />
          </div>

          {/* One preview card for a clicked pin (no popups): above the sheet on mobile, at the map's bottom centre on desktop. */}
          {selected && (
            <div className="absolute inset-x-3 bottom-28 z-30 flex justify-center lg:bottom-6" data-pin-preview={selected.id}>
              <div className="relative w-full max-w-[30rem] shadow-lg">
                <ListingCard item={selected} currencyDecimals={data.currencyDecimals} active />
                <IconButton onClick={() => select(null)} label={t("map.closeCard")} className="absolute -top-2 end-2 border border-border bg-surface shadow">
                  <X aria-hidden="true" className="size-4" />
                </IconButton>
              </div>
            </div>
          )}

          <div className="lg:hidden">
            <BottomSheet>{renderList()}</BottomSheet>
          </div>
        </div>
      </div>

      <MobileNav />

      {/* Mobile filters sheet. */}
      {filtersOpen && (
        <div className="fixed inset-0 z-50 flex flex-col bg-background lg:hidden" role="dialog" aria-modal="true" aria-labelledby="filters-title">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <h2 id="filters-title" className="text-lg font-semibold">
              {t("filters.title")}
            </h2>
            <Button variant="ghost" size="sm" onClick={() => setFiltersOpen(false)}>
              {t("filters.done")}
            </Button>
          </div>
          <div className="flex-1 overflow-y-auto p-4">
            <FilterPanel
              filters={state.filters}
              areas={data.jumpAreas}
              selectedPath={selectedArea.path}
              onChange={onFilters}
              onArea={onArea}
              layout="sheet"
              onDone={() => setFiltersOpen(false)}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function MapLoading({ label }: { label: string }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center text-sm text-muted" aria-busy="true">
      {label}
    </div>
  );
}
