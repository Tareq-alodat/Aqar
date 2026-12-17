/**
 * Development-only: builds the boundary files of Kuwait, Egypt and Germany (SPEC §2.2) from **Natural Earth**
 * (public domain, https://www.naturalearthdata.com) plus the curated points committed next to them. The output is
 * committed, so the import never needs the network. These are **placeholders** until OSM boundaries are fetched
 * for the country (like Jordan's): every row is `source = generated`, so the boundary screen flags it.
 *
 *   curl -sLO https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson
 *   curl -sLO https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_populated_places.geojson
 *   npx tsx scripts/build-market-boundaries.ts <dir with the two files> [KW,EG,DE]
 *
 * Level 1 = Natural Earth admin-1 (governorates / federal states), simplified. Level 2 = a circle around each town
 * (radius from its population, or curated), split between neighbouring towns (Voronoi) and clipped to its level-1
 * area. PostGIS does the geometry, so a local database (DATABASE_URL) is required.
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { getDb } from "../server/kernel";
import { slugify } from "../server/modules/geo/boundaries/transliterate";

interface Market {
  /** Natural Earth `iso_a2`. */
  code: "KW" | "EG" | "DE";
  /** Simplification of the admin-1 outlines, in degrees (≈ 111 km per degree). */
  simplifyDeg: number;
  /** Natural Earth towns used for level 2 (none for Kuwait: its areas are all curated). */
  places: (p: NePlace) => boolean;
  /** Curated level-2 points (`manual-*-points.geojson` in the country's folder). */
  curated?: string;
  admin1Name: (ar: string, en: string) => { ar: string; en: string };
}

interface NePlace {
  NAME_AR: string | null;
  NAME_EN: string;
  POP_MAX: number;
}

const stripAr = (ar: string) => ar.replace(/^محافظة\s+/, "").replace(/\s+في الكويت$/, "").replace(/^ولاية\s+/, "").trim();
const EN_FIXES: Record<string, string> = {
  "Free Hanseatic Bremen": "Bremen",
  Capital: "Capital (Al Asimah)",
  Brunswick: "Braunschweig",
  Hanover: "Hannover",
  "el-Kharga Town": "Kharga",
  "Shibin Al Kawm": "Shibin El Kom",
};
const fixEn = (en: string) => EN_FIXES[en] ?? en;

const MARKETS: Market[] = [
  { code: "KW", simplifyDeg: 0.0005, places: () => false, curated: "manual-area-points.geojson", admin1Name: (ar, en) => ({ ar: stripAr(ar), en: fixEn(en) }) },
  {
    code: "EG",
    simplifyDeg: 0.002,
    // Towns of 25,000+ (Natural Earth also has a duplicate "sharkia" point for the governorate) and El Alamein (North Coast).
    places: (p) => (p.POP_MAX >= 25_000 || p.NAME_EN === "El Alamein") && p.NAME_EN !== "sharkia",
    curated: "manual-city-points.geojson",
    admin1Name: (ar, en) => ({ ar: stripAr(ar), en: fixEn(en) }),
  },
  { code: "DE", simplifyDeg: 0.003, places: () => true, admin1Name: (ar, en) => ({ ar: stripAr(ar), en: fixEn(en) }) },
];

/** Town radius: 2 km + 12 m per √inhabitant, between 3 and 20 km (Cairo, Berlin → 20 km; 100,000 → ≈ 5.8 km). */
const radiusFor = (pop: number) => Math.min(20_000, Math.max(3_000, 2_000 + 12 * Math.sqrt(pop)));

const ne = <P extends z.ZodRawShape>(props: P) =>
  z.object({ features: z.array(z.object({ properties: z.object(props).passthrough(), geometry: z.object({ type: z.string() }).passthrough() })) });
const admin1File = ne({ iso_a2: z.string().nullable(), name_ar: z.string().nullable(), name_en: z.string().nullable(), iso_3166_2: z.string().nullable() });
const placesFile = ne({ ISO_A2: z.string().nullable(), NAME_AR: z.string().nullable(), NAME_EN: z.string(), POP_MAX: z.number() });
const curatedFile = z.object({
  features: z.array(
    z.object({
      properties: z.object({ ref: z.string(), name_ar: z.string(), name_en: z.string(), radius_m: z.number().positive() }),
      geometry: z.object({ type: z.literal("Point"), coordinates: z.tuple([z.number(), z.number()]) }),
    }),
  ),
});

interface Town {
  ref: string;
  name_ar: string;
  name_en: string;
  lng: number;
  lat: number;
  radius_m: number;
}

/** One feature per line: small diffs, readable files. */
const writeCollection = async (file: string, features: unknown[]) =>
  writeFile(file, `{"type":"FeatureCollection","features":[\n${features.map((f) => JSON.stringify(f)).join(",\n")}\n]}\n`, "utf8");

const [dir, only] = [process.argv[2], process.argv[3]];
if (!dir) throw new Error("Usage: npx tsx scripts/build-market-boundaries.ts <natural-earth dir> [KW,EG,DE]");
const admin1 = admin1File.parse(JSON.parse(await readFile(path.join(dir, "ne_10m_admin_1_states_provinces.geojson"), "utf8")));
const places = placesFile.parse(JSON.parse(await readFile(path.join(dir, "ne_10m_populated_places.geojson"), "utf8")));
const db = getDb();

