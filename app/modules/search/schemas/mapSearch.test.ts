import { describe, expect, it } from "vitest";
import { decodePolyline, encodePolyline } from "../../../kernel/shared/polyline";
import {
  bboxSchema,
  cleanQuery,
  countFilters,
  decodePolygon,
  encodePolygon,
  parseMapSearch,
  polygonSchema,
  searchScope,
  searchTypes,
  toSearchParams,
  clearAllFilters,
  narrowingFilters,
  paramsForCountrySwitch,
  DEFAULT_PRICE_CHANGE_DAYS,
  PRICE_DROP_MIN,
  priceChangeDays,
} from "./mapSearch";

const ring: Array<[number, number]> = [
  [35.85, 31.95],
  [35.9, 31.95],
  [35.9, 32.0],
  [35.85, 32.0],
  [35.85, 31.95],
];

describe("polyline", () => {
  it("round-trips at 5 decimals, including negatives", () => {
    const pts: Array<[number, number]> = [
      [35.91061, 31.95392],
      [-0.12345, -45.6789],
      [179.99999, 85],
    ];
    expect(decodePolyline(encodePolyline(pts))).toEqual(pts);
  });

  it("returns null for malformed input", () => {
    expect(decodePolyline("not valid ✓")).toBeNull();
    expect(decodePolyline("_p~iF~ps|U_")).toBeNull(); // truncated
  });
});

describe("map search URL state", () => {
  it("parses the SPEC example and writes it back in a stable order", () => {
    const qs = "lat=31.95&lng=35.91&z=12&type=sale&g=residential&pt=villa,apartment&minPrice=50000&maxPrice=150000&beds=3,2";
    const { state, invalid } = parseMapSearch(new URLSearchParams(qs));
    expect(invalid).toEqual([]);
    expect(state).toMatchObject({
      view: { lat: 31.95, lng: 35.91, z: 12 },
      filters: { type: "sale", g: "residential", pt: ["apartment", "villa"], minPrice: 50000, maxPrice: 150000, beds: [2, 3] },
      sort: "newest",
      page: 1,
    });
    expect(toSearchParams(state).toString()).toBe(
      "lat=31.95&lng=35.91&z=12&type=sale&g=residential&pt=apartment%2Cvilla&minPrice=50000&maxPrice=150000&beds=2%2C3",
    );
  });

  it("drops invalid values and reports them", () => {
    const { state, invalid } = parseMapSearch({ type: "castle", beds: "two", z: "99", lat: "31", lng: "35", sort: "random", page: "0", amen: "pool,sauna" });
    expect(state.filters).toEqual({});
    expect(state.view).toBeUndefined();
    expect(invalid.sort()).toEqual(["amen", "beds", "page", "sort", "type", "view"]);
  });

  it("swaps reversed ranges and dedupes lists", () => {
    const { state } = parseMapSearch({ minPrice: "900", maxPrice: "100", amen: "pool,garden,pool", beds: "5,1,5" });
    expect(state.filters).toMatchObject({ minPrice: 100, maxPrice: 900, amen: ["garden", "pool"], beds: [1, 5] });
  });

  it("round-trips a drawn polygon and closes open rings", () => {
    const encoded = encodePolygon(ring);
    const { state } = parseMapSearch({ poly: encoded });
    expect(state.poly).toEqual(ring);
    expect(decodePolygon(encodePolyline(ring.slice(0, 4)))).toEqual(ring);
    expect(decodePolygon(encodePolyline(ring.slice(0, 2)))).toBeNull();
  });

  it("refuses polygons with too many corners", () => {
    const many = Array.from({ length: 150 }, (_, i): [number, number] => [35 + Math.cos(i) / 10, 32 + Math.sin(i) / 10]);
    expect(decodePolygon(encodePolyline(many))).toBeNull();
  });

  it("omits defaults and counts active filters", () => {
    expect(toSearchParams({ filters: {}, sort: "newest", page: 1 }).toString()).toBe("");
    expect(countFilters({ type: "rent", beds: [], amen: ["pool"] })).toBe(2);
  });
});

