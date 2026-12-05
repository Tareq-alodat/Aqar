import type { Knex } from "knex";

/**
 * Milestone 7d — review tools and the DLS land parcel (SPEC §2.4, §4.2, §9).
 * - `jo_land_parcel` takes the Department of Lands and Survey parts: directorate (name and/or
 *   number), village (name + 4-digit number), basin (name + 3 digits), neighbourhood/hay (name +
 *   3 digits, 000 = none), parcel (5 digits) and, for units in a building, the apartment. The
 *   normalized value is the DLS parcel key village(4)+basin(3)+hay(3)+parcel(5), plus "/apartment":
 *   duplicate = same value; same building = same 15-digit key with another apartment.
 * - `property_identifiers.parts` (as entered, numbers zero-padded) and `needs_dls_numbers`: the rows
 *   saved before (names only, no DLS numbers) are kept, flagged and left out of matching.
 * - `property_identifier_dls_checks`: what staff copied by hand from maps.dls.gov.jo (administrative
 *   price per m², DLS computed area, parcel point). Staff only, never public.
 * - Country settings: the area tolerance and pin distance of the DLS checks, and the default
 *   workload cap for new supervisors.
 * - `listing_price_proposals`: staff may not change a published listing's price (the commission
 *   base); they propose it and the lister accepts or declines.
 */

const NEW_PARTS = [
  { key: "directorate_name", label_ar: "مديرية التسجيل (الاسم)", label_en: "Registration directorate (name)", required: false, numeric: false, required_group: "directorate" },
  { key: "directorate_no", label_ar: "رقم المديرية", label_en: "Directorate number", required: false, numeric: true, required_group: "directorate" },
  { key: "village_name", label_ar: "القرية", label_en: "Village", required: false, numeric: false },
  { key: "village_no", label_ar: "رقم القرية", label_en: "Village number", required: true, numeric: true, width: 4, in_key: true },
  { key: "basin_name", label_ar: "الحوض", label_en: "Basin", required: false, numeric: false },
  { key: "basin_no", label_ar: "رقم الحوض", label_en: "Basin number", required: true, numeric: true, width: 3, in_key: true },
  { key: "hay_name", label_ar: "الحي", label_en: "Neighbourhood (hay)", required: false, numeric: false },
  { key: "hay_no", label_ar: "رقم الحي", label_en: "Neighbourhood number", required: false, numeric: true, width: 3, in_key: true, default: "000" },
  { key: "parcel_no", label_ar: "رقم القطعة", label_en: "Parcel number", required: true, numeric: true, width: 5, in_key: true },
  { key: "apartment", label_ar: "رقم الشقة / الوحدة", label_en: "Apartment / unit number", required: false, numeric: true },
];
const OLD_PARTS = [
  { key: "directorate", label_ar: "مديرية التسجيل", label_en: "Registration directorate", required: true, numeric: false },
  { key: "village", label_ar: "القرية", label_en: "Village", required: true, numeric: false },
  { key: "basin", label_ar: "الحوض", label_en: "Basin", required: true, numeric: false },
  { key: "parcel", label_ar: "رقم القطعة", label_en: "Parcel number", required: true, numeric: true },
  { key: "apartment", label_ar: "رقم الشقة", label_en: "Apartment number", required: false, numeric: true },
];

