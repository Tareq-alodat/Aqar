import type { Knex } from "knex";
import type { AddressFieldKind, AddressVisibility } from "../../../../app/kernel/shared";
import { addressValueProbe, countryEntityId, recordAudit, type Actor, type ReadinessCheck } from "../../../kernel";
import { clearOutlineCache, toleranceFor } from "./areaService";

/**
 * Geo administration (SPEC §2.2, §2.3, §9; milestone 7g), super_admin only:
 *
 * - **Address-field settings per country** (`country_address_fields`): which catalog fields describe an exact
 *   address, in what order, required or not, and who may see them. Saved as a whole with a required reason, audited
 *   (`address_fields_changed`, changed rows only). Rules:
 *   - area-backed levels (`admin_area`) are always public; once the country has boundaries their set and order are
 *     locked (changing them needs a boundary re-import); only their map zoom may change;
 *   - identifiers are always `admin_only` (never public, SPEC §2.4);
 *   - a typed field is never made **more public** while any listing of the country has a value in it (listers typed
 *     it under the stricter promise): `visibility_widen_has_values`.
 * - **The boundaries viewer** (read-only): every level's areas with their source and the English-name review flag.
 * - **Readiness checks** (SPEC §2.1 items 1 and 6), registered with the kernel's activation service.
 */

type Db = Knex | Knex.Transaction;

export class GeoAdminError extends Error {
  constructor(
    readonly code: "forbidden" | "not_found" | "reason_required" | "no_change" | "invalid_input" | "area_levels_locked" | "visibility_widen_has_values" | "area_level_required",
    readonly fields: string[] = [],
  ) {
    super(code);
  }
}

export interface AddressFieldSetting {
  key: string;
  kind: AddressFieldKind;
  labelAr: string;
  labelEn: string;
  /** In the country's settings (`is_active`). */
  active: boolean;
  position: number | null;
  isRequired: boolean;
  visibility: AddressVisibility;
  mapMinZoom: number | null;
}

export interface AddressSettingsView {
  code: string;
  fields: AddressFieldSetting[];
  /** The country has boundaries: the area-backed levels are locked. */
  areaLevelsLocked: boolean;
}

/** One row of the form, as the screen sends it. */
export interface AddressFieldInput {
  key: string;
  active: boolean;
  position: number;
  isRequired: boolean;
  visibility: AddressVisibility;
  mapMinZoom: number | null;
}

const VIS_RANK: Record<AddressVisibility, number> = { admin_only: 0, exact_only: 1, public: 2 };
const assertSuperAdmin = (actor: Actor) => {
  if (actor.role !== "super_admin") throw new GeoAdminError("forbidden");
};

async function hasBoundaries(db: Db, code: string): Promise<boolean> {
  return Boolean(await db("admin_areas").where({ country_code: code }).first("id"));
}

/** The whole catalog with the country's settings (fields the country does not use are inactive). */
export async function getAddressSettings(db: Db, actor: Actor, code: string): Promise<AddressSettingsView> {
  assertSuperAdmin(actor);
  if (!(await countryEntityId(db, code))) throw new GeoAdminError("not_found");
  const rows = await db("address_fields as f")
    .leftJoin("country_address_fields as c", (j) => j.on("c.field_key", "f.key").andOn("c.country_code", db.raw("?", [code])))
    .orderByRaw("c.is_active DESC NULLS LAST, c.position NULLS LAST, f.key")
    .select("f.key", "f.kind", "f.label_ar", "f.label_en", "c.is_active", "c.position", "c.is_required", "c.visibility", "c.map_min_zoom");
  return {
    code,
    areaLevelsLocked: await hasBoundaries(db, code),
    fields: rows.map((r) => ({
      key: r.key,
      kind: r.kind,
      labelAr: r.label_ar,
      labelEn: r.label_en,
      active: Boolean(r.is_active),
      position: r.position ?? null,
      isRequired: Boolean(r.is_required),
      visibility: (r.visibility ?? (r.kind === "admin_area" ? "public" : "admin_only")) as AddressVisibility,
      mapMinZoom: r.map_min_zoom ?? null,
    })),
  };
}

