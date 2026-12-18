import { data, redirect, type AppLoadContext } from "react-router";
import type { CountrySlug } from "~/kernel/shared";
import { toCountryCode } from "~/kernel/shared";
import { bboxAround, viewForBBox } from "~/kernel/shared";
import type { Locale } from "~/kernel/shared";
import { paramsForCountrySwitch, parseMapSearch, searchScope } from "~/modules/search/schemas/mapSearch";
import { env } from "../../../server/kernel";
import { findCountryAt, getAreaCountry, getAreaTree, getAreaWithPath, getPathAt } from "../../../server/modules/geo";
import { getCountry, listActiveCountries } from "../../../server/kernel";
import { DEFAULT_MAP_SIZE, mapSizeFromCookie } from "~/modules/search/mapSize";
import { assertValidPolygon, InvalidPolygonError, searchListings, type SearchArea } from "../../../server/modules/search/services/searchService";

/**
 * Server-rendered first paint of the map page (SPEC §5): results, count and
 * address path for the URL's view, before the map (client-only) loads.
 * The browser takes over through /api/v1 afterwards.
 */

export async function loadMapPage(context: AppLoadContext, request: Request, country: CountrySlug, locale: Locale) {
  const db = context.services.db;
  const code = toCountryCode(country);
  const info = await getCountry(db, code);
  if (!info) throw data(null, { status: 404 });

  // The map's real size in this browser when it has told us (mapSize.ts), so the first paint counts the same view
  // the browser will search; else a desktop guess, and the page waits for the browser's own count.
  const knownSize = mapSizeFromCookie(request.headers.get("Cookie"));
  const size = knownSize ?? DEFAULT_MAP_SIZE;
  const parsedState = parseMapSearch(new URL(request.url).searchParams).state;
  const activeCountries = await listActiveCountries(db);

  // "Near me" from a shared link (SPEC §5.6): it must be inside this country. In another active country the
  // search moves there; in none, `near` is dropped and the page says where AQAR is available.
  let nearUnavailable = false;
  let state = parsedState;
  if (state.near) {
    const at = await findCountryAt(db, state.near, activeCountries.map((c) => c.code));
    if (at && at !== code) {
      const params = paramsForCountrySwitch(state).toString();
      throw redirect(`/${locale}/${at.toLowerCase()}/map${params ? `?${params}` : ""}`);
    }
    if (!at) {
      nearUnavailable = true;
      state = { ...state, near: undefined };
    }
  }
  // The selected-area filter (`area=`): its ancestors for the chip, outline and dropdowns.
  const selectedAreaPath = state.filters.area !== undefined ? await getAreaWithPath(db, code, state.filters.area) : null;
  // An area of another active country (an old link, or one built for the wrong country): open that country's map
  // with the same query instead of an empty map here.
  if (state.filters.area !== undefined && !selectedAreaPath) {
    const areaCountry = await getAreaCountry(db, state.filters.area);
    if (areaCountry && areaCountry !== code && activeCountries.some((c) => c.code === areaCountry)) {
      throw redirect(`/${locale}/${areaCountry.toLowerCase()}/map${new URL(request.url).search}`);
    }
  }
  // A link with an area but no map position opens on that area.
  const selected = selectedAreaPath?.at(-1);
  const view =
    state.view ??
    (selected ? viewForBBox(selected.bbox, size.width, size.height) : { lat: info.center.lat, lng: info.center.lng, z: info.zoom });

  let poly = state.poly;
  if (poly) {
    try {
      await assertValidPolygon(db, poly);
    } catch (error) {
      if (!(error instanceof InvalidPolygonError)) throw error;
      poly = undefined;
    }
  }
  // Same scope as the browser and the API (SPEC §5.6): polygon, near me, whole country (text) or the view.
  const scope = searchScope({ ...state, poly });
  const area: SearchArea =
    scope === "polygon"
      ? { kind: "polygon", ring: poly! }
      : scope === "near"
        ? { kind: "near", center: state.near!, radiusM: state.radius * 1000 }
        : scope === "country"
          ? { kind: "country" }
          : { kind: "bbox", bbox: bboxAround(view.lng, view.lat, view.z, size.width, size.height) };

  const [tree, listings, path] = await Promise.all([
    getAreaTree(db, code),
    searchListings(db, code, area, state.filters, state.sort, state.page, locale, state.q),
    getPathAt(db, code, view, view.z),
  ]);

  return {
    countryCode: code,
    currency: info.currency,
    currencyDecimals: info.currencyDecimals,
    view,
    levels: tree.levels.map((l) => ({ level: l.level, minZoom: l.minZoom })),
    jumpAreas: tree.areas,
    listings,
    /** The list was counted for this browser's real map size (else for a guessed one, and may change on load). */
    mapSizeKnown: knownSize !== null,
    path,
    selectedAreaPath,
    activeCountries,
    nearUnavailable,
    styles: { dark: env.MAP_STYLE_URL_DARK, light: env.MAP_STYLE_URL_LIGHT },
  };
}