export async function up(knex: Knex): Promise<void> {
  await knex("address_fields")
    .where({ key: "jo_land_parcel" })
    .update({ parts: JSON.stringify(NEW_PARTS), group_parts: 1, strip_leading_zeros: false });

  await knex.schema.alterTable("property_identifiers", (t) => {
    t.jsonb("parts");
    t.boolean("needs_dls_numbers").notNullable().defaultTo(false);
  });
  // Saved before the DLS format: names only. Kept and flagged; the lister (or staff) re-enters them.
  await knex("property_identifiers").where({ scheme: "jo_land_parcel" }).update({ needs_dls_numbers: true });
  await knex.raw(
    `ALTER TABLE property_identifiers ADD CONSTRAINT property_identifiers_dls_key
       CHECK (scheme <> 'jo_land_parcel' OR needs_dls_numbers OR value_normalized ~ '^[0-9]{15}(/[0-9]+){0,1}$')`,
  );

  await knex.schema.createTable("property_identifier_dls_checks", (t) => {
    t.bigIncrements("id");
    t.integer("identifier_id").notNullable().references("id").inTable("property_identifiers").onDelete("CASCADE");
    t.integer("property_id").notNullable().references("id").inTable("properties").onDelete("CASCADE");
    /** The identifier's value when checked: a later change of the identifier makes the check stale. */
    t.text("value_normalized").notNullable();
    t.decimal("admin_price_per_sqm", 14, 3).notNullable();
    t.specificType("currency", "char(3)").notNullable();
    t.decimal("dls_area_sqm", 12, 2).notNullable();
    t.specificType("dls_point", "geography(Point,4326)").notNullable();
    t.text("note");
    t.integer("checked_by").notNullable().references("id").inTable("users").onDelete("RESTRICT");
    t.timestamp("checked_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.check("admin_price_per_sqm >= 0", [], "dls_checks_price");
    t.check("dls_area_sqm > 0", [], "dls_checks_area");
    t.index(["identifier_id", "checked_at"]);
    t.index(["property_id"]);
  });

  await knex.schema.alterTable("countries", (t) => {
    t.decimal("dls_area_tolerance_pct", 5, 2).notNullable().defaultTo(5);
    t.integer("dls_pin_distance_m").notNullable().defaultTo(150);
    t.integer("default_max_open_listings").notNullable().defaultTo(30);
  });
  await knex.raw("ALTER TABLE countries ADD CONSTRAINT countries_dls_area_tolerance CHECK (dls_area_tolerance_pct >= 0 AND dls_area_tolerance_pct <= 100)");
  await knex.raw("ALTER TABLE countries ADD CONSTRAINT countries_dls_pin_distance CHECK (dls_pin_distance_m >= 10 AND dls_pin_distance_m <= 5000)");
  await knex.raw("ALTER TABLE countries ADD CONSTRAINT countries_default_max_open CHECK (default_max_open_listings >= 1 AND default_max_open_listings <= 1000)");

  await knex.schema.createTable("listing_price_proposals", (t) => {
    t.increments("id");
    t.integer("property_id").notNullable().references("id").inTable("properties").onDelete("CASCADE");
    t.integer("proposed_by").notNullable().references("id").inTable("users").onDelete("RESTRICT");
    t.decimal("old_price", 14, 3).notNullable();
    t.decimal("proposed_price", 14, 3).notNullable();
    t.specificType("currency", "char(3)").notNullable();
    t.text("reason").notNullable();
    t.text("status").notNullable().defaultTo("pending");
    t.integer("decided_by").references("id").inTable("users").onDelete("RESTRICT");
    t.timestamp("decided_at", { useTz: true });
    t.timestamps(true, true);
    t.check("status IN ('pending', 'accepted', 'declined', 'superseded', 'withdrawn')", [], "listing_price_proposals_status");
    t.check("proposed_price > 0 AND old_price >= 0", [], "listing_price_proposals_prices");
    t.check("(status = 'pending') = (decided_at IS NULL)", [], "listing_price_proposals_decided");
  });
  // At most one open proposal per listing.
  await knex.raw("CREATE UNIQUE INDEX listing_price_proposals_one_pending ON listing_price_proposals (property_id) WHERE status = 'pending'");
  await knex.raw("CREATE TRIGGER listing_price_proposals_updated_at BEFORE UPDATE ON listing_price_proposals FOR EACH ROW EXECUTE FUNCTION set_updated_at()");
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTable("listing_price_proposals");
  for (const c of ["countries_dls_area_tolerance", "countries_dls_pin_distance", "countries_default_max_open"]) await knex.raw(`ALTER TABLE countries DROP CONSTRAINT ${c}`);
  await knex.schema.alterTable("countries", (t) => {
    t.dropColumn("dls_area_tolerance_pct");
    t.dropColumn("dls_pin_distance_m");
    t.dropColumn("default_max_open_listings");
  });
  await knex.schema.dropTable("property_identifier_dls_checks");
  await knex.raw("ALTER TABLE property_identifiers DROP CONSTRAINT property_identifiers_dls_key");
  // DLS-format values have no older equivalent: they are removed (the parts are kept nowhere else).
  await knex("property_identifiers").where({ scheme: "jo_land_parcel", needs_dls_numbers: false }).delete();
  await knex.schema.alterTable("property_identifiers", (t) => {
    t.dropColumn("parts");
    t.dropColumn("needs_dls_numbers");
  });
  await knex("address_fields")
    .where({ key: "jo_land_parcel" })
    .update({ parts: JSON.stringify(OLD_PARTS), group_parts: 4, strip_leading_zeros: true });
}
