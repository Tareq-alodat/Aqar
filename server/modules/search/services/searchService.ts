import type { Knex } from "knex";
import { RENT_MONTHLY_FACTOR, RENT_PERIODS, type ListingType, type RentPeriod } from "../../../../app/kernel/shared";
import type { PropertyType } from "../../../../app/modules/listings/shared";
import type { BBox } from "../../../../app/kernel/shared";
import type { Locale } from "../../../../app/kernel/shared";
import { maskContacts } from "../../../../app/modules/listings/shared";
import type { LngLatPair } from "../../../../app/kernel/shared";
import { extractTypeWords } from "../../../../app/modules/listings/shared";
import { latestPriceChangeSql, listingsWithProperty } from "../../listings";
import { BEDS_OR_MORE, PAGE_SIZE, parseMapSearch, POINTS_CAP, PRICE_DROP_MIN, priceChangeDays, searchTypes, type LngLat, type SearchFilters, type Sort } from "../../../../app/modules/search/shared";

/**
 * Map search (SPEC §5.4) and text search (§5.6). Public: published listings
 * only, `display_point` only (never `point`), explicit output fields (no
 * phone, address or identifiers — CLAUDE.md rules 1–2); contact details in
 * titles are masked (§8.1).
 */

export type SearchArea =
  | { kind: "bbox"; bbox: BBox }
  | { kind: "polygon"; ring: LngLatPair[] }
  /** "Near me": within `radiusM` metres of a point (§5.6). */
  | { kind: "near"; center: LngLat; radiusM: number }
  /** The whole country (text search without an area). */
  | { kind: "country" };

/** One listing (alone, or the only matching unit of its building: then with `group_id`). */
export interface PointProperties {
  id: number;
  price: number | null;
  currency: string;
  listing_type: ListingType;
  rent_period: RentPeriod | null;
  property_type: PropertyType;
  group_id?: string;
}

/** A building with two or more matching units (SPEC §4.3, §5.4): one pin for all of them. */
export interface BuildingPointProperties {
  group_id: string;
  /** Matching published units. */
  count: number;
  unit_types: PropertyType[];
  listing_types: ListingType[];
  /**
   * "From" price: the lowest sale price when any matching unit is for sale; else the lowest rent when every matching
   * unit is for rent with the same period; else null (a sale price and a monthly rent are never compared).
   */
  min_price: number | null;
  currency: string;
  /** Only when every matching unit is for rent with the same period. */
  rent_period: RentPeriod | null;
}

export type PointFeature =
  | { type: "Feature"; id: number; geometry: { type: "Point"; coordinates: [number, number] }; properties: PointProperties }
  | { type: "Feature"; geometry: { type: "Point"; coordinates: [number, number] }; properties: BuildingPointProperties };

export interface PointsResult {
  type: "FeatureCollection";
  /** At most POINTS_CAP features (a building counts once). */
  features: PointFeature[];
  truncated: boolean;
  /** Bounds of all matches (not only the first POINTS_CAP) for text searches; null when nothing matches. */
  bbox?: BBox | null;
}

export interface ListingCard {
  id: number;
  /** URL slug: the detail page is /:lang/property/{id}-{slug}. */
  slug: string | null;
  title: string;
  price: number | null;
  currency: string;
  listingType: ListingType;
  rentPeriod: RentPeriod | null;
  propertyType: PropertyType;
  areaName: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  areaSqm: number | null;
  thumbnailUrl: string | null;
  /** When the listing was published (ISO), for the list's day headers under the newest sort (SPEC §5.7). */
  publishedAt: string | null;
  /** "Price reduced" (SPEC §5.7): the latest asking-price change was a drop of 2 % or more. Never affects order. */
  priceDrop: PriceDrop | null;
  /**
   * Set when this card stands for a building with 2+ matching units (SPEC §5.4): the card is placed at its best
   * unit under the chosen sort (the fields above are that unit's), and expands to the units (/map/groups/:id).
   */
  building?: BuildingCard;
}

export interface PriceDrop {
  /** Whole percent, at least 2. */
  pct: number;
  /** When the price was lowered (ISO). */
  at: string;
}

export interface BuildingCard {
  groupId: string;
  /** Matching units in the building. */
  count: number;
  unitTypes: PropertyType[];
  /** "From" price (as the building pin's min_price), and the photo of the cheapest matching unit. */
  minPrice: number | null;
  rentPeriod: RentPeriod | null;
  thumbnailUrl: string | null;
}

