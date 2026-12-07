import type { Knex } from "knex";

/**
 * Property taxonomy (SPEC §4.1): group → type for the Jordanian market (`app/modules/listings/propertyTypes.ts`).
 * - `properties.category` → `property_type` (19 types; the group is derived in code, not stored).
 * - `land_zoning` (land only; required at submission), `apartment_style` (apartments only),
 *   `land_area_sqm` (types built on their own plot), `needs_type_review` (migrated rows the
 *   reviewer should check).
 * - `rent_period` gains `daily` and `weekly` (short-term rentals, SPEC §19).
 * Existing rows: house, apartment, villa keep their type; land gets zoning `other` and commercial
 * becomes `shop`, both flagged for review. Which detail fields a type has, and where short-term rent
 * is allowed, are rules in code (config), not CHECKs.
 */

const TYPES = [
  "apartment",
  "villa",
  "house",
  "townhouse",
  "residential_building",
  "hotel_apartment",
  "room",
  "chalet",
  "farm",
  "shop",
  "office",
  "clinic",
  "showroom",
  "warehouse",
  "commercial_building",
  "mixed_use_building",
  "hotel",
  "factory",
  "land",
];
const ZONINGS = ["residential_a", "residential_b", "residential_c", "residential_d", "commercial", "agricultural", "industrial", "other"];
const STYLES = ["studio", "duplex", "roof"];
const RENT_PERIODS = ["daily", "weekly", "monthly", "yearly"];

const list = (values: string[]) => values.map((v) => `'${v}'`).join(", ");

export async function up(knex: Knex): Promise<void> {
  await knex.raw("ALTER TABLE properties DROP CONSTRAINT properties_category_check");
  await knex.raw("ALTER TABLE properties RENAME COLUMN category TO property_type");
  await knex.raw("UPDATE properties SET property_type = 'shop' WHERE property_type = 'commercial'");
  await knex.raw(`ALTER TABLE properties ADD CONSTRAINT properties_property_type_check CHECK (property_type IN (${list(TYPES)}))`);

  await knex.schema.alterTable("properties", (t) => {
    t.text("land_zoning");
    t.text("apartment_style");
    t.decimal("land_area_sqm", 12, 2);
    t.boolean("needs_type_review").notNullable().defaultTo(false);
  });
  // Flag the rows whose type or zoning was guessed by this migration.
  await knex.raw("UPDATE properties SET needs_type_review = true WHERE property_type = 'shop'");
  await knex.raw("UPDATE properties SET land_zoning = 'other', needs_type_review = true WHERE property_type = 'land'");
  await knex.raw(`ALTER TABLE properties ADD CONSTRAINT properties_land_zoning_check CHECK (land_zoning IN (${list(ZONINGS)}))`);
  await knex.raw("ALTER TABLE properties ADD CONSTRAINT properties_land_zoning_land CHECK (land_zoning IS NULL OR property_type = 'land')");
  await knex.raw(`ALTER TABLE properties ADD CONSTRAINT properties_apartment_style_check CHECK (apartment_style IN (${list(STYLES)}))`);
  await knex.raw("ALTER TABLE properties ADD CONSTRAINT properties_apartment_style_apartment CHECK (apartment_style IS NULL OR property_type = 'apartment')");
  await knex.raw("ALTER TABLE properties ADD CONSTRAINT properties_land_area_positive CHECK (land_area_sqm IS NULL OR land_area_sqm > 0)");

  await knex.raw("ALTER TABLE properties DROP CONSTRAINT properties_rent_period_check");
  await knex.raw(`ALTER TABLE properties ADD CONSTRAINT properties_rent_period_check CHECK (rent_period IN (${list(RENT_PERIODS)}))`);
}

export async function down(knex: Knex): Promise<void> {
  // Short-term rents have no older equivalent: they become monthly.
  await knex.raw("UPDATE properties SET rent_period = 'monthly' WHERE rent_period IN ('daily', 'weekly')");
  await knex.raw("ALTER TABLE properties DROP CONSTRAINT properties_rent_period_check");
  await knex.raw("ALTER TABLE properties ADD CONSTRAINT properties_rent_period_check CHECK (rent_period IN ('monthly', 'yearly'))");

  for (const c of [
    "properties_land_zoning_check",
    "properties_land_zoning_land",
    "properties_apartment_style_check",
    "properties_apartment_style_apartment",
    "properties_land_area_positive",
  ]) {
    await knex.raw(`ALTER TABLE properties DROP CONSTRAINT ${c}`);
  }
  await knex.schema.alterTable("properties", (t) => {
    t.dropColumn("land_zoning");
    t.dropColumn("apartment_style");
    t.dropColumn("land_area_sqm");
    t.dropColumn("needs_type_review");
  });

  await knex.raw("ALTER TABLE properties DROP CONSTRAINT properties_property_type_check");
  // Back to the five old categories.
  await knex.raw(`UPDATE properties SET property_type = CASE
      WHEN property_type IN ('apartment', 'hotel_apartment', 'room') THEN 'apartment'
      WHEN property_type IN ('villa', 'chalet') THEN 'villa'
      WHEN property_type IN ('house', 'townhouse', 'residential_building', 'farm') THEN 'house'
      WHEN property_type = 'land' THEN 'land'
      ELSE 'commercial' END`);
  await knex.raw("ALTER TABLE properties RENAME COLUMN property_type TO category");
  await knex.raw("ALTER TABLE properties ADD CONSTRAINT properties_category_check CHECK (category IN ('house', 'apartment', 'land', 'villa', 'commercial'))");
}
