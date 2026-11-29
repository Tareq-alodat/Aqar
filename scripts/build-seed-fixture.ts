/**
 * Builds the committed dev fixture `server/db/seeds/data/jo-listings.json`
 * (development seed only, SPEC §17):
 *
 *   npm run seed:fixture -- <path/to/listing-images.csv>
 *
 * 1. Listings from a CSV kept OUTSIDE the repo (columns: listing_id,
 *    property_type, area_name, position, is_primary, keywords, image_url,
 *    fallback_url, license). Only the property type, our normalised area and
 *    the image keywords are kept — never the source id, any URL or any text
 *    from the original ads (the repository is public). Our own ids are used.
 *    Area names are matched to `admin_areas` with `aqar_normalize_ar` (SQL),
 *    a Latin fold and the alias table below; a few places without their own
 *    polygon (the circles, Sports City…) are resolved from a landmark point.
 *    Unmatched rows are reported and skipped.
 * 2. Synthetic listings for the other 11 governorates (roughly by population),
 *    flagged `synthetic: true`, with a place (town) and a realistic type mix.
 *
 * Deterministic: a fixed random seed; the same CSV gives the same file.
 * Needs the dev database (boundaries imported) for the area names.
 */
import "dotenv/config";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import knexFactory, { type Knex } from "knex";
import config from "../knexfile";

const OUT = path.resolve("server/db/seeds/data/jo-listings.json");
const SEP = " / ";

// ── CSV ─────────────────────────────────────────────────────────────────────

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((f) => f !== "")) rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

// ── Area matching ───────────────────────────────────────────────────────────