export interface ListingsResult {
  items: ListingCard[];
  /** Matching listings (units): the count header. */
  total: number;
  /** Cards over all pages (a building with 2+ matching units is one card): the paging. */
  cards: number;
  page: number;
  pageSize: number;
}

export class InvalidPolygonError extends Error {
  constructor() {
    super("invalid polygon");
  }
}

/** A rent's monthly equivalent in SQL, from the one factor table (the factors are code constants, not input). */
const MONTHLY_RENT_SQL = `(l.price * CASE l.rent_period ${RENT_PERIODS.map((r) => `WHEN '${r}' THEN ${RENT_MONTHLY_FACTOR[r]}`).join(" ")} ELSE 1 END)`;

const polygonJson = (ring: LngLatPair[]) => JSON.stringify({ type: "Polygon", coordinates: [ring] });

/** Self-intersecting or degenerate polygons are refused (400) rather than guessed at. */
export async function assertValidPolygon(db: Knex, ring: LngLatPair[]): Promise<void> {
  const r = await db.raw<{ rows: Array<{ ok: boolean }> }>(
    "SELECT ST_IsValid(g) AND ST_Area(g) > 0 AS ok FROM (SELECT ST_SetSRID(ST_GeomFromGeoJSON(?), 4326) AS g) s",
    [polygonJson(ring)],
  );
  if (!r.rows[0]?.ok) throw new InvalidPolygonError();
}

/** Splits normalized query text into words (same word characters as the contact detector). */
const WORD_SPLIT = "[^a-z0-9_ء-يٱ-ۓ]+";

/** Full-text query of one word or text in the three configs the index uses (§5.6). */
const tsq = (expr: string) =>
  `(plainto_tsquery('arabic', ${expr}) || plainto_tsquery('english', ${expr}) || plainto_tsquery('simple', ${expr}))`;

/**
 * Text match (§5.6): the query is normalized like the index; every word must
 * match the listing by full-text search (stemmed Arabic/English or exact) or
 * by trigram word similarity (≥ pg_trgm.word_similarity_threshold, 0.6) for
 * typos. Stop words ("في", "in") are skipped. Adds `sq` with the normalized
 * query (`nq`) and an OR query of its words (`rank_q`) for ranking.
 */
function applyText(q: Knex.QueryBuilder, text: string) {
  q.joinRaw(
    `CROSS JOIN (
       SELECT n.nq, w.words,
              websearch_to_tsquery('arabic', w.any_word) || websearch_to_tsquery('english', w.any_word)
                || websearch_to_tsquery('simple', w.any_word) AS rank_q
         FROM (SELECT aqar_normalize_ar(?) AS nq) n
        CROSS JOIN LATERAL (
          -- any_word: "w1 or w2 …" (websearch syntax), so ranking counts every matching word.
          SELECT coalesce(array_agg(x), '{}') AS words, coalesce(string_agg(x, ' or '), '') AS any_word
            FROM regexp_split_to_table(n.nq, ?) AS x
           WHERE x <> '' AND numnode(plainto_tsquery('arabic', x)) > 0 AND numnode(plainto_tsquery('english', x)) > 0
        ) w
     ) AS sq`,
    [text, WORD_SPLIT],
  );
  q.whereRaw(
    `CASE WHEN cardinality(sq.words) = 0
       THEN p.search_tsv @@ ${tsq("sq.nq")} OR sq.nq <% p.search_norm
       ELSE NOT EXISTS (
         SELECT 1 FROM unnest(sq.words) AS w
          WHERE NOT (p.search_tsv @@ ${tsq("w")} OR w <% p.search_norm))
     END`,
  );
}

const RANK_SQL = "(ts_rank(p.search_tsv, sq.rank_q) + word_similarity(sq.nq, p.search_norm))";

/**
 * Type words in the text (SPEC §5.6): "شقق عبدون" searches apartments for "عبدون". Without type filters the
 * words become one; with them, the filters win and the words are dropped. Returns the text left to match.
 */
export function splitTypeWords(f: SearchFilters, text: string | undefined): { filters: SearchFilters; text: string | undefined } {
  if (!text) return { filters: f, text };
  const { types, rest } = extractTypeWords(text);
  if (!types.length) return { filters: f, text };
  return { filters: f.pt?.length || f.g ? f : { ...f, pt: types }, text: rest || undefined };
}

