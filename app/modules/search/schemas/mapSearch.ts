import { z } from "zod";
import { LISTING_TYPES, type ListingType } from "../../../kernel/shared";
import { PROPERTY_TYPES, type PropertyType } from "~/modules/listings/shared";
import { groupOf, PROPERTY_GROUPS, type PropertyGroup } from "../../listings/shared";
import { SITE_COUNTRIES, toCountryCode } from "../../../kernel/shared";
import type { BBox } from "../../../kernel/shared";
import { decodePolyline, encodePolyline, type LngLatPair } from "../../../kernel/shared";

/**
 * Map search state (SPEC §5.2–5.4). One definition for the URL (`useMapUrlState`),
 * the page loader and `/api/v1/map/*` + `/api/v1/listings`:
 * `?lat=31.95&lng=35.91&z=12&type=sale&g=residential&pt=apartment,villa&minPrice=50000&beds=2,3&poly=<encoded>`.
 * Property group `g` and types `pt` (SPEC §4.1); the old `cat=` is still read (`LEGACY_CAT`).
 * Text search (§5.6, milestone 4b) adds `q`, `near=lng,lat&radius=` and `in=view`.
 * URLs are parsed leniently (bad values are dropped); the API is strict (400).
 */

export const AMENITIES = ["pool", "parking", "garden", "elevator", "furnished"] as const;
export type Amenity = (typeof AMENITIES)[number];

/** `relevance` applies to text searches only (and is their default). */
export const SORTS = ["newest", "price_asc", "price_desc", "beds_desc", "views", "ppsqm_asc", "relevance"] as const;
export type Sort = (typeof SORTS)[number];
export const DEFAULT_SORT: Sort = "newest";

/** Bedroom choices; 5 means "5 or more". */
export const BED_OPTIONS = [1, 2, 3, 4, 5] as const;
export const BEDS_OR_MORE = 5;

export const PAGE_SIZE = 20;
export const POINTS_CAP = 3000;
export const POLYGON_MAX_POINTS = 100;
const MAX_PAGE = 500;

/** Free-text search (§5.6). */
export const Q_MAX_LENGTH = 100;
/** "Near me" radius choices in km; the location is rounded to 3 decimals (~100 m) in the URL and API. */
export const RADII_KM = [1, 2, 5, 10] as const;
/** Price-change filter periods in days (`pcDays`, SPEC §5.3); 30 when `pc` is set without one. */
export const PRICE_CHANGE_DAYS = [7, 30, 90] as const;
export type PriceChangeDays = (typeof PRICE_CHANGE_DAYS)[number];
export const DEFAULT_PRICE_CHANGE_DAYS: PriceChangeDays = 30;
/** A price drop counts (the filter, the "Price reduced" tag and, from milestone 8, the alert) from 2 % (SPEC §5.7, §33.1). */
export const PRICE_DROP_MIN = 0.02;
export type RadiusKm = (typeof RADII_KM)[number];
export const DEFAULT_RADIUS_KM: RadiusKm = 2;
export const NEAR_DECIMALS = 3;

export interface LngLat {
  lng: number;
  lat: number;
}

export interface SearchFilters {
  type?: ListingType;
  /** Property group (chips). */
  g?: PropertyGroup;
  /** Property types (multi-select), within `g` when both are set. */
  pt?: PropertyType[];
  minPrice?: number;
  maxPrice?: number;
  minArea?: number;
  maxArea?: number;
  beds?: number[];
  baths?: number;
  amen?: Amenity[];
  maxAge?: number;
  /** Price per m² range (SPEC §5.7): `price / area_sqm`; listings without an area drop out only while it is set. */
  ppm2Min?: number;
  ppm2Max?: number;
  /** `pc=reduced`: the asking price was lowered by 2 % or more within `pcDays` (from `price_history`, SPEC §5.7). */
  pc?: "reduced";
  /** Only with `pc`. */
  pcDays?: PriceChangeDays;
  /** Governorate or city id: listings anywhere inside it. */
  area?: number;
}

export interface MapView {
  lat: number;
  lng: number;
  z: number;
}