describe("API input", () => {
  it("validates bbox strings", () => {
    expect(bboxSchema.parse("35.1,31.2,36.3,32.4")).toEqual([35.1, 31.2, 36.3, 32.4]);
    for (const bad of ["35,31,34,32", "a,b,c,d", "35,31,36", "200,31,201,32"]) expect(bboxSchema.safeParse(bad).success).toBe(false);
  });

  it("validates polygon bodies (closed single ring)", () => {
    expect(polygonSchema.safeParse({ type: "Polygon", coordinates: [ring] }).success).toBe(true);
    expect(polygonSchema.safeParse({ type: "Polygon", coordinates: [ring.slice(0, 4)] }).success).toBe(false);
    expect(polygonSchema.safeParse({ type: "Polygon", coordinates: [ring, ring] }).success).toBe(false);
  });
});

describe("text search state (milestone 4b)", () => {
  it("reads q, defaults to relevance and writes it back", () => {
    const { state, invalid } = parseMapSearch(new URLSearchParams("q=%20%20شقة%20%20عبدون%20&type=sale"));
    expect(invalid).toEqual([]);
    expect(state).toMatchObject({ q: "شقة عبدون", sort: "relevance", inView: false, radius: 2 });
    expect(toSearchParams(state).get("q")).toBe("شقة عبدون");
    expect(toSearchParams(state).has("sort")).toBe(false);
    expect(toSearchParams({ ...state, sort: "price_asc" }).get("sort")).toBe("price_asc");
  });

  it("ignores empty queries and refuses long ones", () => {
    expect(parseMapSearch({ q: "   " })).toMatchObject({ state: { q: undefined, sort: "newest" }, invalid: [] });
    expect(parseMapSearch({ q: "x".repeat(101) }).invalid).toEqual(["q"]);
    expect(parseMapSearch({ q: `${"x".repeat(100)}   ` }).state.q).toHaveLength(100);
    expect(cleanQuery("a\u0000b\n  c")).toBe("a b c");
  });

  it("drops relevance without a query", () => {
    const { state, invalid } = parseMapSearch({ sort: "relevance" });
    expect(invalid).toEqual([]);
    expect(state.sort).toBe("newest");
    expect(toSearchParams({ ...state, sort: "relevance" }).has("sort")).toBe(false);
  });

  it("rounds near to 3 decimals and validates the radius", () => {
    const { state, invalid } = parseMapSearch({ near: "35.871234,31.95678", radius: "5" });
    expect(invalid).toEqual([]);
    expect(state.near).toEqual({ lng: 35.871, lat: 31.957 });
    expect(state.radius).toBe(5);
    expect(toSearchParams(state).toString()).toBe("near=35.871%2C31.957&radius=5");
    expect(toSearchParams({ ...state, near: { lng: 35.87199, lat: 31.9 }, radius: 2 }).toString()).toBe("near=35.872%2C31.9");
    expect(parseMapSearch({ near: "200,31", radius: "3" }).invalid.sort()).toEqual(["near", "radius"]);
    expect(parseMapSearch({ near: "35.9" }).invalid).toEqual(["near"]);
    expect(parseMapSearch({ near: ",31.9" }).invalid).toEqual(["near"]);
  });

  it("keeps a drawn area and near me apart (the polygon wins)", () => {
    const { state, invalid } = parseMapSearch({ poly: encodePolygon(ring), near: "35.9,31.9" });
    expect(state.near).toBeUndefined();
    expect(invalid).toEqual(["near"]);
    expect(toSearchParams({ ...state, near: { lng: 35.9, lat: 31.9 } }).has("near")).toBe(false);
  });

  it("decides the search scope", () => {
    const base = parseMapSearch({}).state;
    expect(searchScope(base)).toBe("view");
    expect(searchScope({ ...base, q: "x" })).toBe("country");
    expect(searchScope({ ...base, q: "x", inView: true })).toBe("view");
    expect(searchScope({ ...base, q: "x", near: { lng: 1, lat: 1 } })).toBe("near");
    expect(searchScope({ ...base, q: "x", poly: ring })).toBe("polygon");
    expect(parseMapSearch({ q: "x", in: "view" }).state.inView).toBe(true);
    expect(parseMapSearch({ in: "map" }).invalid).toEqual(["in"]);
    expect(toSearchParams({ ...base, inView: true }).has("in")).toBe(false);
    expect(toSearchParams({ ...base, q: "x", inView: true }).get("in")).toBe("view");
  });
});

