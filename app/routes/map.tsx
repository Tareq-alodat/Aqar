import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { data, useLoaderData } from "react-router";
import { MobileNav } from "~/kernel/components/layout/MobileNav";
import { ListingCard } from "~/components/listing/ListingCard";
import { BottomSheet, SHEET_PEEK_PX } from "~/components/map/BottomSheet";
import { SlidersHorizontal } from "lucide-react";
import { chip, FilterPanel } from "~/components/map/FilterPanel";
import { LISTING_TYPES } from "~/kernel/shared/constants";
import { AreaChip, AreaPath, JumpTo, MapToolbar, MapToolsMenu, Notice } from "~/components/map/MapChrome";
import { ResultsList } from "~/components/map/ResultsList";
import { NearMe, SearchBox } from "~/components/map/SearchBar";
import type { AreaSuggestion, AreaSummary, ListingCard as Card, ViewChange } from "~/components/map/types";
import { useMapSearch } from "~/components/map/useMapSearch";
import { useSelectedArea } from "~/components/map/useSelectedArea";
import { useMapUrlState } from "~/hooks/useMapUrlState";
import { useMediaQuery } from "~/kernel/hooks/useMediaQuery";
import { useTheme } from "~/kernel/hooks/useTheme";
import { getT } from "~/kernel/i18n";
import { useLocale, useT } from "~/kernel/i18n/useT";
import { circleRing, type BBox } from "~/kernel/shared/geo";
import { dirFor } from "~/kernel/shared/locales";
import type { LngLatPair } from "~/kernel/shared/polyline";
import { countFilters, DEFAULT_SORT, type LngLat, type RadiusKm, type SearchFilters, type Sort } from "~/shared/schemas/mapSearch";
import { mapParamsSchema } from "~/kernel/shared/schemas/routeParams";
import { useMapUi } from "~/store/mapUiStore";
import { loadMapPage } from "~/utils/mapSearch.server";
import { skipSearchOnlyRevalidation } from "~/kernel/utils/revalidate";
import type { Route } from "./+types/map";