export interface MapSearchState {
  view?: MapView;
  filters: SearchFilters;
  sort: Sort;
  page: number;
  /** Draw-to-search polygon (closed ring); replaces bbox filtering. */
  poly?: LngLatPair[];
  /** Free text (trimmed, ≤ Q_MAX_LENGTH). Without an area it searches the whole country. */
  q?: string;
  /** "Near me": rounded location; searches within `radius` km. Never together with `poly` or `filters.area`. */
  near?: LngLat;
  radius: RadiusKm;
  /**
   * `aj=1`: the area (`filters.area`) came from a jump in the search box (SPEC §5.6), not from a filter choice: it
   * limits the results while the map stays in it and is dropped when the view leaves it. Only with an area.
   */
  jump?: boolean;
  /** `in=view`: limit a text search to the map view ("Search this area"). */
  inView: boolean;
}

/**
 * Which area a search covers: a drawn polygon, a radius around a point, the
 * whole country (text search) or the map view.
 */
export type SearchScope = "polygon" | "near" | "country" | "view";

export function searchScope(state: Pick<MapSearchState, "poly" | "near" | "q" | "inView">): SearchScope {
  if (state.poly) return "polygon";
  if (state.near) return "near";
  if (state.q && !state.inView) return "country";
  return "view";
}

export const defaultSortFor = (state: Pick<MapSearchState, "q">): Sort => (state.q ? "relevance" : DEFAULT_SORT);

/** Collapses whitespace and drops control characters; empty → undefined. */
export function cleanQuery(raw: string): string | undefined {
  // eslint-disable-next-line no-control-regex
  const q = raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return q === "" ? undefined : q;
}

const roundTo = (n: number, places: number) => Number(n.toFixed(places));
export const roundNear = (p: LngLat): LngLat => ({ lng: roundTo(p.lng, NEAR_DECIMALS), lat: roundTo(p.lat, NEAR_DECIMALS) });

const nearSchema = z
  .string()
  .max(40)
  .transform((s) => s.split(",").map((x) => (x.trim() === "" ? Number.NaN : Number(x))))
  .pipe(z.tuple([z.number().finite().min(-180).max(180), z.number().finite().min(-90).max(90)]))
  .transform(([lng, lat]) => roundNear({ lng, lat }));

const money = z.coerce.number().finite().min(0).max(1e11);
const sqm = z.coerce.number().finite().min(0).max(1e7);
const smallInt = (max: number) => z.coerce.number().int().min(0).max(max);
const csv = z
  .string()
  .max(200)
  .transform((s) => s.split(",").filter(Boolean));

/** Filter fields as URL strings → typed values. */
const FILTER_FIELDS = {
  type: z.enum(LISTING_TYPES),
  g: z.enum(PROPERTY_GROUPS),
  pt: csv
    .pipe(z.array(z.enum(PROPERTY_TYPES)).min(1).max(PROPERTY_TYPES.length))
    .transform((xs) => [...new Set(xs)].sort()),
  minPrice: money,
  maxPrice: money,
  minArea: sqm,
  maxArea: sqm,
  beds: csv
    .transform((xs) => xs.map((x) => (/^\d+$/.test(x) ? Number(x) : Number.NaN)))
    .pipe(z.array(z.number().int().min(0).max(BEDS_OR_MORE)).min(1).max(BED_OPTIONS.length + 1))
    .transform((xs) => [...new Set(xs)].sort((a, b) => a - b)),
  baths: smallInt(10).pipe(z.number().min(1)),
  amen: csv
    .pipe(z.array(z.enum(AMENITIES)).min(1).max(AMENITIES.length))
    .transform((xs) => [...new Set(xs)].sort()),
  maxAge: smallInt(200),
  ppm2Min: money,
  ppm2Max: money,
  pc: z.enum(["reduced"]),
  pcDays: z.coerce
    .number()
    .int()
    .refine((n): n is PriceChangeDays => (PRICE_CHANGE_DAYS as readonly number[]).includes(n))
    .transform((n) => n as PriceChangeDays),
  area: z.coerce.number().int().positive().max(2_147_483_647),
} satisfies Record<keyof SearchFilters, z.ZodType>;

const FILTER_KEYS = Object.keys(FILTER_FIELDS) as Array<keyof SearchFilters>;

const viewSchema = z.object({
  lat: z.coerce.number().finite().min(-85).max(85),
  lng: z.coerce.number().finite().min(-180).max(180),
  z: z.coerce.number().finite().min(0).max(22),
});

type Params = URLSearchParams | Record<string, string | undefined>;
const getParam = (p: Params, key: string): string | undefined => {
  const v = p instanceof URLSearchParams ? p.get(key) : p[key];
  return v === null || v === undefined || v === "" ? undefined : v;
};