try {
  for (const m of MARKETS.filter((x) => !only || only.split(",").includes(x.code))) {
    const out = path.resolve("data/boundaries", m.code);
    // ── Level 1 ──
    const regions: Array<{ ref: string; name_ar: string; name_en: string; geometry: string }> = [];
    for (const f of admin1.features.filter((x) => x.properties.iso_a2 === m.code)) {
      const p = f.properties;
      if (!p.name_ar || !p.name_en || !p.iso_3166_2) throw new Error(`${m.code}: admin-1 feature without names or ISO code`);
      const names = m.admin1Name(p.name_ar, p.name_en);
      const g = await db.raw<{ rows: Array<{ g: string }> }>(
        `SELECT ST_AsGeoJSON(ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_SimplifyPreserveTopology(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(?), 4326)), ?)), 3)), 5) AS g`,
        [JSON.stringify(f.geometry), m.simplifyDeg],
      );
      regions.push({ ref: p.iso_3166_2.toLowerCase(), name_ar: names.ar, name_en: names.en, geometry: g.rows[0]!.g });
    }
    regions.sort((a, b) => a.ref.localeCompare(b.ref));

    // ── Level 2 towns ──
    const towns: Town[] = places.features
      .filter((f) => f.properties.ISO_A2 === m.code && m.places(f.properties as NePlace))
      .map((f) => {
        const [lng, lat] = (f.geometry as unknown as { coordinates: [number, number] }).coordinates;
        const name_en = fixEn(f.properties.NAME_EN);
        if (!f.properties.NAME_AR) throw new Error(`${m.code}: town ${name_en} has no Arabic name`);
        return { ref: slugify(name_en), name_ar: f.properties.NAME_AR, name_en, lng, lat, radius_m: Math.round(radiusFor(f.properties.POP_MAX)) };
      });
    if (m.curated) {
      for (const f of curatedFile.parse(JSON.parse(await readFile(path.join(out, m.curated), "utf8"))).features) {
        const [lng, lat] = f.geometry.coordinates;
        towns.push({ ...f.properties, lng, lat });
      }
    }
    const refs = new Set<string>();
    for (const t of towns) {
      if (refs.has(t.ref)) throw new Error(`${m.code}: duplicate town ${t.ref}`);
      refs.add(t.ref);
    }

    // Circle ∩ Voronoi cell ∩ its region (the region covering the point, else the nearest one), in one statement.
    const cities = await db.raw<{ rows: Array<{ ref: string; g: string | null }> }>(
      `WITH t AS (
         SELECT value->>'ref' AS ref, (value->>'radius_m')::float8 AS r,
                ST_SetSRID(ST_MakePoint((value->>'lng')::float8, (value->>'lat')::float8), 4326) AS p
           FROM jsonb_array_elements(?::jsonb)),
       r AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON(value->>'geometry'), 4326) AS g FROM jsonb_array_elements(?::jsonb)),
       v AS (SELECT (ST_Dump(ST_VoronoiPolygons(ST_Collect(p)))).geom AS cell FROM t)
       SELECT t.ref,
              ST_AsGeoJSON(ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_Intersection(ST_Intersection(
                ST_Buffer(t.p::geography, t.r, 'quad_segs=8')::geometry, v.cell),
                (SELECT g FROM r ORDER BY ST_Distance(r.g, t.p) LIMIT 1))), 3)), 5) AS g
         FROM t JOIN v ON ST_Covers(v.cell, t.p)`,
      [JSON.stringify(towns), JSON.stringify(regions)],
    );
    const geomByRef = new Map(cities.rows.map((r) => [r.ref, r.g]));
    const cityFeatures = towns
      .map((t) => ({ t, g: geomByRef.get(t.ref) }))
      .filter((x): x is { t: Town; g: string } => Boolean(x.g) && JSON.parse(x.g!).coordinates.length > 0)
      .sort((a, b) => a.t.ref.localeCompare(b.t.ref))
      .map(({ t, g }) => ({ type: "Feature", properties: { ref: t.ref, name_ar: t.name_ar, name_en: t.name_en }, geometry: JSON.parse(g) }));
    if (cityFeatures.length !== towns.length) console.warn(`${m.code}: ${towns.length - cityFeatures.length} towns had an empty area`);

    await writeCollection(
      path.join(out, "ne-admin1.geojson"),
      regions.map((r) => ({ type: "Feature", properties: { ref: r.ref, name_ar: r.name_ar, name_en: r.name_en }, geometry: JSON.parse(r.geometry) })),
    );
    await writeCollection(path.join(out, "generated-towns.geojson"), cityFeatures);
    // Town centres and radii: where the dev seed puts its listings.
    await writeFile(
      path.join(out, "towns.json"),
      `${JSON.stringify(
        towns.filter((t) => cityFeatures.some((f) => f.properties.ref === t.ref)).sort((a, b) => a.ref.localeCompare(b.ref)).map((t) => ({ ref: t.ref, lng: Number(t.lng.toFixed(5)), lat: Number(t.lat.toFixed(5)), radius_m: t.radius_m })),
        null,
        1,
      )}\n`,
      "utf8",
    );
    console.log(`${m.code}: ${regions.length} level-1 areas, ${cityFeatures.length} towns`);
  }
} finally {
  await db.destroy();
}
