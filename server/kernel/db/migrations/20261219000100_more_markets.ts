import type { Knex } from "knex";

/**
 * More markets (SPEC §2.1, §2.3): Egypt (`EG`) and Germany (`DE`) join the supported countries, **inactive** like
 * Saudi Arabia, Kuwait and the UAE; and Kuwait, Egypt and Germany get default address-field settings, so their
 * boundaries can be imported. Reference data, so it lives in a migration (seeds never run in production).
 *
 * Nothing here activates a country: activation stays a super_admin action behind the readiness checklist (7g), which
 * still needs boundaries, legal settings, the sales-tax rate, supervisors and the commission rules (10b).
 *
 * Germany's first level is a federal state (Bundesland), so the catalog gains an area level `state`.
 */

const COUNTRIES = [
  { code: "EG", iso: 818, name_ar: "مصر", name_en: "Egypt", currency: "EGP", decimals: 2, prefix: "+20", lng: 31.2357, lat: 30.0444, zoom: 6 },
  { code: "DE", iso: 276, name_ar: "ألمانيا", name_en: "Germany", currency: "EUR", decimals: 2, prefix: "+49", lng: 10.4515, lat: 51.1657, zoom: 6 },
];

type Visibility = "public" | "exact_only" | "admin_only";
type FieldSetting = { field_key: string; visibility: Visibility; map_min_zoom?: number };

/** Default settings (the super_admin edits them on the address-fields screen). No floor field: see Jordan. */
const SETTINGS: Record<string, FieldSetting[]> = {
  // Kuwait: governorate → area (SPEC §2.2; the block level comes with block boundaries), PACI identifier (§2.4).
  KW: [
    { field_key: "governorate", visibility: "public", map_min_zoom: 8 },
    { field_key: "area", visibility: "public", map_min_zoom: 11 },
    { field_key: "street", visibility: "exact_only" },
    { field_key: "avenue", visibility: "exact_only" },
    { field_key: "building_number", visibility: "exact_only" },
    { field_key: "apartment_number", visibility: "admin_only" },
    { field_key: "kw_paci", visibility: "admin_only" },
  ],
  EG: [
    { field_key: "governorate", visibility: "public", map_min_zoom: 6 },
    { field_key: "city", visibility: "public", map_min_zoom: 9 },
    { field_key: "street", visibility: "exact_only" },
    { field_key: "building_number", visibility: "exact_only" },
    { field_key: "apartment_number", visibility: "admin_only" },
  ],
  DE: [
    { field_key: "state", visibility: "public", map_min_zoom: 6 },
    { field_key: "city", visibility: "public", map_min_zoom: 9 },
    { field_key: "street", visibility: "exact_only" },
    { field_key: "building_number", visibility: "exact_only" },
    { field_key: "postal_code", visibility: "exact_only" },
    { field_key: "apartment_number", visibility: "admin_only" },
  ],
};

export async function up(knex: Knex): Promise<void> {
  for (const c of COUNTRIES) {
    await knex.raw(
      `INSERT INTO countries (code, iso_numeric, name_ar, name_en, currency, currency_decimals, phone_prefix, default_center, default_zoom, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography, ?, false)`,
      [c.code, c.iso, c.name_ar, c.name_en, c.currency, c.decimals, c.prefix, c.lng, c.lat, c.zoom],
    );
  }
  await knex("address_fields").insert({ key: "state", kind: "admin_area", label_ar: "الولاية", label_en: "State" });
  for (const [country, fields] of Object.entries(SETTINGS)) {
    await knex("country_address_fields").insert(
      fields.map((f, i) => ({ country_code: country, field_key: f.field_key, position: i + 1, visibility: f.visibility, map_min_zoom: f.map_min_zoom ?? null })),
    );
  }
}

export async function down(knex: Knex): Promise<void> {
  const codes = Object.keys(SETTINGS);
  await knex("admin_areas").whereIn("country_code", codes).whereNotNull("parent_id").del();
  await knex("admin_areas").whereIn("country_code", codes).del();
  await knex("country_address_fields").whereIn("country_code", codes).del();
  await knex("address_fields").where({ key: "state" }).del();
  await knex("countries").whereIn("code", COUNTRIES.map((c) => c.code)).del();
}
