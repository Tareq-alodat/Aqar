import type { Knex } from "knex";

/**
 * Matching area names written by people (an office's Excel file, a source CSV) to `admin_areas` (SPEC §17, §28.1,
 * §28.9). Names are compared after `aqar_normalize_ar` and a Latin fold (`foldAreaName`), with the aliases below for
 * transliteration variants, landmarks without a polygon of their own and names that can't be identified. The seed
 * fixture builder (`scripts/build-seed-fixture.ts`) uses the same fold and aliases.
 */

type Db = Knex | Knex.Transaction;

/** Latin fold on top of aqar_normalize_ar: notes in brackets, "nr", al-/el-, umm→um, punctuation and spaces dropped. */
export function foldAreaName(normalized: string): string {
  return normalized
    .replace(/\(.*?\)/g, " ")
    .replace(/^\s*(nr|near)\s+/, " ")
    .replace(/['’`ʼ]/g, "")
    .replace(/\b(al|el)[\s-]+/g, " ")
    .replace(/\bumm\b/g, "um")
    .replace(/[^a-z0-9ء-ي]+/g, "");
}

export type AreaAliasTarget = { area: string } | { areas: string[] } | { landmark: [number, number]; label: string } | { skip: string };

/** Transliteration variants and places without their own polygon (keys are folded names; Jordan). */
export const AREA_ALIASES: Record<string, AreaAliasTarget> = {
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

/** Aliases that land on a neighbouring cell rather than the place itself. */
export const APPROXIMATE_AREA_ALIASES: ReadonlySet<string> = new Set(["istiqlalsuburb", "dahietamirrashed", "dahietnakheel"]);

/**
 * Governorate names as sources write them (folded) → the Arabic name in `admin_areas` (SPEC §28.1: the capital
 * "العاصمة" is Amman governorate).
 */
export const GOVERNORATE_ALIASES: Record<string, string> = {
  العاصمه: "عمان",
  محافظهالعاصمه: "عمان",
  capital: "عمان",
  thecapital: "عمان",
  ammangovernorate: "عمان",
  محافظهعمان: "عمان",
  maan: "معان",
  tafileh: "الطفيلة",
  tafila: "الطفيلة",
  ajlun: "عجلون",
  aqabah: "العقبة",
  balqaa: "البلقاء",
  salt: "البلقاء",
  zarka: "الزرقاء",
  kerak: "الكرك",
  irbed: "إربد",
};

export interface AreaNames {
  governorate: string;
  city?: string | null;
  area?: string | null;
}

export type AreaMatchResult =
  | { ok: true; adminAreaId: number; governorateId: number; cityId: number | null; approximate: boolean; note: string | null }
  | { ok: false; reason: "governorate_unmatched" | "city_unmatched" | "area_unmatched" | "area_ambiguous" | "area_unidentifiable"; note: string | null };

interface Row {
  id: number;
  parent_id: number | null;
  level: string;
  name_ar: string;
  folded_ar: string;
  folded_en: string;
}

const LEVEL_RANK: Record<string, number> = { area: 0, district: 0, city: 1, governorate: 2 };

/**
 * A matcher for one country's active areas: load once, then match many rows (`matchMany` normalises every name in
 * one query). The deepest matching level wins (an area over its city, a city over its governorate).
 */
export async function createAreaMatcher(db: Db, countryCode: string) {
  const rows = (
    await db.raw<{ rows: Array<Omit<Row, "folded_ar" | "folded_en"> & { ar_norm: string; en_norm: string }> }>(
      `SELECT id, parent_id, level, name_ar, aqar_normalize_ar(name_ar) AS ar_norm, aqar_normalize_ar(coalesce(name_en, '')) AS en_norm
         FROM admin_areas WHERE country_code = ? AND is_active`,
      [countryCode],
    )
  ).rows.map((r) => ({ id: r.id, parent_id: r.parent_id, level: r.level, name_ar: r.name_ar, folded_ar: foldAreaName(r.ar_norm), folded_en: foldAreaName(r.en_norm) }));
  const byId = new Map<number, Row>(rows.map((r) => [r.id, r]));
  const ancestors = (id: number): Row[] => {
    const out: Row[] = [];
    for (let a = byId.get(id); a; a = a.parent_id === null ? undefined : byId.get(a.parent_id)) out.push(a);
    return out;
  };
  const governorateOf = (id: number) => ancestors(id).find((a) => a.level === "governorate") ?? null;
  const cityOf = (id: number) => ancestors(id).find((a) => a.level === "city") ?? null;
  const within = (id: number, rootId: number) => ancestors(id).some((a) => a.id === rootId);
  const deepestFirst = (a: Row, b: Row) => (LEVEL_RANK[a.level] ?? 0) - (LEVEL_RANK[b.level] ?? 0) || a.id - b.id;
  const byFolded = (key: string, rootId: number, levels?: string[]) =>
    rows.filter((r) => (r.folded_ar === key || r.folded_en === key) && within(r.id, rootId) && (!levels || levels.includes(r.level))).sort(deepestFirst);
  const byArabic = (name: string, rootId: number) => rows.filter((r) => r.name_ar === name && within(r.id, rootId)).sort(deepestFirst);

  // Landmarks: the cell that contains the point, resolved once.
  const landmarkCache = new Map<string, number | null>();
  const atPoint = async (lng: number, lat: number): Promise<number | null> => {
    const key = `${lng},${lat}`;
    if (!landmarkCache.has(key)) {
      const r = await db.raw<{ rows: Array<{ id: number }> }>(
        `SELECT id FROM admin_areas WHERE country_code = ? AND is_active
            AND ST_Covers(boundary, ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography)
          ORDER BY CASE level WHEN 'governorate' THEN 2 WHEN 'city' THEN 1 ELSE 0 END LIMIT 1`,
        [countryCode, lng, lat],
      );
      landmarkCache.set(key, r.rows[0]?.id ?? null);
    }
    return landmarkCache.get(key)!;
  };

  const ok = (id: number, approximate: boolean, note: string | null): AreaMatchResult => ({
    ok: true,
    adminAreaId: id,
    governorateId: governorateOf(id)!.id,
    cityId: cityOf(id)?.id ?? null,
    approximate,
    note,
  });

  /** One place name inside `rootId` (the governorate or the city). */
  async function matchPlace(folded: string, rootId: number): Promise<{ id: number; approximate: boolean; note: string | null } | { fail: "area_unmatched" | "area_ambiguous" | "area_unidentifiable"; note: string | null }> {
    const alias = AREA_ALIASES[folded];
    if (alias && "skip" in alias) return { fail: "area_unidentifiable", note: alias.skip };
    if (alias && "areas" in alias) return { fail: "area_ambiguous", note: alias.areas.join(" / ") };
    if (alias && "area" in alias) {
      const hit = byArabic(alias.area, rootId)[0];
      return hit ? { id: hit.id, approximate: APPROXIMATE_AREA_ALIASES.has(folded), note: APPROXIMATE_AREA_ALIASES.has(folded) ? "approximate" : null } : { fail: "area_unmatched", note: null };
    }
    if (alias && "landmark" in alias) {
      const id = await atPoint(alias.landmark[0], alias.landmark[1]);
      return id !== null && within(id, rootId) ? { id, approximate: false, note: alias.label } : { fail: "area_unmatched", note: null };
    }
    const hits = byFolded(folded, rootId).filter((r) => r.id !== rootId);
    if (hits.length === 0) return { fail: "area_unmatched", note: null };
    // Two different areas of the same level with the same name: refuse rather than guess.
    if (hits.length > 1 && hits[0]!.level === hits[1]!.level) return { fail: "area_ambiguous", note: null };
    return { id: hits[0]!.id, approximate: false, note: null };
  }

  async function matchFolded(names: { governorate: string; city: string | null; area: string | null }): Promise<AreaMatchResult> {
    // "محافظة إربد", "Irbid Governorate" → the governorate's own name.
    const govKey = GOVERNORATE_ALIASES[names.governorate] ? names.governorate : names.governorate.replace(/^محافظه/, "").replace(/governorate$/, "");
    const aliasGov = GOVERNORATE_ALIASES[govKey];
    const govs = rows.filter((r) => r.level === "governorate" && (aliasGov ? r.name_ar === aliasGov : r.folded_ar === govKey || r.folded_en === govKey));
    if (govs.length !== 1) return { ok: false, reason: "governorate_unmatched", note: null };
    const gov = govs[0]!;
    let root = gov.id;
    if (names.city) {
      // A city named like its governorate (Amman, Irbid, Zarqa, Aqaba) is the city row.
      const city = byFolded(names.city, gov.id, ["city"])[0] ?? null;
      if (city) root = city.id;
      else if (!names.area) {
        // A town without a city row of its own: an area of the governorate.
        const place = await matchPlace(names.city, gov.id);
        return "fail" in place ? { ok: false, reason: "city_unmatched", note: place.note } : ok(place.id, place.approximate, place.note);
      }
    }
    if (!names.area) return ok(root, false, null);
    const place = await matchPlace(names.area, root);
    if ("fail" in place) {
      // An area written under a city it isn't in (or a town given as the city): try the whole governorate.
      if (root !== gov.id) {
        const wider = await matchPlace(names.area, gov.id);
        if (!("fail" in wider)) return ok(wider.id, wider.approximate, wider.note);
      }
      return { ok: false, reason: place.fail, note: place.note };
    }
    return ok(place.id, place.approximate, place.note);
  }

  return {
    /** Matches many rows: every name is normalised in one query. */
    async matchMany(list: AreaNames[]): Promise<AreaMatchResult[]> {
      const raw = [...new Set(list.flatMap((n) => [n.governorate, n.city ?? "", n.area ?? ""]).filter((s) => s.trim() !== ""))];
      const norm = new Map<string, string>();
      if (raw.length) {
        const r = await db.raw<{ rows: Array<{ raw: string; n: string }> }>("SELECT x AS raw, aqar_normalize_ar(x) AS n FROM unnest(?::text[]) AS x", [raw]);
        for (const row of r.rows) norm.set(row.raw, foldAreaName(row.n));
      }
      const fold = (s: string | null | undefined) => (s && s.trim() ? (norm.get(s) ?? null) : null);
      const out: AreaMatchResult[] = [];
      for (const n of list) {
        const governorate = fold(n.governorate);
        out.push(governorate ? await matchFolded({ governorate, city: fold(n.city), area: fold(n.area) }) : { ok: false, reason: "governorate_unmatched", note: null });
      }
      return out;
    },
    /** The governorate and city of an area (manual entry: the area is picked from the list). Null when not active or not in this country. */
    pathOf(adminAreaId: number): { governorateId: number; cityId: number | null } | null {
      if (!byId.has(adminAreaId)) return null;
      const gov = governorateOf(adminAreaId);
      return gov ? { governorateId: gov.id, cityId: cityOf(adminAreaId)?.id ?? null } : null;
    },
  };
}
export type AreaMatcher = Awaited<ReturnType<typeof createAreaMatcher>>;

export interface AreaRef {
  id: number;
  countryCode: string;
  level: string;
  nameAr: string;
  nameEn: string;
}

/** Areas by id (active or not), for back-office labels. */
export async function areaRefs(db: Db, ids: number[]): Promise<Map<number, AreaRef>> {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map();
  const rows = (await db("admin_areas").whereIn("id", unique).select("id", "country_code", "level", "name_ar", "name_en")) as Array<{ id: number; country_code: string; level: string; name_ar: string; name_en: string }>;
  return new Map(rows.map((r) => [r.id, { id: r.id, countryCode: r.country_code.trim(), level: r.level, nameAr: r.name_ar, nameEn: r.name_en }]));
}

/** An active area, or null. */
export async function activeAreaRef(db: Db, id: number): Promise<AreaRef | null> {
  const r = await db("admin_areas").where({ id, is_active: true }).first("id", "country_code", "level", "name_ar", "name_en");
  return r ? { id: r.id, countryCode: String(r.country_code).trim(), level: r.level, nameAr: r.name_ar, nameEn: r.name_en } : null;
}

/** A country's active governorates (the printed form's checkboxes and the Excel template's list). */
export async function listGovernorates(db: Db, countryCode: string): Promise<AreaRef[]> {
  const rows = (await db("admin_areas").where({ country_code: countryCode, level: "governorate", is_active: true }).orderBy([{ column: "name_ar" }, { column: "id" }]).select("id", "country_code", "level", "name_ar", "name_en")) as Array<{
    id: number;
    country_code: string;
    level: string;
    name_ar: string;
    name_en: string;
  }>;
  return rows.map((r) => ({ id: r.id, countryCode: r.country_code.trim(), level: r.level, nameAr: r.name_ar, nameEn: r.name_en }));
}

export interface AreaOption {
  id: number;
  parentId: number | null;
  level: string;
  nameAr: string;
  nameEn: string;
}

/** A country's active areas of every level (the back office's area pickers, grouped by the caller). */
export async function listAreaOptions(db: Db, countryCode: string): Promise<AreaOption[]> {
  const rows = (await db("admin_areas").where({ country_code: countryCode, is_active: true }).orderBy([{ column: "name_ar" }, { column: "id" }]).select("id", "parent_id", "level", "name_ar", "name_en")) as Array<{
    id: number;
    parent_id: number | null;
    level: string;
    name_ar: string;
    name_en: string;
  }>;
  return rows.map((r) => ({ id: r.id, parentId: r.parent_id, level: r.level, nameAr: r.name_ar, nameEn: r.name_en }));
}
