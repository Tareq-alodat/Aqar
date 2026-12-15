import type { Knex } from "knex";

/**
 * Listing intake, phase 1 (SPEC §7 "Intake facts", appendix §37.3a): the facts a lister states on the manual-entry wizard.
 * Every field is nullable ("not stated") except `registration_fee_exempt`; the submit-time rules
 * (a shared ownership needs its fraction and co-owner count, a payment plan needs all its required parts)
 * live in `app/modules/listings/schemas/intake.ts`. The DB checks the value lists and the shapes.
 *
 * - `properties`: ownership (full / shared + fraction + co-owner count), the basis of each area value
 *   (`area_basis` for `area_sqm`, `land_area_basis` for `land_area_sqm`: the two areas stay separate numbers),
 *   construction status and expected delivery, the asking-price state (`reduced` is read against
 *   `price_history`, never a second "old price" column), registration-fee exemption, and `lister_type`
 *   (operational only: never a ranking or pricing input, SPEC §40 neutrality).
 * - `listing_payment_plans` (1:1, optional): down payment, monthly instalment, months, balance due at delivery.
 * - `listing_finishes` (1:1, optional): fit-out facts. Furnishing reuses `properties.furnished` (it already
 *   drives the short-term rent rule, SPEC §4.1), so there is no second furnishing column.
 *
 * No field here carries a price weight yet (SPEC §37.3a): forward documentation only.
 */

const list = (values: readonly string[]) => values.map((v) => `'${v}'`).join(", ");

const OWNERSHIP = ["full", "shared"];
const AREA_BASIS = ["registered_title", "computed_estimate"];
const CONSTRUCTION = ["ready", "under_construction"];
const PRICE_STATES = ["fixed", "negotiable", "slightly_negotiable", "reduced"];
const LISTER_TYPES = ["developer", "owner", "broker"];
const MIXER_ORIGINS = ["local", "imported"];
const DOOR_TYPES = ["standard", "reinforced_turkish", "other"];

export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable("properties", (t) => {
    t.text("ownership_status");
    t.integer("shared_fraction_numerator");
    t.integer("shared_fraction_denominator");
    t.integer("shared_co_owners_count");
    t.text("area_basis");
    t.text("land_area_basis");
    t.text("construction_status");
    t.date("expected_delivery_date");
    t.text("price_state");
    t.boolean("registration_fee_exempt").notNullable().defaultTo(false);
    t.text("lister_type");
  });
  const checks: Array<[string, string]> = [
    ["properties_ownership_status_check", `ownership_status IN (${list(OWNERSHIP)})`],
    // Shared-ownership details only on a shared listing; a draft may hold them incomplete (both fraction parts or neither).
    [
      "properties_shared_ownership_shape",
      `(ownership_status = 'shared' OR (shared_fraction_numerator IS NULL AND shared_fraction_denominator IS NULL AND shared_co_owners_count IS NULL))
       AND (shared_fraction_numerator IS NULL) = (shared_fraction_denominator IS NULL)
       AND (shared_fraction_numerator IS NULL OR (shared_fraction_numerator >= 1 AND shared_fraction_numerator < shared_fraction_denominator AND shared_fraction_denominator <= 100000))
       AND (shared_co_owners_count IS NULL OR shared_co_owners_count BETWEEN 2 AND 1000)`,
    ],
    ["properties_area_basis_check", `area_basis IN (${list(AREA_BASIS)})`],
    ["properties_land_area_basis_check", `land_area_basis IN (${list(AREA_BASIS)})`],
    ["properties_construction_status_check", `construction_status IN (${list(CONSTRUCTION)})`],
    ["properties_expected_delivery_shape", "expected_delivery_date IS NULL OR construction_status = 'under_construction'"],
    ["properties_price_state_check", `price_state IN (${list(PRICE_STATES)})`],
    ["properties_lister_type_check", `lister_type IN (${list(LISTER_TYPES)})`],
  ];
  for (const [name, sql] of checks) await knex.raw(`ALTER TABLE properties ADD CONSTRAINT ${name} CHECK (${sql})`);

  await knex.schema.createTable("listing_payment_plans", (t) => {
    t.integer("property_id").primary().references("id").inTable("properties").onDelete("CASCADE");
    // Money (CLAUDE.md rule 5): numeric(14,3) in the listing's own currency (from its country, never from input).
    t.decimal("down_payment", 14, 3);
    t.decimal("monthly_installment", 14, 3);
    t.integer("installment_months");
    t.decimal("delivery_linked_balance_pct", 5, 2);
    t.timestamp("updated_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw(`ALTER TABLE listing_payment_plans ADD CONSTRAINT listing_payment_plans_shape CHECK (
    (down_payment IS NULL OR down_payment >= 0)
    AND (monthly_installment IS NULL OR monthly_installment >= 0)
    AND (installment_months IS NULL OR installment_months BETWEEN 1 AND 600)
    AND (delivery_linked_balance_pct IS NULL OR delivery_linked_balance_pct BETWEEN 0 AND 100))`);

  await knex.schema.createTable("listing_finishes", (t) => {
    t.integer("property_id").primary().references("id").inTable("properties").onDelete("CASCADE");
    t.text("fixture_brand");
    t.text("mixer_origin");
    t.text("security_door_type");
    t.text("furniture_brand");
    t.boolean("furniture_has_warranty");
    // One rolled-up 1–5 score; per-room details (AC, tank sizes) stay free text in `finishes_notes` for now.
    t.smallint("home_systems_quality_index");
    t.text("finishes_notes");
    t.timestamp("updated_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.raw(`ALTER TABLE listing_finishes ADD CONSTRAINT listing_finishes_shape CHECK (
    (mixer_origin IS NULL OR mixer_origin IN (${list(MIXER_ORIGINS)}))
    AND (security_door_type IS NULL OR security_door_type IN (${list(DOOR_TYPES)}))
    AND (home_systems_quality_index IS NULL OR home_systems_quality_index BETWEEN 1 AND 5)
    AND (fixture_brand IS NULL OR char_length(fixture_brand) <= 80)
    AND (furniture_brand IS NULL OR char_length(furniture_brand) <= 80)
    AND (finishes_notes IS NULL OR char_length(finishes_notes) <= 2000))`);
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTable("listing_finishes");
  await knex.schema.dropTable("listing_payment_plans");
  for (const c of [
    "properties_ownership_status_check",
    "properties_shared_ownership_shape",
    "properties_area_basis_check",
    "properties_land_area_basis_check",
    "properties_construction_status_check",
    "properties_expected_delivery_shape",
    "properties_price_state_check",
    "properties_lister_type_check",
  ]) {
    await knex.raw(`ALTER TABLE properties DROP CONSTRAINT ${c}`);
  }
  await knex.schema.alterTable("properties", (t) => {
    t.dropColumns(
      "ownership_status",
      "shared_fraction_numerator",
      "shared_fraction_denominator",
      "shared_co_owners_count",
      "area_basis",
      "land_area_basis",
      "construction_status",
      "expected_delivery_date",
      "price_state",
      "registration_fee_exempt",
      "lister_type",
    );
  });
}