describe("selected-area filter (area=) round trip", () => {
  it("parses area= into filters.area and writes it back", () => {
    const { state, invalid } = parseMapSearch(new URLSearchParams("lat=32.06&lng=36.09&z=9&area=42&type=sale"));
    expect(invalid).toEqual([]);
    expect(state.filters).toEqual({ area: 42, type: "sale" });
    const out = toSearchParams(state);
    expect(out.get("area")).toBe("42");
    expect(parseMapSearch(out).state).toEqual(state);
  });

  it("clearing the area removes the parameter; bad values are dropped", () => {
    const { state } = parseMapSearch(new URLSearchParams("area=42&cat=villa"));
    expect(toSearchParams({ ...state, filters: { ...state.filters, area: undefined } }).has("area")).toBe(false);
    for (const bad of ["abc", "0", "-3", "1.5", "99999999999"]) {
      const r = parseMapSearch(new URLSearchParams(`area=${bad}`));
      expect(r.state.filters.area, bad).toBeUndefined();
      expect(r.invalid).toEqual(["area"]);
    }
  });

  it("counts as an active filter and combines with a text search in view", () => {
    const { state } = parseMapSearch(new URLSearchParams("area=7&q=villa&in=view"));
    expect(countFilters(state.filters)).toBe(1);
    expect(searchScope(state)).toBe("view");
    expect(toSearchParams(state).toString()).toBe("area=7&q=villa&in=view");
  });
});

describe("property group and types (SPEC §4.1)", () => {
  it("keeps only the types of the chosen group", () => {
    expect(parseMapSearch(new URLSearchParams("g=commercial&pt=shop,villa,office")).state.filters).toEqual({ g: "commercial", pt: ["office", "shop"] });
    expect(parseMapSearch(new URLSearchParams("g=land&pt=villa")).state.filters).toEqual({ g: "land" });
    expect(parseMapSearch(new URLSearchParams("pt=castle")).invalid).toEqual(["pt"]);
  });

  it("reads the old cat= links and writes them back as g/pt", () => {
    for (const [cat, filters, qs] of [
      ["apartment", { pt: ["apartment"] }, "pt=apartment"],
      ["house", { pt: ["house"] }, "pt=house"],
      ["villa", { pt: ["villa"] }, "pt=villa"],
      ["land", { pt: ["land"] }, "pt=land"],
      ["commercial", { g: "commercial" }, "g=commercial"],
    ] as const) {
      const { state, invalid } = parseMapSearch(new URLSearchParams(`cat=${cat}`));
      expect(invalid, cat).toEqual([]);
      expect(state.filters, cat).toEqual(filters);
      expect(toSearchParams(state).toString(), cat).toBe(qs);
    }
    expect(parseMapSearch(new URLSearchParams("cat=castle")).invalid).toEqual(["cat"]);
    // New filters win over an old cat.
    expect(parseMapSearch(new URLSearchParams("cat=land&pt=villa")).state.filters).toEqual({ pt: ["villa"] });
  });

  it("searchTypes: the chosen types, else the group's, else all", () => {
    expect(searchTypes({ pt: ["office"] })).toEqual(["office"]);
    expect(searchTypes({ g: "leisure" })).toEqual(["chalet", "farm"]);
    expect(searchTypes({})).toBeUndefined();
  });
});