function applySearch(q: Knex.QueryBuilder, countryCode: string, area: SearchArea, f: SearchFilters, text?: string) {
  q.where("p.country_code", countryCode).where("l.status", "published");

  if (area.kind === "bbox") {
    const [minLng, minLat, maxLng, maxLat] = area.bbox;
    // A flat lng/lat rectangle, like the map view and the client's pin count (countInView): a geography
    // envelope has great-circle edges, so on wide views it disagreed with the pins near the edges.
    // ST_Intersects, not a bare `&&`: `&&` compares float4 bounding boxes, so a point a few µ° outside the box
    // was counted by the list but not drawn by the client's exact filter (pointsCache.pinsToDraw). It still uses
    // the planar GIST index (properties_display_point_geom_gist).
    q.whereRaw("ST_Intersects(p.display_point::geometry, ST_MakeEnvelope(?, ?, ?, ?, 4326))", [minLng, minLat, maxLng, maxLat]);
  } else if (area.kind === "polygon") {
    q.whereRaw("ST_Covers(ST_SetSRID(ST_GeomFromGeoJSON(?), 4326)::geography, p.display_point)", [polygonJson(area.ring)]);
  } else if (area.kind === "near") {
    q.whereRaw("ST_DWithin(p.display_point, ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography, ?)", [
      area.center.lng,
      area.center.lat,
      area.radiusM,
    ]);
  }
  if (text) applyText(q, text);

  if (f.type) q.where("l.listing_type", f.type);
  const types = searchTypes(f);
  if (types) q.whereIn("p.property_type", types);
  // Rents are compared per month (SPEC §5.3: the rent budget is "per month"); other prices as they are.
  const priceExpr = f.type === "rent" ? MONTHLY_RENT_SQL : "l.price";
  if (f.minPrice !== undefined) q.whereRaw(`${priceExpr} >= ?`, [f.minPrice]);
  if (f.maxPrice !== undefined) q.whereRaw(`${priceExpr} <= ?`, [f.maxPrice]);
  if (f.minArea !== undefined) q.where("p.area_sqm", ">=", f.minArea);
  if (f.maxArea !== undefined) q.where("p.area_sqm", "<=", f.maxArea);
  if (f.beds?.length) {
    const exact = f.beds.filter((b) => b < BEDS_OR_MORE);
    const orMore = f.beds.includes(BEDS_OR_MORE);
    q.where((w) => {
      if (exact.length) w.orWhereIn("p.bedrooms", exact);
      if (orMore) w.orWhere("p.bedrooms", ">=", BEDS_OR_MORE);
    });
  }
  if (f.baths !== undefined) q.where("p.bathrooms", ">=", f.baths);
  for (const a of f.amen ?? []) {
    if (a === "furnished") q.whereIn("p.furnished", ["yes", "partial"]);
    else q.where(`p.${a}`, true);
  }
  if (f.maxAge !== undefined) q.where("p.age_years", "<=", f.maxAge);
  // Price per m² (SPEC §5.7): only listings with both a price and an area, as the price-per-m² sort.
  if (f.ppm2Min !== undefined) q.whereRaw("p.area_sqm > 0 AND l.price / p.area_sqm >= ?", [f.ppm2Min]);
  if (f.ppm2Max !== undefined) q.whereRaw("p.area_sqm > 0 AND l.price / p.area_sqm <= ?", [f.ppm2Max]);
  if (f.pc === "reduced") {
    q.whereRaw(
      `EXISTS (SELECT 1 FROM ${latestPriceChange()} lc
                WHERE lc.old_price > 0 AND lc.new_price <= lc.old_price * ? AND lc.changed_at >= now() - make_interval(days => ?))`,
      [1 - PRICE_DROP_MIN, priceChangeDays(f)],
    );
  }
  if (f.area !== undefined) {
    q.whereRaw(
      `p.admin_area_id IN (
         WITH RECURSIVE d AS (
           SELECT id FROM admin_areas WHERE id = ?
           UNION ALL SELECT a.id FROM admin_areas a JOIN d ON a.parent_id = d.id
         ) SELECT id FROM d)`,
      [f.area],
    );
  }
  return q;
}

