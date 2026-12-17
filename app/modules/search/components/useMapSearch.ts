import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TFunction } from "~/kernel";
import { circleRing, type BBox } from "~/kernel/shared";
import type { Locale } from "~/kernel/shared";
import { encodePolygon, searchScope, toSearchParams, type MapSearchState } from "~/modules/search/schemas/mapSearch";
import { useMapUi } from "~/modules/search/mapUiStore";
import { shortPrice } from "~/kernel";
import { fetchListings, fetchPathAt, fetchPoints, HttpError, RateLimitedError, type PointsResponse, type RequestArea } from "./api";
import { createPathLoader } from "./areaPathLoader";
import { canReuse, countInView, countUnits, padBBox, pinsDisagree, pinsToDraw, roundBBox, searchBBoxAfterMove, type PointsCacheEntry } from "./pointsCache";
import { buildingPinLabel, buildingStyle } from "./buildingLabel";
import { featureKey } from "./pinLabels";
import { isBuildingPoint, type AreaSummary, type ListingsPage, type MapPoints, type ViewChange } from "./types";

const DEBOUNCE_MS = 300;
const WORLD: BBox = [-180, -85, 180, 85];
/** Smallest box the map fits to (≈ 1 km), so a single result does not zoom in all the way. */
const MIN_FIT_DEG = 0.005;

/** Bounds of a ring of [lng, lat]. */
export function ringBBox(ring: ReadonlyArray<readonly [number, number]>): BBox {
  const lngs = ring.map((p) => p[0]);
  const lats = ring.map((p) => p[1]);
  return [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)];
}

/** `b` grown to at least MIN_FIT_DEG on each axis, around its centre. */
export function atLeast(b: BBox): BBox {
  const grow = (lo: number, hi: number): [number, number] => {
    const pad = Math.max(0, (MIN_FIT_DEG - (hi - lo)) / 2);
    return [lo - pad, hi + pad];
  };
  const [minLng, maxLng] = grow(b[0], b[2]);
  const [minLat, maxLat] = grow(b[1], b[3]);
  return [minLng, minLat, maxLng, maxLat];
}

interface Options {
  country: string;
  locale: Locale;
  t: TFunction;
  state: MapSearchState;
  initialListings: ListingsPage;
  /** The server counted `initialListings` for this browser's real map size (mapSize.ts), so its total stands. */
  initialCountKnown: boolean;
  initialPath: AreaSummary[];
  /** The server refused the drawn polygon (e.g. it crosses itself). */
  onInvalidPolygon(): void;
  /** "Near me" is outside this country: `country` is the active country it is in, or null (none). */
  onNearOutside(country: string | null): void;
}

/**
 * Data for the map page (SPEC §5.2, §5.6): points, result cards and the
 * address path. The search covers the map view (refreshed 300 ms after the
 * map stops moving), a drawn polygon, a radius around the visitor ("near
 * me") or — for a text search — the whole country, and then the map fits to
 * the results. Outdated requests are aborted; a 429 shows a gentle notice and
 * retries after Retry-After.
 *
 * Pins and list always describe the same search: both requests use the same
 * filters, text and area (the pins a padded copy of the view). In the view
 * scope only the pins inside the last executed search's box are drawn — the
 * box the list counts — so with "search as I move" off, a pan or zoom-out
 * shows the previous results (and says so) until the user searches again. Cached pins are reused while the view stays inside them, so when
 * the list's total and the pins in view disagree (the data changed in
 * between), the pins are refetched; fresh pins that disagree with an older
 * list refetch the list — each at most once per search, so this cannot loop.
 * A failed list request is an error with a retry, never "no results".
 */