/** Latin fold on top of aqar_normalize_ar: notes in brackets, "nr", al-/el-, umm→um, punctuation and spaces dropped. */
function fold(normalized: string): string {
  return normalized
    .replace(/\(.*?\)/g, " ")
    .replace(/^\s*(nr|near)\s+/, " ")
    .replace(/['’`ʼ]/g, "")
    .replace(/\b(al|el)[\s-]+/g, " ")
    .replace(/\bumm\b/g, "um")
    .replace(/[^a-z0-9ء-ي]+/g, "");
}

type Target = { area: string } | { areas: string[] } | { landmark: [number, number]; label: string } | { skip: string };

/** Transliteration variants and places without their own polygon (keys are folded names). */
const ALIASES: Record<string, Target> = {
  rabieh: { area: "الرابية" },
  rabiya: { area: "الرابية" },
  rabiyeh: { area: "الرابية" },
  rabyeh: { area: "الرابية" },
  umuthaina: { areas: ["ام اذينة الغربي", "ام اذينة الشرقي"] },
  sweifiyeh: { area: "الصويفية" },
  suwaifiyeh: { area: "الصويفية" },
  hnusowaifiya: { area: "الصويفية" },
  hnusuwayfiyyah: { area: "الصويفية" },
  umsummaq: { area: "أم السماق" },
  shmeisani: { area: "الشميساني" },
  gardensarea: { area: "الجاردنز" },
  tlaali: { area: "تلاع العلي" },
  badrjadida: { area: "بدر الجديدة" },
  haysahaba: { area: "الصحابة" },
  dhahir: { area: "الظهير" },
  zuhair: { area: "الظهير" },
  rashidsuburb: { area: "الرشيد" },
  nrcitymallmedicalcity: { area: "المدينة الطبية" },
  citymallmedicalcity: { area: "المدينة الطبية" },
  // Approximate (no polygon of their own in our data): the nearest neighbourhood cell.
  istiqlalsuburb: { area: "الامير حمزة" },
  dahietamirrashed: { area: "خلدا" },
  dahietnakheel: { area: "الجبيهة" },
  // Landmarks resolved to the neighbourhood cell that contains them.
  "1stcircle": { landmark: [35.9234, 31.9516], label: "1st Circle" },
  "4thcircle": { landmark: [35.889, 31.9563], label: "4th Circle" },
  "7thcircle": { landmark: [35.8597, 31.957], label: "7th Circle" },
  sabe: { landmark: [35.8597, 31.957], label: "7th Circle" },
  saabe: { landmark: [35.8597, 31.957], label: "7th Circle" },
  sportscity: { landmark: [35.896, 31.983], label: "Sports City" },
  citysports: { landmark: [35.896, 31.983], label: "Sports City" },
  madinariyadiya: { landmark: [35.896, 31.983], label: "Sports City" },
  deirghbar: { landmark: [35.8414, 31.9536], label: "Deir Ghbar" },
  marjhamam: { landmark: [35.8335, 31.8842], label: "Marj Al-Hamam" },
  // Not identifiable with confidence.
  notstated: { skip: "no area given" },
  adsiyah: { skip: "unknown place (spelling marked uncertain in the source)" },
  universitystnifeenjunction: { skip: "a road junction, not an area" },
};

const APPROXIMATE = new Set(["istiqlalsuburb", "dahietamirrashed", "dahietnakheel"]);

interface AreaRow {
  id: number;
  parent_id: number | null;
  level: string;
  name_ar: string;
  name_en: string;
  en_norm: string;
  ar_norm: string;
}

const LEVEL_RANK: Record<string, number> = { area: 0, city: 1, governorate: 2 };

function pathOf(areas: Map<number, AreaRow>, id: number): string {
  const names: string[] = [];
  for (let a = areas.get(id); a; a = a.parent_id ? areas.get(a.parent_id) : undefined) names.unshift(a.name_ar);
  return names.join(SEP);
}

// ── Synthetic listings outside Amman ────────────────────────────────────────

type Kind = "apartment" | "penthouse" | "studio" | "villa" | "house" | "land" | "office" | "shop" | "chalet" | "farm";

interface Place {
  ar: string;
  en: string;
  lng: number;
  lat: number;
  /** Radius around the town centre for points (m). */
  r: number;
  /** Relative weight inside the governorate. */
  w: number;
  /** Kind mix for the place. */
  mix: Partial<Record<Kind, number>>;
}

const CITY: Place["mix"] = { apartment: 6, house: 2, shop: 1, office: 1, land: 1 };
const TOWN: Place["mix"] = { house: 4, land: 4, apartment: 2, shop: 1 };
const RURAL: Place["mix"] = { land: 6, house: 3, farm: 1 };
const VALLEY: Place["mix"] = { farm: 4, chalet: 3, land: 3 };

/** Governorate (Arabic name in our data) → listings and places. Counts roughly follow population. */
const GOVERNORATES: Array<{ gov: string; count: number; places: Place[] }> = [
  {
    gov: "إربد",
    count: 16,
    places: [
      { ar: "إربد", en: "Irbid", lng: 35.85, lat: 32.5556, r: 1800, w: 6, mix: CITY },
      { ar: "الرمثا", en: "Ramtha", lng: 36.0069, lat: 32.559, r: 1500, w: 2, mix: TOWN },
      { ar: "الحصن", en: "Al-Husn", lng: 35.88, lat: 32.487, r: 1200, w: 2, mix: TOWN },
      { ar: "الشونة الشمالية", en: "North Shuneh", lng: 35.6086, lat: 32.6106, r: 1500, w: 2, mix: VALLEY },
    ],
  },
  {
    gov: "الزرقاء",
    count: 14,
    places: [
      { ar: "الزرقاء", en: "Zarqa", lng: 36.088, lat: 32.0728, r: 1800, w: 6, mix: CITY },
      { ar: "الرصيفة", en: "Russeifa", lng: 36.0464, lat: 32.0178, r: 1200, w: 3, mix: { apartment: 5, house: 2, shop: 1, land: 1 } },
      { ar: "الهاشمية", en: "Hashemiya", lng: 36.1059, lat: 32.1205, r: 1500, w: 1, mix: TOWN },
      { ar: "الضليل", en: "Dhuleil", lng: 36.276, lat: 32.127, r: 2500, w: 1, mix: RURAL },
    ],
  },
  {
    gov: "البلقاء",
    count: 12,
    places: [
      { ar: "السلط", en: "Salt", lng: 35.7272, lat: 32.0392, r: 1500, w: 4, mix: { apartment: 4, house: 3, land: 2, shop: 1 } },
      { ar: "الفحيص", en: "Fuheis", lng: 35.7724, lat: 32.0153, r: 1200, w: 2, mix: { villa: 2, house: 3, apartment: 2, land: 2 } },
      { ar: "عين الباشا", en: "Ain Al-Basha", lng: 35.84, lat: 32.06, r: 1500, w: 2, mix: TOWN },
      { ar: "دير علا", en: "Deir Alla", lng: 35.62, lat: 32.196, r: 2500, w: 1, mix: VALLEY },
      { ar: "البحر الميت", en: "Dead Sea", lng: 35.59, lat: 31.77, r: 2000, w: 2, mix: { chalet: 5, land: 2, farm: 1 } },
    ],
  },
  {
    gov: "المفرق",
    count: 7,
    places: [
      { ar: "المفرق", en: "Mafraq", lng: 36.2081, lat: 32.3433, r: 1500, w: 4, mix: TOWN },
      { ar: "الخالدية", en: "Al-Khalidiya", lng: 36.3, lat: 32.18, r: 2500, w: 2, mix: RURAL },
      { ar: "رحاب", en: "Rihab", lng: 36.07, lat: 32.32, r: 2000, w: 1, mix: RURAL },
    ],
  },
  {
    gov: "العقبة",
    count: 7,
    places: [
      { ar: "العقبة", en: "Aqaba", lng: 35.0063, lat: 29.532, r: 1500, w: 5, mix: { apartment: 6, chalet: 2, shop: 1, land: 1 } },
      { ar: "الشاطئ الجنوبي", en: "South Beach", lng: 34.98, lat: 29.42, r: 1500, w: 2, mix: { chalet: 3, apartment: 2, land: 1 } },
    ],
  },
  {
    gov: "مادبا",
    count: 6,
    places: [
      { ar: "مادبا", en: "Madaba", lng: 35.7939, lat: 31.716, r: 1500, w: 4, mix: { apartment: 3, house: 3, land: 2, shop: 1 } },
      { ar: "ماعين", en: "Ma'in", lng: 35.73, lat: 31.684, r: 2000, w: 1, mix: { chalet: 2, farm: 2, land: 2 } },
      { ar: "ذيبان", en: "Dhiban", lng: 35.782, lat: 31.499, r: 2000, w: 1, mix: RURAL },
    ],
  },
  {
    gov: "جرش",
    count: 5,
    places: [
      { ar: "جرش", en: "Jerash", lng: 35.8961, lat: 32.2747, r: 1500, w: 3, mix: TOWN },
      { ar: "سوف", en: "Souf", lng: 35.837, lat: 32.313, r: 1500, w: 1, mix: { house: 2, land: 2, farm: 2 } },
      { ar: "ساكب", en: "Sakib", lng: 35.81, lat: 32.285, r: 1500, w: 1, mix: RURAL },
    ],
  },
  {
    gov: "الكرك",
    count: 5,
    places: [
      { ar: "الكرك", en: "Karak", lng: 35.7047, lat: 31.185, r: 1500, w: 3, mix: TOWN },
      { ar: "المزار الجنوبي", en: "Al-Mazar Al-Janoubi", lng: 35.692, lat: 31.067, r: 1500, w: 1, mix: RURAL },
      { ar: "غور الصافي", en: "Ghor Al-Safi", lng: 35.47, lat: 31.03, r: 2500, w: 1, mix: { farm: 3, land: 2 } },
    ],
  },
  {
    gov: "عجلون",
    count: 5,
    places: [
      { ar: "عجلون", en: "Ajloun", lng: 35.7519, lat: 32.3326, r: 1500, w: 2, mix: { house: 3, apartment: 2, land: 2, chalet: 1 } },
      { ar: "عنجرة", en: "Anjara", lng: 35.753, lat: 32.306, r: 1200, w: 1, mix: TOWN },
      { ar: "اشتفينا", en: "Ishtafeena", lng: 35.76, lat: 32.35, r: 1500, w: 2, mix: { chalet: 3, farm: 2, land: 2 } },
    ],
  },
  {
    gov: "معان",
    count: 4,
    places: [
      { ar: "معان", en: "Ma'an", lng: 35.7341, lat: 30.1962, r: 1500, w: 2, mix: TOWN },
      { ar: "وادي موسى", en: "Wadi Musa", lng: 35.479, lat: 30.321, r: 1500, w: 2, mix: { house: 2, land: 2, shop: 1, apartment: 1 } },
    ],
  },
  {
    gov: "الطفيلة",
    count: 3,
    places: [
      { ar: "الطفيلة", en: "Tafilah", lng: 35.604, lat: 30.8375, r: 1500, w: 2, mix: TOWN },
      { ar: "بصيرا", en: "Busayra", lng: 35.607, lat: 30.731, r: 1500, w: 1, mix: RURAL },
    ],
  },
];

/** Image keyword sets per kind (photo searches at seed time). */
const KIND_KEYWORDS: Record<Kind, string[][]> = {
  apartment: [["apartment", "livingroom"], ["apartment", "bedroom"], ["residential", "building"]],
  penthouse: [["penthouse", "livingroom"], ["rooftop", "terrace"], ["apartment", "terrace"]],
  studio: [["studio", "apartment"], ["small", "apartment"], ["apartment", "interior"]],
  villa: [["villa", "house", "exterior"], ["villa", "livingroom"], ["garden", "house"]],
  house: [["house", "exterior"], ["house", "livingroom"], ["house", "kitchen"]],
  land: [["land", "plot"], ["field", "land"], ["empty", "lot"]],
  office: [["office", "interior"], ["office", "desk"], ["office", "building"]],
  shop: [["shop", "storefront"], ["shop", "interior"], ["commercial", "street"]],
  chalet: [["chalet", "pool"], ["chalet", "livingroom"], ["chalet", "garden"]],
  farm: [["farm", "house"], ["farm", "trees"], ["farm", "land"]],
};

function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function weighted<T extends string>(random: () => number, weights: Partial<Record<T, number>>): T {
  const entries = Object.entries(weights) as Array<[T, number]>;
  let r = random() * entries.reduce((s, [, w]) => s + w, 0);
  for (const [k, w] of entries) if ((r -= w) < 0) return k;
  return entries.at(-1)![0];
}

// ── Main ────────────────────────────────────────────────────────────────────

const csvKind = (type: string, keywords: string[][]): Kind | null => {
  if (type === "apartment") return keywords.some((k) => k.includes("penthouse")) ? "penthouse" : "apartment";
  if (type === "studio" || type === "villa" || type === "land" || type === "office") return type;
  return null;
};

interface FixtureListing {
  id: string;
  synthetic: boolean;
  kind: Kind;
  /** Our admin area path, Arabic names from the governorate down (" / "). */
  area: string;
  /** Synthetic listings: the town the listing is in (points are drawn around it). */
  place?: { ar: string; en: string; lng: number; lat: number; radiusM: number };
  /** Image keyword sets, one per photo slot. */
  photos: string[][];
}

async function main() {
  const csvPath = process.argv[2];
  if (!csvPath) throw new Error("Usage: npm run seed:fixture -- <path/to/listing-images.csv>");
  const db: Knex = knexFactory(config);
  try {
    const rows = parseCsv(readFileSync(csvPath, "utf8"));
    const header = rows.shift()!;
    const col = (name: string) => {
      const i = header.indexOf(name);
      if (i < 0) throw new Error(`CSV column missing: ${name}`);
      return i;
    };
    const [cId, cType, cArea, cPos, cKw] = ["listing_id", "property_type", "area_name", "position", "keywords"].map(col) as [number, number, number, number, number];

    // Group photo rows by source listing (the source id is used only here, never written).
    const bySource = new Map<string, { type: string; areaName: string; photos: Array<{ pos: number; keywords: string[] }> }>();
    for (const r of rows) {
      const g = bySource.get(r[cId]!) ?? { type: r[cType]!.trim().toLowerCase(), areaName: r[cArea]!.trim(), photos: [] };
      g.photos.push({ pos: Number(r[cPos]), keywords: r[cKw]!.split(",").map((k) => k.trim().toLowerCase()).filter((k) => /^[a-z]+$/.test(k)) });
      bySource.set(r[cId]!, g);
    }

    const areaRows = (
      await db.raw<{ rows: AreaRow[] }>(
        `SELECT id, parent_id, level, name_ar, name_en, aqar_normalize_ar(name_en) AS en_norm, aqar_normalize_ar(name_ar) AS ar_norm
           FROM admin_areas WHERE country_code = 'JO' AND is_active`,
      )
    ).rows;
    const areas = new Map(areaRows.map((a) => [a.id, a]));
    const byFolded = new Map<string, AreaRow>();
    for (const a of [...areaRows].sort((x, y) => (LEVEL_RANK[y.level] ?? 9) - (LEVEL_RANK[x.level] ?? 9))) {
      // Deeper levels overwrite: "Amman" city wins over the governorate.
      byFolded.set(fold(a.en_norm), a);
      byFolded.set(fold(a.ar_norm), a);
    }
    const byArabic = (name: string) => {
      const hits = areaRows.filter((a) => a.name_ar === name).sort((x, y) => (LEVEL_RANK[x.level] ?? 9) - (LEVEL_RANK[y.level] ?? 9));
      if (!hits.length) throw new Error(`Alias target not in admin_areas: ${name}`);
      return hits[0]!;
    };
    const atPoint = async ([lng, lat]: [number, number]) => {
      const r = await db.raw<{ rows: Array<{ id: number }> }>(
        `SELECT id FROM admin_areas WHERE country_code = 'JO' AND is_active
            AND ST_Covers(boundary, ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography)
          ORDER BY CASE level WHEN 'area' THEN 0 WHEN 'city' THEN 1 ELSE 2 END LIMIT 1`,
        [lng, lat],
      );
      if (!r.rows[0]) throw new Error(`Landmark outside every area: ${lng},${lat}`);
      return areas.get(r.rows[0].id)!;
    };

    const listings: FixtureListing[] = [];
    const unmatched: Array<{ areaName: string; reason: string }> = [];
    const mapping = new Map<string, string>();
    let ordinal = 0;
    for (const g of bySource.values()) {
      const photos = g.photos.sort((a, b) => a.pos - b.pos).map((p) => p.keywords).filter((k) => k.length);
      const kind = csvKind(g.type, photos);
      const normalized = (await db.raw<{ rows: Array<{ n: string }> }>("SELECT aqar_normalize_ar(?) AS n", [g.areaName])).rows[0]!.n;
      const key = fold(normalized);
      const alias = ALIASES[key];
      let area: AreaRow | undefined;
      let note = "";
      if (!kind) {
        unmatched.push({ areaName: g.areaName, reason: `unsupported property type "${g.type}"` });
        continue;
      }
      if (alias && "skip" in alias) {
        unmatched.push({ areaName: g.areaName, reason: alias.skip });
        continue;
      }
      if (alias && "area" in alias) area = byArabic(alias.area);
      else if (alias && "areas" in alias) area = byArabic(alias.areas[ordinal % alias.areas.length]!);
      else if (alias && "landmark" in alias) {
        area = await atPoint(alias.landmark);
        note = ` (landmark: ${alias.label})`;
      } else area = byFolded.get(key);
      if (!area) {
        unmatched.push({ areaName: g.areaName, reason: "no matching area" });
        continue;
      }
      if (APPROXIMATE.has(key)) note = " (approximate: nearest neighbourhood)";
      mapping.set(g.areaName, `${pathOf(areas, area.id)}${note}`);
      ordinal++;
      listings.push({ id: `a${String(ordinal).padStart(3, "0")}`, synthetic: false, kind, area: pathOf(areas, area.id), photos });
    }

    // Synthetic listings outside Amman.
    const random = rng(20261201);
    let s = 0;
    for (const g of GOVERNORATES) {
      const gov = areaRows.find((a) => a.level === "governorate" && a.name_ar === g.gov);
      if (!gov) throw new Error(`Governorate not found: ${g.gov}`);
      for (let i = 0; i < g.count; i++) {
        // The first places get at least one listing each, then by weight.
        const place = i < g.places.length ? g.places[i]! : g.places[weightedIndex(random, g.places.map((p) => p.w))]!;
        const kind = weighted(random, place.mix);
        // A town that is also one of our city polygons (Irbid, Zarqa, Aqaba) uses the city's path.
        const city = areaRows.find((a) => a.level === "city" && a.parent_id === gov.id && a.name_ar === place.ar);
        listings.push({
          id: `s${String(++s).padStart(3, "0")}`,
          synthetic: true,
          kind,
          area: pathOf(areas, (city ?? gov).id),
          place: { ar: place.ar, en: place.en, lng: place.lng, lat: place.lat, radiusM: place.r },
          photos: KIND_KEYWORDS[kind],
        });
      }
    }

    const fixture = {
      description:
        "Development seed fixture (SPEC §17). Non-synthetic entries keep only a property type, our admin-area path and image keywords; " +
        "synthetic entries are generated (other governorates). Built by scripts/build-seed-fixture.ts. Not real listings.",
      listings,
    };
    writeFileSync(OUT, JSON.stringify(fixture, null, 2) + "\n", "utf8");

    const synthetic = listings.filter((l) => l.synthetic).length;
    console.log(`Wrote ${path.relative(process.cwd(), OUT)}: ${listings.length - synthetic} from the CSV, ${synthetic} synthetic.`);
    console.log("\nArea mapping (CSV name → our area):");
    for (const [from, to] of [...mapping.entries()].sort()) console.log(`  ${from} → ${to}`);
    console.log(`\nSkipped (${unmatched.length}):`);
    for (const u of unmatched) console.log(`  ${u.areaName}: ${u.reason}`);
  } finally {
    await db.destroy();
  }
}

function weightedIndex(random: () => number, weights: number[]): number {
  let r = random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < weights.length; i++) if ((r -= weights[i]!) < 0) return i;
  return weights.length - 1;
}

await main();