/**
 * The listing's latest asking-price change (SPEC §5.7), from the listings module's read builder. Built on use, not at
 * load: listings imports this file too (similar listings), so its entry may still be loading when this one is.
 */
const latestPriceChange = () => latestPriceChangeSql("l.id");

/** The map's filters and text from a query string (same schema as /map/points), for the building endpoint. */
export function filtersFromQuery(query: Record<string, unknown>): { filters: SearchFilters; text: string | undefined; invalid: string[] } {
  const { state, invalid } = parseMapSearch(query as Parameters<typeof parseMapSearch>[0]);
  return { filters: state.filters, text: state.q, invalid };
}

/**
 * The map's filters and text (no area) on the caller's query of `listingsWithProperty` (`l` + `p`) in one country, published only:
 * a building's units match the same search as its pin (type words in the text become a type filter, §5.6).
 */
export function applyFilters(q: Knex.QueryBuilder, countryCode: string, rawFilters: SearchFilters, rawText?: string): Knex.QueryBuilder {
  const { filters, text } = splitTypeWords(rawFilters, rawText);
  return applySearch(q, countryCode, { kind: "country" }, filters, text);
}

const num = (v: string | number | null): number | null => (v === null ? null : Number(v));

/** Raw rows (numeric columns arrive as strings from pg): a listing, or a building with 2+ matching units. */
interface PointRow {
  kind: "listing" | "building";
  id: number | null;
  group_id: string | null;
  n: number | null;
  price: string | null;
  currency: string;
  listing_type: ListingType | null;
  rent_period: RentPeriod | null;
  property_type: PropertyType | null;
  unit_types: PropertyType[] | null;
  listing_types: ListingType[] | null;
  lng: number;
  lat: number;
}

export interface CardRow {
  id: number;
  slug: string | null;
  title_ar: string | null;
  title_en: string | null;
  price: string | null;
  currency: string;
  listing_type: ListingType;
  rent_period: RentPeriod | null;
  property_type: PropertyType;
  bedrooms: number | null;
  bathrooms: number | null;
  area_sqm: string | null;
  area_name_ar: string | null;
  area_name_en: string | null;
  thumbnail_url: string | null;
  published_at?: Date | string | null;
  /** The latest price change when it was a drop of PRICE_DROP_MIN or more (json from pg: the old price and when). */
  price_drop?: { old: string | number; at: string } | null;
}

/**
 * Pins for the map: GeoJSON of display points, at most POINTS_CAP (`truncated` when there are more).
 * A text search also returns the bounds of all its matches, so the map can fit to them (§5.6).
 */