describe("near me, the area filter and the empty state (SPEC §5.6)", () => {
  const kuwait = "near=48.039,29.34";

  it("an old link with both an area and near keeps the area and drops near", () => {
    const { state, invalid } = parseMapSearch(new URLSearchParams(`area=14&${kuwait}`));
    expect(state.filters.area).toBe(14);
    expect(state.near).toBeUndefined();
    expect(invalid).toContain("near");
    expect(toSearchParams(state).toString()).toBe("area=14");
  });

  it("never writes near together with an area", () => {
    const state = parseMapSearch(new URLSearchParams(kuwait)).state;
    expect(toSearchParams({ ...state, filters: { area: 14 } }).get("near")).toBeNull();
    expect(toSearchParams(state).get("near")).toBe("48.039,29.34");
  });

  it("a country switch keeps near, the listing type and country-neutral filters, and drops area, prices, polygon and view", () => {
    const { state } = parseMapSearch(new URLSearchParams("lat=31.9&lng=35.9&z=12&type=rent&pt=apartment&beds=2&minPrice=100&maxPrice=900&page=3&near=48.039,29.34&radius=5"));
    const out = paramsForCountrySwitch(state);
    expect(Object.fromEntries(out)).toEqual({ type: "rent", pt: "apartment", beds: "2", near: "48.039,29.34", radius: "5" });
    const withArea = parseMapSearch(new URLSearchParams("type=sale&area=14")).state;
    expect(paramsForCountrySwitch({ ...withArea, near: { lng: 48.039, lat: 29.34 } }).get("area")).toBeNull();
  });

  it("lists the narrowing filters with a patch that removes each", () => {
    const { state } = parseMapSearch(new URLSearchParams("type=sale&g=residential&minPrice=1000&beds=2&q=pool&near=35.9,31.95&maxAge=10"));
    const list = narrowingFilters(state);
    expect(list.map((n) => n.key)).toEqual(["near", "q", "type", "propertyType", "price", "rooms", "age"]);
    const price = list.find((n) => n.key === "price")!;
    expect(price.remove.filters).toEqual({ type: "sale", g: "residential", beds: [2], maxAge: 10 });
    expect(toSearchParams({ ...state, ...list.find((n) => n.key === "near")!.remove }).get("near")).toBeNull();
    const q = list.find((n) => n.key === "q")!;
    expect({ ...state, ...q.remove }.sort).toBe("newest");
  });

  it("only the view limits a plain map search; clear all removes everything but the view", () => {
    const { state } = parseMapSearch(new URLSearchParams("lat=31.9&lng=35.9&z=12"));
    expect(narrowingFilters(state)).toEqual([]);
    const busy = parseMapSearch(new URLSearchParams("lat=31.9&lng=35.9&z=12&area=14&type=rent&q=x")).state;
    expect(narrowingFilters(busy).map((n) => n.key)).toEqual(["area", "q", "type"]);
    expect(toSearchParams({ ...busy, ...clearAllFilters(busy) }).toString()).toBe("lat=31.9&lng=35.9&z=12");
  });
});