/** Ordered min/max: a reversed range is swapped rather than rejected. */
function orderRange(f: SearchFilters, min: "minPrice" | "minArea" | "ppm2Min", max: "maxPrice" | "maxArea" | "ppm2Max") {
  const lo = f[min];
  const hi = f[max];
  if (lo !== undefined && hi !== undefined && lo > hi) {
    f[min] = hi;
    f[max] = lo;
  }
}

/** The five categories before the taxonomy (SPEC §4.1) → the new filters. */
export const LEGACY_CAT = {
  house: { pt: ["house"] },
  apartment: { pt: ["apartment"] },
  land: { pt: ["land"] },
  villa: { pt: ["villa"] },
  commercial: { g: "commercial" },
} as const satisfies Record<string, Pick<SearchFilters, "g" | "pt">>;

/** Types outside the chosen group are dropped (and the type list with them if none is left). */
function normalizeTypes(f: SearchFilters) {
  if (f.g && f.pt) {
    const kept = f.pt.filter((t) => groupOf(t) === f.g);
    if (kept.length) f.pt = kept;
    else delete f.pt;
  }
}

/** The property types a search allows (undefined = all): the chosen types, else the group's. */
export function searchTypes(f: SearchFilters): PropertyType[] | undefined {
  if (f.pt?.length) return f.pt;
  if (f.g) return PROPERTY_TYPES.filter((t) => groupOf(t) === f.g);
  return undefined;
}

export function decodePolygon(value: string): LngLatPair[] | null {
  const points = decodePolyline(value);
  if (!points || points.length < 3) return null;
  const [first, last] = [points[0]!, points[points.length - 1]!];
  const ring = first[0] === last[0] && first[1] === last[1] ? points : [...points, first];
  if (ring.length > POLYGON_MAX_POINTS + 1) return null;
  if (ring.some(([lng, lat]) => Math.abs(lng) > 180 || Math.abs(lat) > 90)) return null;
  return ring;
}

export function encodePolygon(ring: readonly LngLatPair[]): string {
  // The ring is closed on decode; drop the repeated last point to keep URLs short.
  const open = ring.length > 3 && ring[0]![0] === ring.at(-1)![0] && ring[0]![1] === ring.at(-1)![1] ? ring.slice(0, -1) : ring;
  return encodePolyline(open);
}

export interface ParseResult {
  state: MapSearchState;
  /** Parameters that were present but invalid (strict callers answer 400). */
  invalid: string[];
}