/** Saves the country's address settings (every catalog field, as one form). */
export async function updateAddressSettings(db: Knex, actor: Actor, code: string, input: AddressFieldInput[], reason: string, ctx: { ipHash?: string | null } = {}): Promise<AddressSettingsView> {
  assertSuperAdmin(actor);
  const why = reason.trim();
  if (!why) throw new GeoAdminError("reason_required");
  await db.transaction(async (trx) => {
    const entityId = await countryEntityId(trx, code);
    if (entityId === null) throw new GeoAdminError("not_found");
    // One editor at a time: lock the country's rows.
    await trx("country_address_fields").where({ country_code: code }).forUpdate().select("field_key");
    const current = await getAddressSettings(trx, actor, code);
    const byKey = new Map(current.fields.map((f) => [f.key, f]));
    if (input.length !== byKey.size || input.some((i) => !byKey.has(i.key))) throw new GeoAdminError("invalid_input");

    // Normalize: forced visibilities, zoom only for area levels, positions 1..n in the order given (active first).
    const next = input
      .map((i) => {
        const kind = byKey.get(i.key)!.kind;
        return {
          ...i,
          kind,
          visibility: (kind === "admin_area" ? "public" : kind === "identifier" ? "admin_only" : i.visibility) as AddressVisibility,
          mapMinZoom: kind === "admin_area" ? i.mapMinZoom : null,
          // Area levels are filled from the pin, never typed: never "required" in the form.
          isRequired: kind === "admin_area" ? false : i.isRequired,
        };
      })
      .sort((a, b) => Number(b.active) - Number(a.active) || a.position - b.position);
    next.forEach((n, idx) => (n.position = n.active ? idx + 1 : 0));

    const activeLevels = (list: Array<{ kind: string; active: boolean; key: string }>) => list.filter((f) => f.kind === "admin_area" && f.active).map((f) => f.key);
    const curLevels = current.fields.filter((f) => f.kind === "admin_area" && f.active).sort((a, b) => (a.position ?? 0) - (b.position ?? 0)).map((f) => f.key);
    if (!activeLevels(next).length) throw new GeoAdminError("area_level_required");
    if (current.areaLevelsLocked && activeLevels(next).join() !== curLevels.join()) throw new GeoAdminError("area_levels_locked");

    const widened: string[] = [];
    for (const n of next) {
      const cur = byKey.get(n.key)!;
      if ((n.kind === "text" || n.kind === "number") && n.active && VIS_RANK[n.visibility] > VIS_RANK[cur.visibility] && (await addressValueProbe().countWithValue(trx, code, n.key)) > 0) widened.push(n.key);
    }
    if (widened.length) throw new GeoAdminError("visibility_widen_has_values", widened);

    const before: Record<string, string> = {};
    const after: Record<string, string> = {};
    const describe = (f: { active: boolean; position: number | null; isRequired: boolean; visibility: string; mapMinZoom: number | null }) =>
      f.active ? `#${f.position} ${f.visibility}${f.isRequired ? " required" : ""}${f.mapMinZoom !== null ? ` z${f.mapMinZoom}` : ""}` : "off";
    for (const n of next) {
      const cur = byKey.get(n.key)!;
      const a = describe({ ...cur, position: cur.active ? cur.position : null });
      const b = describe({ ...n, position: n.active ? n.position : null });
      if (a === b) continue;
      before[n.key] = a;
      after[n.key] = b;
      const row = { position: n.active ? n.position : (cur.position ?? 99), is_required: n.isRequired, visibility: n.visibility, map_min_zoom: n.mapMinZoom, is_active: n.active };
      if (cur.position === null && !cur.active) {
        if (n.active) await trx("country_address_fields").insert({ country_code: code, field_key: n.key, ...row }).onConflict(["country_code", "field_key"]).merge();
      } else {
        await trx("country_address_fields").where({ country_code: code, field_key: n.key }).update(row);
      }
    }
    if (!Object.keys(after).length) throw new GeoAdminError("no_change");
    await recordAudit(trx, { actorUserId: actor.id, action: "address_fields_changed", entityType: "country", entityId, before: { code, ...before }, after: { code, ...after }, reason: why, ipHash: ctx.ipHash ?? null });
  });
  // Levels and zooms feed the map outlines.
  clearOutlineCache();
  return getAddressSettings(db, actor, code);
}

// ── Boundaries viewer (read-only, SPEC §9) ──────────────────────────────────────

export interface BoundaryLevelSummary {
  level: string;
  labelAr: string;
  labelEn: string;
  total: number;
  generated: number;
  unreviewedNames: number;
}