export async function searchPoints(
  db: Knex,
  countryCode: string,
  area: SearchArea,
  rawFilters: SearchFilters,
  rawText?: string,
): Promise<PointsResult> {
  const { filters, text } = splitTypeWords(rawFilters, rawText);
  // A text search fits the map to its results, also when the query was only a type word ("شقق").
  const bboxQuery = rawText
    ? applySearch(listingsWithProperty(db), countryCode, area, filters, text).first(
        db.raw(
          "min(ST_X(p.display_point::geometry)) AS min_lng, min(ST_Y(p.display_point::geometry)) AS min_lat, max(ST_X(p.display_point::geometry)) AS max_lng, max(ST_Y(p.display_point::geometry)) AS max_lat",
        ),
      )
    : null;
  // The matching listings; units of a building with 2+ matches become one building feature at the building's
  // public point (the same point its units have). Order: newest first (a building by its newest match).
  const matches = applySearch(listingsWithProperty(db), countryCode, area, filters, text)
    .select(
      "l.id",
      "l.price",
      "l.currency",
      "l.listing_type",
      "l.rent_period",
      "p.property_type",
      "p.location_group_id",
      "l.published_at",
      db.raw("ST_X(p.display_point::geometry) AS lng"),
      db.raw("ST_Y(p.display_point::geometry) AS lat"),
    )
    .toSQL();
  const pointsQuery = db.raw<{ rows: PointRow[] }>(
    `WITH m AS (${matches.sql}),
     b AS (
       SELECT location_group_id AS gid, count(*)::int AS n, coalesce(min(price) FILTER (WHERE listing_type = 'sale'),
                       CASE WHEN bool_and(listing_type = 'rent' AND rent_period IS NOT NULL) AND count(DISTINCT rent_period) = 1
                            THEN min(price) END) AS min_price, min(currency) AS currency,
              array_agg(DISTINCT property_type ORDER BY property_type) AS unit_types,
              array_agg(DISTINCT listing_type ORDER BY listing_type) AS listing_types,
              CASE WHEN bool_and(listing_type = 'rent' AND rent_period IS NOT NULL) AND count(DISTINCT rent_period) = 1
                   THEN min(rent_period) END AS rent_period,
              max(published_at) AS published_at, max(id) AS max_id,
              -- Units always carry their building's public point (buildingService), so any unit's point is the building's.
              min(lng) AS lng, min(lat) AS lat
         FROM m WHERE location_group_id IS NOT NULL
        GROUP BY location_group_id HAVING count(*) >= 2
     )
     SELECT * FROM (
       SELECT 'listing' AS kind, m.id, m.location_group_id AS group_id, NULL::int AS n, m.price, m.currency,
              m.listing_type, m.rent_period, m.property_type, NULL::text[] AS unit_types, NULL::text[] AS listing_types,
              m.published_at, m.id AS order_id, m.lng, m.lat
         FROM m WHERE m.location_group_id IS NULL OR m.location_group_id NOT IN (SELECT gid FROM b)
       UNION ALL
       SELECT 'building', NULL, b.gid, b.n, b.min_price, b.currency, NULL, b.rent_period, NULL, b.unit_types, b.listing_types,
              b.published_at, b.max_id, b.lng, b.lat
         FROM b
     ) f
     ORDER BY published_at DESC NULLS LAST, order_id DESC
     LIMIT ?`,
    [...matches.bindings, POINTS_CAP + 1],
  );
  const [result, ext] = (await Promise.all([pointsQuery, bboxQuery])) as [
    { rows: PointRow[] },
    { min_lng: number | null; min_lat: number | null; max_lng: number | null; max_lat: number | null } | null | undefined,
  ];
  const rows = result.rows;

  const truncated = rows.length > POINTS_CAP;
  const round5 = (v: number | null) => Number(Number(v).toFixed(5));
  const geometry = (r: PointRow) => ({ type: "Point" as const, coordinates: [Number(Number(r.lng).toFixed(6)), Number(Number(r.lat).toFixed(6))] as [number, number] });
  return {
    type: "FeatureCollection",
    truncated,
    ...(text
      ? { bbox: ext && ext.min_lng !== null ? ([round5(ext.min_lng), round5(ext.min_lat), round5(ext.max_lng), round5(ext.max_lat)] as BBox) : null }
      : {}),
    features: rows.slice(0, POINTS_CAP).map((r): PointFeature =>
      r.kind === "building"
        ? {
            type: "Feature",
            geometry: geometry(r),
            properties: {
              group_id: r.group_id!,
              count: Number(r.n),
              unit_types: r.unit_types ?? [],
              listing_types: r.listing_types ?? [],
              min_price: num(r.price),
              currency: r.currency.trim(),
              rent_period: r.rent_period ?? null,
            },
          }
        : {
            type: "Feature",
            id: r.id!,
            geometry: geometry(r),
            properties: {
              id: r.id!,
              price: num(r.price),
              currency: r.currency.trim(),
              listing_type: r.listing_type!,
              rent_period: r.rent_period ?? null,
              property_type: r.property_type!,
              ...(r.group_id ? { group_id: r.group_id } : {}),
            },
          },
    ),
  };
}