/** Map search state from URL/query parameters. Invalid values are dropped and reported in `invalid`. */
export function parseMapSearch(params: Params): ParseResult {
  const invalid: string[] = [];
  const filters: SearchFilters = {};
  for (const key of FILTER_KEYS) {
    const raw = getParam(params, key);
    if (raw === undefined) continue;
    const parsed = FILTER_FIELDS[key].safeParse(raw);
    if (parsed.success) (filters as Record<string, unknown>)[key] = parsed.data;
    else invalid.push(key);
  }
  orderRange(filters, "minPrice", "maxPrice");
  orderRange(filters, "minArea", "maxArea");
  orderRange(filters, "ppm2Min", "ppm2Max");
  // The period means nothing without the price-change filter (and 30 days is the default, never written).
  if (!filters.pc || filters.pcDays === DEFAULT_PRICE_CHANGE_DAYS) delete filters.pcDays;
  normalizeTypes(filters);
  // Links from before the taxonomy (`cat=`, SPEC §4.1): read once, written back as g/pt.
  const rawCat = getParam(params, "cat");
  if (rawCat !== undefined && !filters.g && !filters.pt) {
    const legacy = (LEGACY_CAT as Record<string, Pick<SearchFilters, "g" | "pt">>)[rawCat];
    if (legacy) Object.assign(filters, legacy);
    else invalid.push("cat");
  }

  let view: MapView | undefined;
  const rawView = { lat: getParam(params, "lat"), lng: getParam(params, "lng"), z: getParam(params, "z") };
  if (rawView.lat !== undefined || rawView.lng !== undefined || rawView.z !== undefined) {
    const parsed = viewSchema.safeParse(rawView);
    if (parsed.success) view = parsed.data;
    else invalid.push("view");
  }

  let q: string | undefined;
  const rawQ = getParam(params, "q");
  if (rawQ !== undefined) {
    // Whitespace only means no query; longer than Q_MAX_LENGTH (after collapsing spaces) is invalid.
    const cleaned = rawQ.length <= Q_MAX_LENGTH * 4 ? cleanQuery(rawQ) : undefined;
    if (rawQ.length > Q_MAX_LENGTH * 4 || (cleaned !== undefined && cleaned.length > Q_MAX_LENGTH)) invalid.push("q");
    else q = cleaned;
  }

  let sort: Sort = defaultSortFor({ q });
  const rawSort = getParam(params, "sort");
  if (rawSort !== undefined) {
    const parsed = z.enum(SORTS).safeParse(rawSort);
    // Relevance needs a text query; without one the default order applies.
    if (parsed.success) sort = parsed.data === "relevance" && !q ? DEFAULT_SORT : parsed.data;
    else invalid.push("sort");
  }

  let page = 1;
  const rawPage = getParam(params, "page");
  if (rawPage !== undefined) {
    const parsed = z.coerce.number().int().min(1).max(MAX_PAGE).safeParse(rawPage);
    if (parsed.success) page = parsed.data;
    else invalid.push("page");
  }

  let poly: LngLatPair[] | undefined;
  const rawPoly = getParam(params, "poly");
  if (rawPoly !== undefined) {
    const ring = rawPoly.length <= 4000 ? decodePolygon(rawPoly) : null;
    if (ring) poly = ring;
    else invalid.push("poly");
  }

  let near: LngLat | undefined;
  const rawNear = getParam(params, "near");
  if (rawNear !== undefined) {
    const parsed = nearSchema.safeParse(rawNear);
    // "Near me" is exclusive with a drawn area and with the area filter: those win (an old link with both keeps
    // the area). The API refuses the pair; the page drops `near`.
    if (parsed.success && !poly && filters.area === undefined) near = parsed.data;
    else invalid.push("near");
  }

  let radius: RadiusKm = DEFAULT_RADIUS_KM;
  const rawRadius = getParam(params, "radius");
  if (rawRadius !== undefined) {
    const n = /^\d{1,2}$/.test(rawRadius) ? Number(rawRadius) : Number.NaN;
    if ((RADII_KM as readonly number[]).includes(n)) radius = n as RadiusKm;
    else invalid.push("radius");
  }

  let inView = false;
  const rawIn = getParam(params, "in");
  if (rawIn !== undefined) {
    if (rawIn === "view") inView = true;
    else invalid.push("in");
  }

  const jump = getParam(params, "aj") === "1" && filters.area !== undefined && !poly ? true : undefined;
  return { state: { view, filters, sort, page, poly, q, near, radius, inView, ...(jump ? { jump } : {}) }, invalid };
}

const round = (n: number, places: number) => Number(n.toFixed(places));

/** URL parameters for a search state, in a stable order (shareable links). */
export function toSearchParams(state: Partial<MapSearchState>): URLSearchParams {
  const out = new URLSearchParams();
  if (state.view) {
    out.set("lat", String(round(state.view.lat, 5)));
    out.set("lng", String(round(state.view.lng, 5)));
    out.set("z", String(round(state.view.z, 2)));
  }
  const f = state.filters ?? {};
  for (const key of FILTER_KEYS) {
    const v = f[key];
    if (v === undefined || (Array.isArray(v) && v.length === 0)) continue;
    out.set(key, Array.isArray(v) ? v.join(",") : String(v));
  }
  if (state.q) out.set("q", state.q);
  if (state.sort && state.sort !== defaultSortFor(state) && (state.sort !== "relevance" || state.q)) out.set("sort", state.sort);
  if (state.page && state.page > 1) out.set("page", String(state.page));
  if (state.poly) out.set("poly", encodePolygon(state.poly));
  if (state.near && !state.poly && state.filters?.area === undefined) {
    const p = roundNear(state.near);
    out.set("near", `${p.lng},${p.lat}`);
    if (state.radius && state.radius !== DEFAULT_RADIUS_KM) out.set("radius", String(state.radius));
  }
  if (state.inView && state.q && !state.poly && !state.near) out.set("in", "view");
  if (state.jump && state.filters?.area !== undefined && !state.poly) out.set("aj", "1");
  return out;
}

/** Number of active filters (for the mobile "Filters (3)" button); the price-change period is part of its filter. */
export function countFilters(f: SearchFilters): number {
  return FILTER_KEYS.filter((k) => k !== "pcDays" && f[k] !== undefined && !(Array.isArray(f[k]) && (f[k] as unknown[]).length === 0)).length;
}

export const SITE_COUNTRY_CODES = SITE_COUNTRIES.map(toCountryCode) as [string, ...string[]];
export const countryCodeSchema = z.enum(SITE_COUNTRY_CODES);