describe("an area the search box jumped to (aj=1, SPEC §5.6)", () => {
  it("round-trips with the area: aj=1 marks it as a jump, not a filter choice", () => {
    const { state, invalid } = parseMapSearch(new URLSearchParams("area=42&aj=1"));
    expect(invalid).toEqual([]);
    expect(state.jump).toBe(true);
    expect(toSearchParams(state).toString()).toBe("area=42&aj=1");
    // Without aj the area is a plain filter (a dropdown choice).
    expect(parseMapSearch(new URLSearchParams("area=42")).state.jump).toBeUndefined();
  });

  it("is meaningless without an area or with a drawn polygon, so it is not kept", () => {
    expect(parseMapSearch(new URLSearchParams("aj=1")).state.jump).toBeUndefined();
    expect(parseMapSearch(new URLSearchParams(`area=42&aj=1&poly=${encodePolygon(ring)}`)).state.jump).toBeUndefined();
    const { state } = parseMapSearch(new URLSearchParams("area=42&aj=1"));
    expect(toSearchParams({ ...state, filters: {} }).has("aj")).toBe(false);
    expect(toSearchParams({ ...state, jump: false }).has("aj")).toBe(false);
  });

  it("does not change what is searched: the same search key as the plain area filter", () => {
    const jump = parseMapSearch(new URLSearchParams("area=42&aj=1&q=villa&in=view")).state;
    const filter = parseMapSearch(new URLSearchParams("area=42&q=villa&in=view")).state;
    expect(toSearchParams({ filters: jump.filters, q: jump.q }).toString()).toBe(toSearchParams({ filters: filter.filters, q: filter.q }).toString());
    expect(searchScope(jump)).toBe(searchScope(filter));
  });
});

describe("price per m² and price change (SPEC §5.3, §5.7)", () => {
  it("parses ppm2Min/ppm2Max, swaps a reversed range and writes them back", () => {
    const { state, invalid } = parseMapSearch(new URLSearchParams("ppm2Min=1500&ppm2Max=300"));
    expect(invalid).toEqual([]);
    expect(state.filters).toEqual({ ppm2Min: 300, ppm2Max: 1500 });
    expect(toSearchParams(state).toString()).toBe("ppm2Min=300&ppm2Max=1500");
    expect(parseMapSearch(new URLSearchParams("ppm2Min=-5")).invalid).toEqual(["ppm2Min"]);
  });

  it("pc=reduced with a period of 7, 30 or 90 days; 30 is the default and never written; no period without pc", () => {
    expect(parseMapSearch(new URLSearchParams("pc=reduced&pcDays=7")).state.filters).toEqual({ pc: "reduced", pcDays: 7 });
    expect(parseMapSearch(new URLSearchParams("pc=reduced&pcDays=30")).state.filters).toEqual({ pc: "reduced" });
    expect(parseMapSearch(new URLSearchParams("pcDays=90")).state.filters).toEqual({});
    expect(parseMapSearch(new URLSearchParams("pc=reduced&pcDays=14")).invalid).toEqual(["pcDays"]);
    expect(parseMapSearch(new URLSearchParams("pc=raised")).invalid).toEqual(["pc"]);
    expect(priceChangeDays({ pc: "reduced" })).toBe(DEFAULT_PRICE_CHANGE_DAYS);
    expect(toSearchParams({ filters: { pc: "reduced", pcDays: 90 } }).toString()).toBe("pc=reduced&pcDays=90");
    expect(PRICE_DROP_MIN).toBe(0.02);
  });

  it("each counts as one filter, names itself in the empty state and is removable", () => {
    expect(countFilters({ pc: "reduced", pcDays: 7 })).toBe(1);
    expect(countFilters({ ppm2Min: 1, ppm2Max: 2 })).toBe(2);
    const state = parseMapSearch(new URLSearchParams("ppm2Max=900&pc=reduced&pcDays=90")).state;
    const narrowing = narrowingFilters(state);
    expect(narrowing.map((n) => n.key)).toEqual(["ppm2", "priceChange"]);
    expect(narrowing[0]!.remove.filters).toEqual({ pc: "reduced", pcDays: 90 });
    expect(narrowing[1]!.remove.filters).toEqual({ ppm2Max: 900 });
  });

  it("a country switch drops price per m² (another currency) and keeps the price-change filter", () => {
    const state = parseMapSearch(new URLSearchParams("ppm2Min=500&pc=reduced&type=sale")).state;
    expect(paramsForCountrySwitch(state).toString()).toBe("type=sale&pc=reduced");
  });
});