/** Result cards for the list (title and area name in `locale`, falling back to the other language). */
export async function searchListings(
  db: Knex,
  countryCode: string,
  area: SearchArea,
  filters: SearchFilters,
  sort: Sort,
  page: number,
  locale: Locale,
  rawText?: string,
): Promise<ListingsResult> {
  const { filters: typed, text } = splitTypeWords(filters, rawText);
  const base = applySearch(listingsWithProperty(db), countryCode, area, typed, text);
  // The count header counts units (a building card stands for several).
  const countRow = await base.clone().count({ n: "*" }).first();
  const total = Number(countRow?.n ?? 0);

  // One entry per listing, and one per building with 2+ matching units, placed at its best unit under the sort.
  const ranked = text && sort === "relevance";
  const matches = base
    .clone()
    .select(
      "l.id",
      "p.location_group_id",
      "l.published_at",
      "l.price",
      "l.view_count",
      "p.bedrooms",
      "p.property_type",
      "l.listing_type",
      "l.rent_period",
      db.raw("CASE WHEN p.area_sqm > 0 THEN l.price / p.area_sqm END AS price_per_sqm"),
      ...(ranked ? [db.raw(`${RANK_SQL} AS rank`)] : []),
    )
    .toSQL();
  const order = `${ranked ? "rank DESC, " : ""}${MATCH_ORDER[sort]}, id DESC`;
  const page_ = await db.raw<{ rows: Array<{ id: number; gid: string | null; n: number | null; cards: number }> }>(
    `WITH m AS (${matches.sql}),
     b AS (SELECT location_group_id AS gid, count(*)::int AS n FROM m WHERE location_group_id IS NOT NULL GROUP BY 1 HAVING count(*) >= 2),
     r AS (
       SELECT m.*, b.gid, b.n,
              row_number() OVER (PARTITION BY coalesce(b.gid::text, 'l' || m.id) ORDER BY ${order}) AS rn
         FROM m LEFT JOIN b ON b.gid = m.location_group_id
     )
     SELECT id, gid, n, count(*) OVER ()::int AS cards FROM r WHERE rn = 1 ORDER BY ${order} LIMIT ? OFFSET ?`,
    [...matches.bindings, PAGE_SIZE, (page - 1) * PAGE_SIZE],
  );
  const entries = page_.rows;
  // Past the last page there are no rows to carry the card count: count the cards on their own.
  const cards = entries[0]?.cards ?? (total === 0 ? 0 : await countCards(db, matches));
  if (!entries.length) return { total, cards, page, pageSize: PAGE_SIZE, items: [] };

  const buildings = await buildingCards(db, matches, entries.filter((e) => e.gid).map((e) => e.gid!));
  // The card rows: the page's entries and, for building cards, the cheapest matching unit (its photo).
  const cheapest = [...buildings.values()].map((b) => b.cheapestId);
  const rows: CardRow[] = await selectCards(
    db,
    base
      .clone()
      .clearSelect()
      .clearOrder()
      .whereIn("l.id", [...entries.map((e) => e.id), ...cheapest]),
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const items = entries.map((e) => {
    const card = toCard(byId.get(e.id)!, locale);
    const b = e.gid ? buildings.get(e.gid) : undefined;
    if (!b) return card;
    const { cheapestId, ...rest } = b;
    return { ...card, building: { ...rest, groupId: e.gid!, count: Number(e.n), thumbnailUrl: byId.get(cheapestId)?.thumbnail_url ?? null } };
  });
  return { total, cards, page, pageSize: PAGE_SIZE, items };
}

/** Cards for these matches: one per listing, one per building with 2+ matching units. */
async function countCards(db: Knex, matches: Knex.Sql): Promise<number> {
  const r = await db.raw<{ rows: Array<{ n: number }> }>(
    `WITH m AS (${matches.sql}) SELECT count(DISTINCT coalesce(location_group_id::text, 'l' || id))::int AS n FROM m`,
    matches.bindings,
  );
  return Number(r.rows[0]?.n ?? 0);
}

/** The list's sort (SPEC §5.4), on the matching rows (the `m` CTE in searchListings); ties: newest id first. */
const MATCH_ORDER: Record<Sort, string> = {
  newest: "published_at DESC",
  price_asc: "price ASC NULLS LAST",
  price_desc: "price DESC NULLS LAST",
  beds_desc: "bedrooms DESC NULLS LAST",
  views: "view_count DESC",
  ppsqm_asc: "price_per_sqm ASC NULLS LAST",
  relevance: "published_at DESC",
};

/** For building cards: the matching unit types, the lowest price, the rent period and the cheapest matching unit. */
async function buildingCards(
  db: Knex,
  matches: Knex.Sql,
  groupIds: string[],
): Promise<Map<string, Omit<BuildingCard, "groupId" | "count" | "thumbnailUrl"> & { cheapestId: number }>> {
  if (!groupIds.length) return new Map();
  const r = await db.raw<{
    rows: Array<{ gid: string; unit_types: PropertyType[]; min_price: string | null; rent_period: RentPeriod | null; cheapest_id: number }>;
  }>(
    `WITH m AS (${matches.sql})
     SELECT location_group_id AS gid,
            array_agg(DISTINCT property_type ORDER BY property_type) AS unit_types,
            coalesce(min(price) FILTER (WHERE listing_type = 'sale'),
                       CASE WHEN bool_and(listing_type = 'rent' AND rent_period IS NOT NULL) AND count(DISTINCT rent_period) = 1
                            THEN min(price) END) AS min_price,
            CASE WHEN bool_and(listing_type = 'rent' AND rent_period IS NOT NULL) AND count(DISTINCT rent_period) = 1
                 THEN min(rent_period) END AS rent_period,
            (array_agg(id ORDER BY listing_type <> 'sale', price ASC NULLS LAST, id))[1] AS cheapest_id
       FROM m
      WHERE location_group_id = ANY(?::uuid[])
      GROUP BY location_group_id`,
    [...matches.bindings, groupIds],
  );
  return new Map(
    r.rows.map((row) => [row.gid, { unitTypes: row.unit_types, minPrice: num(row.min_price), rentPeriod: row.rent_period ?? null, cheapestId: row.cheapest_id }]),
  );
}

/**
 * Adds the result-card columns to a query on `listingsWithProperty` (`l` + `p`) (also used for
 * similar listings). Explicit columns only: never phone, point, address or identifiers.
 */
export function selectCards(db: Knex, q: Knex.QueryBuilder): Knex.QueryBuilder {
  return q
    .leftJoin("admin_areas as a", "a.id", "p.admin_area_id")
    .select(
      "l.id",
      "l.slug",
      "l.title_ar",
      "l.title_en",
      "l.price",
      "l.currency",
      "l.listing_type",
      "l.rent_period",
      "p.property_type",
      "p.bedrooms",
      "p.bathrooms",
      "p.area_sqm",
      "a.name_ar as area_name_ar",
      "a.name_en as area_name_en",
      db.raw("CASE WHEN p.area_sqm > 0 THEN l.price / p.area_sqm END AS price_per_sqm"),
      "l.published_at",
      db.raw(`(SELECT CASE WHEN lc.old_price > 0 AND lc.new_price = l.price AND lc.new_price <= lc.old_price * ?
                           THEN json_build_object('old', lc.old_price, 'at', lc.changed_at) END
                 FROM ${latestPriceChange()} lc) AS price_drop`, [1 - PRICE_DROP_MIN]),
      db.raw(
        "(SELECT i.thumbnail_url FROM property_images i WHERE i.listing_id = l.id AND i.kind = 'photo' ORDER BY i.order_index LIMIT 1) AS thumbnail_url",
      ),
    );
}

/** Title and area name in `locale`, falling back to the other language. */
export function toCard(r: CardRow, locale: Locale): ListingCard {
  const pick = (ar: string | null, en: string | null) => (locale === "ar" ? (ar ?? en) : (en ?? ar));
  return {
    id: r.id,
    slug: r.slug ?? null,
    // Contact details written into the title are masked in public output (§8.1).
    title: maskContacts(pick(r.title_ar, r.title_en) ?? ""),
    price: num(r.price),
    currency: r.currency.trim(),
    listingType: r.listing_type,
    rentPeriod: r.rent_period ?? null,
    propertyType: r.property_type,
    areaName: pick(r.area_name_ar, r.area_name_en),
    bedrooms: r.bedrooms ?? null,
    bathrooms: r.bathrooms ?? null,
    areaSqm: num(r.area_sqm),
    thumbnailUrl: r.thumbnail_url ?? null,
    publishedAt: toIso(r.published_at),
    priceDrop: priceDropOf(r),
  };
}

const toIso = (v: Date | string | null | undefined): string | null => (v === null || v === undefined ? null : new Date(v).toISOString());

/** The card's drop, from the row's latest price change (only a drop of PRICE_DROP_MIN or more reaches here). */
export function priceDropOf(r: Pick<CardRow, "price" | "price_drop">): PriceDrop | null {
  const price = num(r.price);
  const old = r.price_drop ? Number(r.price_drop.old) : null;
  if (price === null || old === null || !(old > 0) || price >= old) return null;
  const share = (old - price) / old;
  // The SQL already kept only drops of PRICE_DROP_MIN or more; the tiny epsilon absorbs float error at exactly 2 %.
  if (share < PRICE_DROP_MIN - 1e-9) return null;
  return { pct: Math.max(Math.round(PRICE_DROP_MIN * 100), Math.round(share * 100)), at: new Date(r.price_drop!.at).toISOString() };
}