/** `minLng,minLat,maxLng,maxLat` */
export const bboxSchema = z
  .string()
  .max(100)
  .transform((s) => s.split(",").map(Number))
  .pipe(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90), z.number().min(-180).max(180), z.number().min(-90).max(90)]))
  .refine(([minLng, minLat, maxLng, maxLat]) => minLng < maxLng && minLat < maxLat, "empty bbox")
  .transform((b) => b as BBox);

/** GeoJSON polygon body for POST /map/points (one ring, closed, ≤ POLYGON_MAX_POINTS corners). */
export const polygonSchema = z
  .object({
    type: z.literal("Polygon"),
    coordinates: z
      .array(z.array(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])).min(4).max(POLYGON_MAX_POINTS + 1))
      .length(1),
  })
  .refine(({ coordinates: [ring] }) => {
    const first = ring![0]!;
    const last = ring!.at(-1)!;
    return first[0] === last[0] && first[1] === last[1];
  }, "ring must be closed");

/**
 * The search moved to another country's map ("near me" found the user there, SPEC §5.6): the location, radius,
 * listing type, property types and the other country-neutral filters stay; the area (another country's ids),
 * the drawn polygon, the map view, prices (another currency) and the page are dropped.
 */
export function paramsForCountrySwitch(state: MapSearchState): URLSearchParams {
  const { area: _area, minPrice: _min, maxPrice: _max, ppm2Min: _pmin, ppm2Max: _pmax, ...filters } = state.filters;
  return toSearchParams({ filters, q: state.q, sort: state.sort, near: state.near, radius: state.radius });
}

/** The price-change period in effect (`pcDays`, else the default). */
export const priceChangeDays = (f: SearchFilters): PriceChangeDays => f.pcDays ?? DEFAULT_PRICE_CHANGE_DAYS;

/** Something narrowing the results, which the empty state names with a button to remove it. */
export type NarrowingFilter =
  | "near"
  | "area"
  | "poly"
  | "q"
  | "type"
  | "propertyType"
  | "price"
  | "ppm2"
  | "priceChange"
  | "rooms"
  | "size"
  | "amenities"
  | "age";

/** The narrowing filters set in `state`, in display order, each with the state patch that removes it. */
export function narrowingFilters(state: MapSearchState): Array<{ key: NarrowingFilter; remove: Partial<MapSearchState> }> {
  const f = state.filters;
  const without = (...keys: Array<keyof SearchFilters>): Partial<MapSearchState> => {
    const next = { ...f };
    for (const k of keys) delete next[k];
    return { filters: next, page: 1 };
  };
  const out: Array<{ key: NarrowingFilter; remove: Partial<MapSearchState> }> = [];
  if (state.near) out.push({ key: "near", remove: { near: undefined, page: 1 } });
  if (f.area !== undefined) out.push({ key: "area", remove: without("area") });
  if (state.poly) out.push({ key: "poly", remove: { poly: undefined, page: 1 } });
  if (state.q) out.push({ key: "q", remove: { q: undefined, inView: false, sort: state.sort === "relevance" ? DEFAULT_SORT : state.sort, page: 1 } });
  if (f.type) out.push({ key: "type", remove: without("type") });
  if (f.g || f.pt?.length) out.push({ key: "propertyType", remove: without("g", "pt") });
  if (f.minPrice !== undefined || f.maxPrice !== undefined) out.push({ key: "price", remove: without("minPrice", "maxPrice") });
  if (f.ppm2Min !== undefined || f.ppm2Max !== undefined) out.push({ key: "ppm2", remove: without("ppm2Min", "ppm2Max") });
  if (f.pc) out.push({ key: "priceChange", remove: without("pc", "pcDays") });
  if (f.beds?.length || f.baths !== undefined) out.push({ key: "rooms", remove: without("beds", "baths") });
  if (f.minArea !== undefined || f.maxArea !== undefined) out.push({ key: "size", remove: without("minArea", "maxArea") });
  if (f.amen?.length) out.push({ key: "amenities", remove: without("amen") });
  if (f.maxAge !== undefined) out.push({ key: "age", remove: without("maxAge") });
  return out;
}

/** "Clear all filters": every narrowing filter removed; the map view and sort stay. */
export function clearAllFilters(state: MapSearchState): Partial<MapSearchState> {
  return { filters: {}, near: undefined, poly: undefined, q: undefined, inView: false, sort: state.sort === "relevance" ? DEFAULT_SORT : state.sort, page: 1 };
}