// MapLibre needs the browser: load it only on the client.
const MapView = lazy(() => import("~/components/map/MapView"));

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
  const { state, update } = useMapUrlState();

  const hoveredId = useMapUi((s) => s.hoveredId);
  const selectedId = useMapUi((s) => s.selectedId);
  const drawing = useMapUi((s) => s.drawing);
  const fit = useMapUi((s) => s.fit);
  const filtersOpen = useMapUi((s) => s.filtersOpen);
  const { setHovered, select, setDrawing, setFiltersOpen, fitTo } = useMapUi.getState();

  const clearPolygon = useCallback(() => update({ poly: undefined, page: 1 }, { push: true }), [update]);
  const search = useMapSearch({
    country: data.countryCode,
    locale,
    t,
    state,
    initialListings: data.listings,
    initialPath: data.path,
    onInvalidPolygon: clearPolygon,
  });

  // False during SSR and hydration, true afterwards: the map renders only in the browser.
  const mounted = useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );

  const onViewChange = useCallback(
    (v: ViewChange) => {
      search.onViewChange(v);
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
  const applyArea = (area: { id: number; bbox: BBox }) => {
    fitTo(area.bbox);
    update({ filters: { ...state.filters, area: area.id }, page: 1, ...(search.scope === "country" ? { inView: true } : {}) }, { push: true });
  };
  const onArea = (path: AreaSummary[] | null) => {
    if (!path?.length) return update({ filters: { ...state.filters, area: undefined }, page: 1 }, { push: true });
    selectedArea.remember(path);
    applyArea(path.at(-1)!);
  };
  // A link with an area but no map position: fit the real map size to the area once (the server started from a guess).
  const fitOnOpen = useRef(state.filters.area !== undefined && !state.view);
  useEffect(() => {
    if (fitOnOpen.current && selectedArea.area) {
      fitOnOpen.current = false;
      fitTo(selectedArea.area.bbox);
    }
  }, [selectedArea.area, fitTo]);
  // A place chosen in the search box: same as a dropdown choice (its ancestors are looked up).
  const onLocation = (area: AreaSuggestion) => applyArea(area);
  const clearArea = () => onArea(null);
  const onNear = (near: LngLat | undefined) => {
    setDrawing(false);
    update({ near, poly: undefined, inView: false, page: 1 }, { push: true });
  };
  const onRadius = (radius: RadiusKm) => update({ radius, page: 1 }, { push: true });
  const searchThisArea = () => {
    if (search.scope === "country") update({ inView: true, page: 1 }, { push: true });
    search.searchThisArea();
  };
  const searchEverywhere = () => update({ inView: false, page: 1 }, { push: true });

  // The "near me" circle is drawn like a drawn area.
  const nearRing = useMemo(
    () => (state.near ? circleRing(state.near.lng, state.near.lat, state.radius * 1000) : undefined),
    [state.near, state.radius],
  );

  const toolbarProps = { hasPolygon: Boolean(state.poly), pendingMove: search.pendingMove, onClearPolygon: clearPolygon, onSearchThisArea: searchThisArea };

  // Map padding (px) so fits and the centre stay clear of the overlays (below md) and the results sheet (below lg).
  const overlayRef = useRef<HTMLDivElement>(null);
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
    const p = search.points.features.find((f) => f.id === selectedId)?.properties;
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
      isFeatured: p.is_featured,
      thumbnailUrl: null,
    };
  }, [selectedId, search.listings.items, search.points.features, t]);

  const list = (
    <ResultsList
      listings={search.listings}
      total={search.total}
      loading={search.listingsLoading}
      truncated={search.truncated}
      sort={state.sort}
      hasQuery={Boolean(state.q)}
      searching={search.scope === "country" || search.scope === "near"}
      currencyDecimals={data.currencyDecimals}
      error={search.listingsError}
      onRetry={search.retryListings}
      onSort={onSort}
      onPage={onPage}
    />
  );
  const activeFilters = countFilters(state.filters);
  const countKey = search.scope === "country" || search.scope === "near" ? "map.resultsCountSearch" : "map.resultsCount";
  const areaChip = selectedArea.area && <AreaChip area={selectedArea.area} onRemove={clearArea} />;
  const searchRow = (
    <>
      <SearchBox country={data.countryCode} q={state.q} onSearch={onSearch} onLocation={onLocation} />
      <NearMe near={state.near} radius={state.radius} onNear={onNear} onRadius={onRadius} />
    </>
  );

  return (
    <div className="flex h-[calc(100dvh-3.5rem)] flex-col md:h-[calc(100dvh-4rem)]">
      {/* Filter bar above both panes (desktop). */}
      <div className="hidden border-b border-border bg-card px-4 py-3 lg:block">
        <div className="mb-3 flex max-w-3xl items-center gap-2">
          {searchRow}
          {areaChip}
        </div>
        <FilterPanel filters={state.filters} areas={data.jumpAreas} selectedPath={selectedArea.path} onChange={onFilters} onArea={onArea} layout="bar" />
      </div>

      {/* Mobile: search box and "near me" above the type chips. */}
      <div className="flex items-center gap-2 bg-card px-3 pt-1.5 lg:hidden">{searchRow}</div>
      {areaChip && <div className="flex bg-card px-3 pt-2 lg:hidden">{areaChip}</div>}

      {/* Mobile: listing-type chips (scroll sideways) and the filters button, on the same white bar (design v2). */}
      <div className="flex items-center gap-2 border-b border-border bg-card py-1.5 ps-3 lg:hidden">
        <div role="group" aria-label={t("filters.type")} className="flex min-w-0 flex-1 gap-2 overflow-x-auto pe-1 [scrollbar-width:none]">
          <button type="button" className={`${chip(!state.filters.type, "sm")} shrink-0`} aria-pressed={!state.filters.type} onClick={() => onFilters({ ...state.filters, type: undefined })}>
            {t("filters.allTypes")}
          </button>
          {LISTING_TYPES.map((type) => (
            <button
              key={type}
              type="button"
              className={`${chip(state.filters.type === type, "sm")} shrink-0`}
              aria-pressed={state.filters.type === type}
              onClick={() => onFilters({ ...state.filters, type })}
            >
              {t(`listing.types.${type}`)}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setFiltersOpen(true)}
          aria-label={t("filters.button", { count: activeFilters })}
          title={t("filters.button", { count: activeFilters })}
          className="relative me-3 flex size-8 shrink-0 items-center justify-center rounded-full border border-muted/60 bg-background transition-colors duration-150 hover:border-foreground"
        >
          <SlidersHorizontal aria-hidden="true" className="size-5" />
          {activeFilters > 0 && (
            <span aria-hidden="true" className="absolute -top-1 -end-1 flex size-5 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-on-primary">
              {activeFilters}
            </span>
          )}
        </button>
      </div>

      <div className="relative grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[2fr_3fr]">
        {/* Results on the start side (right in Arabic, left in English). */}
        <aside className="hidden min-h-0 flex-col border-e border-border bg-background lg:flex">{list}</aside>

        {/* Pins drawn and the results total, for the dev hydration check (both are public counts). */}
        <div
          className="relative min-h-0 overflow-hidden bg-card"
          data-map-pins={search.points.features.length}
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
                selectedArea={selectedArea.area ? { id: selectedArea.area.id, level: selectedArea.area.level } : null}
                activeId={hoveredId ?? selectedId}
                drawing={drawing}
                fit={fit}
                controlLabels={controlLabels}
                onViewChange={onViewChange}
                onPinClick={select}
                onPinHover={setHovered}
                onDrawFinish={onDrawFinish}
              />
            </Suspense>
          ) : (
            <MapLoading label={t("map.loadingMap")} />
          )}

          {/* Overlays: address path, jump-to and tools at the top start corner. Below md the jump and draw
              controls sit behind one menu button (also in the narrow split view, lg–xl), so they do not cover the
              pins; the map is padded below them. */}
          <div ref={overlayRef} className="pointer-events-none absolute inset-x-3 top-3 z-10 flex flex-col items-start gap-2">
            <div className="pointer-events-auto flex max-w-full items-start gap-2">
              <div className="md:max-lg:hidden xl:hidden">
                <MapToolsMenu>
                  <JumpTo areas={data.jumpAreas} selectedPath={selectedArea.path} onArea={onArea} />
                  <MapToolbar show="controls" {...toolbarProps} />
                </MapToolsMenu>
              </div>
              <div className="min-w-0">
                <AreaPath country={data.country} countryBBox={countryBBox} path={search.path} />
              </div>
            </div>
            <div className="pointer-events-auto flex flex-wrap items-start gap-2 max-md:hidden lg:max-xl:hidden">
              <JumpTo areas={data.jumpAreas} selectedPath={selectedArea.path} onArea={onArea} />
            </div>
            <div className="pointer-events-auto max-md:hidden lg:max-xl:hidden">
              <MapToolbar {...toolbarProps} />
            </div>
            <div className="pointer-events-auto md:max-lg:hidden xl:hidden">
              <MapToolbar show="prompts" {...toolbarProps} />
            </div>
            {/* Text search: over the whole country ↔ in the map area. */}
            {search.scope === "country" && (
              <button type="button" onClick={searchThisArea} className="pointer-events-auto rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-on-primary shadow-lg transition-colors duration-150 hover:bg-primary-hover">
                {t("map.searchThisArea")}
              </button>
            )}
            {state.q && state.inView && search.scope === "view" && (
              <button type="button" onClick={searchEverywhere} className="pointer-events-auto rounded-lg border border-border bg-surface/95 px-3 py-1.5 text-sm font-medium shadow-lg transition-colors duration-150 hover:bg-card">
                {t("search.everywhere", { country: t(`countries.${data.country}`) })}
              </button>
            )}
          </div>

          <div className="pointer-events-none absolute inset-x-3 bottom-24 z-10 lg:bottom-10">
            <Notice />
          </div>

          {/* Mobile: mini card for a clicked pin, above the sheet. */}
          {selected && (
            <div className="absolute inset-x-3 bottom-24 z-30 lg:hidden">
              <div className="relative">
                <ListingCard item={selected} currencyDecimals={data.currencyDecimals} compact active />
                <button
                  type="button"
                  onClick={() => select(null)}
                  aria-label={t("map.closeCard")}
                  className="absolute -top-2 end-2 flex size-7 items-center justify-center rounded-full border border-border bg-surface text-muted shadow"
                >
                  ×
                </button>
              </div>
            </div>
          )}

          <div className="lg:hidden">
            <BottomSheet summary={<span className="text-sm font-semibold">{search.listingsError ? t("list.loadError") : t(countKey, { count: search.total })}</span>}>
              {list}
            </BottomSheet>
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
            <button type="button" onClick={() => setFiltersOpen(false)} className="rounded-lg px-3 py-1.5 text-sm hover:bg-card">
              {t("filters.done")}
            </button>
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