/** The country's area-backed levels with their counts. */
export async function boundaryOverview(db: Db, actor: Actor, code: string): Promise<BoundaryLevelSummary[]> {
  assertSuperAdmin(actor);
  const rows = await db("country_address_fields as c")
    .join("address_fields as f", "f.key", "c.field_key")
    .leftJoin("admin_areas as a", (j) => j.on("a.country_code", "c.country_code").andOn("a.level", "c.field_key").andOn("a.is_active", db.raw("true")))
    .where({ "c.country_code": code, "f.kind": "admin_area", "c.is_active": true })
    .groupBy("c.field_key", "c.position", "f.label_ar", "f.label_en")
    .orderBy("c.position")
    .select(
      "c.field_key as level",
      "f.label_ar",
      "f.label_en",
      db.raw("count(a.id)::int AS total"),
      db.raw("count(a.id) FILTER (WHERE a.source = 'generated')::int AS generated"),
      db.raw("count(a.id) FILTER (WHERE NOT a.name_en_reviewed)::int AS unreviewed"),
    );
  return rows.map((r) => ({ level: r.level, labelAr: r.label_ar, labelEn: r.label_en, total: r.total, generated: r.generated, unreviewedNames: r.unreviewed }));
}

export interface BoundaryFeatureCollection {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    id: number;
    geometry: unknown;
    properties: { id: number; name_ar: string; name_en: string; source: string; generated: boolean; name_en_reviewed: boolean };
  }>;
}

/** One level's boundaries for the viewer (simplified like the map's outlines), with the flags to highlight. */
export async function boundaryFeatures(db: Db, actor: Actor, code: string, level: string): Promise<{ collection: BoundaryFeatureCollection; areas: Array<{ id: number; nameAr: string; nameEn: string; source: string; nameEnReviewed: boolean }> } | null> {
  assertSuperAdmin(actor);
  const lv = await db("country_address_fields as c")
    .join("address_fields as f", "f.key", "c.field_key")
    .where({ "c.country_code": code, "c.field_key": level, "f.kind": "admin_area", "c.is_active": true })
    .first("c.map_min_zoom");
  if (!lv) return null;
  const r = await db.raw<{ rows: Array<{ id: number; name_ar: string; name_en: string; source: string; name_en_reviewed: boolean; geom: string }> }>(
    `SELECT id, name_ar, name_en, source::text AS source, name_en_reviewed,
            ST_AsGeoJSON(ST_SimplifyPreserveTopology(boundary::geometry, ?), 5) AS geom
       FROM admin_areas
      WHERE country_code = ? AND level = ? AND is_active
      ORDER BY name_en`,
    [toleranceFor(lv.map_min_zoom ?? 6), code, level],
  );
  return {
    collection: {
      type: "FeatureCollection",
      features: r.rows.map((a) => ({
        type: "Feature",
        id: a.id,
        geometry: JSON.parse(a.geom),
        properties: { id: a.id, name_ar: a.name_ar, name_en: a.name_en, source: a.source, generated: a.source === "generated", name_en_reviewed: a.name_en_reviewed },
      })),
    },
    areas: r.rows.map((a) => ({ id: a.id, nameAr: a.name_ar, nameEn: a.name_en, source: a.source, nameEnReviewed: a.name_en_reviewed })),
  };
}

// ── Readiness checks (SPEC §2.1 items 1 and 6) ─────────────────────────────────

async function activeAreaLevels(db: Db, code: string): Promise<string[]> {
  return (await db("country_address_fields as c")
    .join("address_fields as f", "f.key", "c.field_key")
    .where({ "c.country_code": code, "f.kind": "admin_area", "c.is_active": true })
    .orderBy("c.position")
    .pluck("c.field_key")) as string[];
}

export const geoReadinessChecks: ReadinessCheck[] = [
  {
    item: "boundaries",
    key: "geo.boundaries",
    async check(db, code) {
      const levels = await activeAreaLevels(db, code);
      if (!levels.length) return { met: false, detail: "no_area_levels" };
      const withAreas = (await db("admin_areas").where({ country_code: code, is_active: true }).whereIn("level", levels).distinct("level").pluck("level")) as string[];
      const missing = levels.filter((l) => !withAreas.includes(l)).length;
      return missing ? { met: false, detail: "levels_without_boundaries", count: missing } : { met: true };
    },
  },
  {
    item: "address_fields",
    key: "geo.address_fields",
    async check(db, code) {
      return (await activeAreaLevels(db, code)).length ? { met: true } : { met: false, detail: "no_area_levels" };
    },
  },
];