export function useMapSearch({ country, locale, t, state, initialListings, initialCountKnown, initialPath, onInvalidPolygon, onNearOutside }: Options) {
  const searchAsMove = useMapUi((s) => s.searchAsMove);
  const setNotice = useMapUi((s) => s.setNotice);
  const fitTo = useMapUi((s) => s.fitTo);
  // Latest values for callbacks created once.
  const onInvalidPolygonRef = useRef(onInvalidPolygon);
  const onNearOutsideRef = useRef(onNearOutside);
  const searchAsMoveRef = useRef(searchAsMove);
  useEffect(() => {
    onInvalidPolygonRef.current = onInvalidPolygon;
    onNearOutsideRef.current = onNearOutside;
    searchAsMoveRef.current = searchAsMove;
  });

  const [view, setView] = useState<ViewChange | null>(null);
  /** Bounds the results are for in the "view" scope (follows the view while "search as I move" is on). */
  const [searchBBox, setSearchBBox] = useState<BBox | null>(null);
  /** The search (`searchId`) the user moved the view away from with "search as I move" off; null: nothing pending. */
  const [pendingMove, setPendingMove] = useState<string | null>(null);
  /** The search itself is fitting the map to its results (country scope): that move is not the user's. */
  const searchFitRef = useRef(false);
  const [cache, setCache] = useState<PointsCacheEntry | null>(null);
  const [path, setPath] = useState<AreaSummary[]>(initialPath);
  const [retryTick, setRetryTick] = useState(0);
  /** Reconciliation: refetch the pins (ignoring the cache) or the list when they disagree. */
  const [pointsTick, setPointsTick] = useState(0);
  /** The pins request in flight (its key), for the progress line; null when none. */
  const [pointsLoading, setPointsLoading] = useState<string | null>(null);
  const [listTick, setListTick] = useState(0);
  /** The first pins request has answered (or failed): until then the map shows its loading overlay. */
  const [pointsSettled, setPointsSettled] = useState(false);
  const reconciled = useRef(new Set<string>());
  const cacheRef = useRef(cache);
  useEffect(() => {
    cacheRef.current = cache;
  });

  const scope = searchScope(state);
  /** Filters + text: what is searched for. */
  const searchKey = useMemo(() => toSearchParams({ filters: state.filters, q: state.q }).toString(), [state.filters, state.q]);
  /** Which search a pending "Search this area" belongs to (read in the debounced move handler). */
  const searchId = `${searchKey}|${scope}`;
  const searchIdRef = useRef(searchId);
  useEffect(() => {
    searchIdRef.current = searchId;
  });
  const nearKey = state.near ? `${state.near.lng},${state.near.lat},${state.radius}` : "";
  const polyKey = state.poly ? encodePolygon(state.poly) : "";
  /** Where it is searched: stable for polygon/near/country, the bbox for the view. */
  const areaKey =
    scope === "polygon" ? polyKey : scope === "near" ? nearKey : scope === "country" ? "country" : (searchBBox?.join(",") ?? "");

  const requestArea: RequestArea | null =
    scope === "polygon"
      ? { poly: state.poly! }
      : scope === "near"
        ? { near: state.near!, radius: state.radius }
        : scope === "country"
          ? { country: true }
          : searchBBox
            ? { bbox: searchBBox }
            : null;

  /** The search the list answers, without the refetch ticks: pins and list reconcile once per search. */
  const listSearchKey = requestArea ? [searchKey, scope, areaKey, state.sort, state.page, locale].join("|") : "";
  const listingsKey = requestArea ? [listSearchKey, retryTick, listTick].join("|") : "";
  /** The pins' cache key for this search (the view scope caches by filters only and checks the bounds). */
  const pointsKey = `${searchKey}|${scope}|${scope === "view" ? "" : areaKey}`;
  /** Result cards and the request they answer (loading = the current request is not that one). The server-rendered
   *  page already answers a polygon/near/country search, so it is not fetched again on load. */
  const [listingsState, setListingsState] = useState<{ key: string; page: ListingsPage; error?: boolean }>(() => ({
    key: scope === "view" ? "" : listingsKey,
    page: initialListings,
  }));
  const listingsRef = useRef(listingsState);
  useEffect(() => {
    listingsRef.current = listingsState;
  });
  const listings = listingsState.page;
  const listingsError = listingsState.key === listingsKey && Boolean(listingsState.error);
  const listingsLoading = listingsKey !== "" && listingsKey !== listingsState.key;

  const handleError = useCallback(
    (error: unknown) => {
      if ((error as Error).name === "AbortError") return;
      if (error instanceof RateLimitedError) {
        setNotice("rate_limited");
        window.setTimeout(() => {
          setNotice(null);
          setRetryTick((n) => n + 1);
        }, error.retryAfterS * 1000);
        return;
      }
      if (error instanceof HttpError && error.status === 400 && error.body?.error === "near_outside_country") {
        onNearOutsideRef.current(error.body.country ?? null);
        return;
      }
      if (error instanceof HttpError && error.status === 400) {
        setNotice("draw_invalid");
        onInvalidPolygonRef.current();
        return;
      }
      setNotice("load_error");
    },
    [setNotice],
  );

  // Map moved: debounce, then follow it (or offer "Search this area").
  const moveTimer = useRef<number | undefined>(undefined);
  const onViewChange = useCallback((v: ViewChange) => {
    window.clearTimeout(moveTimer.current);
    moveTimer.current = window.setTimeout(() => {
      setView(v);
      setSearchBBox((current) => searchBBoxAfterMove(current, v.bbox, searchAsMoveRef.current));
      // "Search this area" is offered only after the user moved the view since the last search, not after the
      // search's own fit to its results.
      const ownFit = searchFitRef.current;
      searchFitRef.current = false;
      setPendingMove(!searchAsMoveRef.current && !ownFit ? searchIdRef.current : null);
    }, DEBOUNCE_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(moveTimer.current), []);

  /** "Search this area": search the current view (the page also sets `in=view` for a text search). */
  const searchThisArea = useCallback(() => {
    if (view) setSearchBBox(roundBBox(view.bbox));
    setPendingMove(null);
  }, [view]);

  // "Near me": show the whole circle.
  useEffect(() => {
    if (!state.near) return;
    fitTo(ringBBox(circleRing(state.near.lng, state.near.lat, state.radius * 1000, 32)));
  }, [nearKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Points: in the view, reuse the cache while the view stays inside it with the same search.
  const forcePoints = useRef(false);
  useEffect(() => {
    if (!requestArea) return;
    const key = pointsKey;
    const force = forcePoints.current;
    forcePoints.current = false;
    if (!force && (scope === "view" ? canReuse(cache, key, searchBBox!) : cache?.filtersKey === key)) return;
    const bboxAtRequest = scope === "view" ? searchBBox : null;
    const listKeyAtRequest = listingsKey;
    const listSearchAtRequest = listSearchKey;

    const controller = new AbortController();
    const padded = scope === "view" ? padBBox(searchBBox!) : null;
    const request: Promise<PointsResponse> = fetchPoints(country, padded ? { bbox: padded } : requestArea, state.filters, state.q, controller.signal);
    const loadingTag = `${key}#${Math.random()}`;
    setPointsLoading(loadingTag);
    request
      // Settled or aborted: done, unless a newer request has taken over.
      .finally(() => {
        setPointsLoading((cur) => (cur === loadingTag ? null : cur));
        if (!controller.signal.aborted) setPointsSettled(true);
      })
      .catch(() => undefined);
    request
      .then((res) => {
        const entry = { filtersKey: key, bbox: padded ?? WORLD, truncated: res.truncated, features: res.features };
        setCache(entry);
        // A load worked: a load error's notice goes; an informational one (e.g. "near me is off") stays.
        if (useMapUi.getState().notice === "load_error") setNotice(null);
        // Fresh pins that disagree with the list already shown for this search: refetch the list (once).
        const shown = listingsRef.current;
        // Tagged by the search, not the request key: the refetch changes `listTick`, and a new tag each time
        // would let pins and list refetch each other forever while they disagree.
        const tag = `list:${listSearchAtRequest}`;
        if (shown.key === listKeyAtRequest && !shown.error && !reconciled.current.has(tag) && pinsDisagree(entry, key, bboxAtRequest, shown.page.total)) {
          reconciled.current.add(tag);
          setListTick((n) => n + 1);
        }
        // A text search over the whole country: fit the map to its results.
        if (scope === "country" && res.bbox) {
          searchFitRef.current = true;
          fitTo(atLeast(res.bbox));
        }
      })
      .catch(handleError);
    return () => controller.abort();
    // `cache` is read, not a trigger: a cache update must not refetch.
  }, [country, searchKey, scope, areaKey, retryTick, pointsTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // Result cards for the same area, search, sort and page.
  useEffect(() => {
    if (!listingsKey || !requestArea) return;
    const controller = new AbortController();
    const bboxAtRequest = scope === "view" ? searchBBox : null;
    fetchListings(country, requestArea, state.filters, state.q, state.sort, state.page, locale, controller.signal)
      .then((page) => {
        setListingsState({ key: listingsKey, page });
        // Cached pins that disagree with this list (the data changed meanwhile): refetch the pins (once).
        const tag = `pins:${listSearchKey}`;
        if (!reconciled.current.has(tag) && pinsDisagree(cacheRef.current, pointsKey, bboxAtRequest, page.total)) {
          reconciled.current.add(tag);
          forcePoints.current = true;
          setPointsTick((n) => n + 1);
        }
      })
      .catch((error) => {
        if ((error as Error).name === "AbortError") return;
        if (error instanceof RateLimitedError) return handleError(error);
        // An error, not "no results": the list shows it with a retry.
        setListingsState((s) => ({ ...s, key: listingsKey, error: true }));
      });
    return () => controller.abort();
  }, [country, listingsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Address path for the map centre: the latest move wins; errors show the country only (areaPathLoader.ts).
  const pathLoader = useMemo(
    () => createPathLoader({ fetchPath: (v, signal) => fetchPathAt(country, v.lng, v.lat, v.zoom, signal).then((r) => r.path), onPath: setPath }),
    [country],
  );
  useEffect(() => () => pathLoader.dispose(), [pathLoader]);
  useEffect(() => {
    if (view) pathLoader.load(view);
  }, [pathLoader, view]);

  // Pins with their labels in the page language: only those the list counts (pointsCache.ts, pinsToDraw).
  const points: MapPoints = useMemo(
    () => ({
      type: "FeatureCollection",
      features: pinsToDraw(cache, scope, searchBBox).map((f) => {
        const p = f.properties;
        // A building with 2+ matching units is one pin ("3 شقق · من 85K"); clusters sum `units` (SPEC §5.4).
        if (isBuildingPoint(p)) {
          return {
            ...f,
            properties: {
              ...p,
              key: featureKey(f),
              units: p.count,
              style: buildingStyle(p.listing_types),
              label: buildingPinLabel(t, p.count, p.unit_types, p.min_price, p.rent_period),
            },
          };
        }
        return { ...f, properties: { ...p, key: featureKey(f), units: 1, label: shortPrice(p.price, p.rent_period, t) } };
      }),
    }),
    [cache, scope, searchBBox, t],
  );

  const visibleCount = cache && searchBBox && scope === "view" ? countInView(cache.features, searchBBox) : (cache ? countUnits(cache.features) : null);

  return {
    scope,
    view,
    onViewChange,
    points,
    truncated: cache?.truncated ?? false,
    listings,
    listingsLoading,
    /** The list request failed: show an error with a retry (not "no results"). */
    listingsError,
    retryListings: () => setRetryTick((n) => n + 1),
    /** Total for the current search (list total; the cached point count while the list loads). Null on the first
     *  load when the server counted a guessed map size: the count waits for the real view instead of changing. */
    total:
      listingsLoading && visibleCount !== null
        ? visibleCount
        : scope === "view" && listingsState.key === "" && !initialCountKnown
          ? null
          : listings.total,
    path,
    /** The user moved the view since the last search while "search as I move" is off: offer "Search this area"
     *  (the view scope, and a text search over the whole country; never a drawn area or "near me"). */
    // A new text search over the whole country searches everywhere again: a move before it is no longer pending.
    pendingMove: pendingMove !== null && !searchAsMove && (scope === "view" || (scope === "country" && pendingMove === searchId)),
    /** The first pins have arrived (or the request failed): the map's loading overlay goes. */
    pointsReady: pointsSettled || cache !== null,
    /** Pins or the list are loading (the 2 px progress line). */
    loading: pointsLoading !== null || listingsLoading,
    searchThisArea,
  };
}
