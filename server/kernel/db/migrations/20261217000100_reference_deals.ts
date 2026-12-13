import type { Knex } from "knex";

/**
 * Milestone 12a, reference deals from partner real-estate offices (SPEC §28.9): owned by the intelligence module.
 * Everything here is staff-only; nothing is ever public. Names, phones or IDs of buyers and sellers are never stored.
 *
 * - **`partner_offices`:** the office (company_id when it is a registered company of 7c; `organization_id` comes with
 *   7h as its own migration). Its contact phone is encrypted. `sharing_consent_at` / `sharing_terms_version`: when it
 *   signed which version of the data-sharing terms printed on the form.
 * - **`market_transaction_batches`:** one paper form or Excel file. The §28.9 columns, plus `scan_content_type` (to
 *   serve the private scan), `created_by` / `created_at` / `updated_at` (who entered it; `submitted_by` is who sent it
 *   for approval — no self-approval is decided on it) and `reminded_at` (the 48 h reminder, once per submission).
 * - **`market_transactions`:** one row per deal, the §28.9 columns plus `parcel_hash` (keyed HMAC of the normalised
 *   village / basin / parcel, for the "same parcel" duplicate check: the encrypted value can't be compared),
 *   `created_by` and timestamps.
 * - **`market_transaction_form_seq`:** the printed form numbers (`TX-FORM-000045`); a form download takes the next one.
 * - **`market_transactions_approved`:** the one definition of the deals that may feed indicators (12b): approved, not
 *   rolled back, in an approved or partially approved batch.
 */

const PROPERTY_TYPES = [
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
const LAND_ZONINGS = ["residential_a", "residential_b", "residential_c", "residential_d", "commercial", "agricultural", "industrial", "other"];
const list = (values: readonly string[]) => values.map((v) => `'${v}'`).join(", ");

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable("partner_offices", (t) => {
    t.increments("id");
    t.specificType("country_code", "char(2)").notNullable().references("code").inTable("countries").onDelete("RESTRICT");
    t.text("name_ar").notNullable();
    t.text("name_en");
    t.integer("company_id").references("id").inTable("companies").onDelete("RESTRICT");
    t.integer("office_admin_area_id").notNullable().references("id").inTable("admin_areas").onDelete("RESTRICT");
    t.text("contact_phone_encrypted");
    t.timestamp("sharing_consent_at", { useTz: true });
    t.text("sharing_terms_version");
    t.integer("created_by").notNullable().references("id").inTable("users").onDelete("RESTRICT");
    t.timestamp("created_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.check("char_length(name_ar) BETWEEN 2 AND 120", [], "partner_offices_name_ar");
    t.check("name_en IS NULL OR char_length(name_en) BETWEEN 1 AND 120", [], "partner_offices_name_en");
    t.check("(sharing_consent_at IS NULL) = (sharing_terms_version IS NULL)", [], "partner_offices_consent_pair");
    t.index(["office_admin_area_id"]);
  });
  // One partner office per registered company.
  await knex.raw("CREATE UNIQUE INDEX partner_offices_company ON partner_offices (company_id) WHERE company_id IS NOT NULL");

  await knex.raw("CREATE SEQUENCE market_transaction_form_seq START 1");

  await knex.schema.createTable("market_transaction_batches", (t) => {
    t.increments("id");
    t.integer("office_id").notNullable().references("id").inTable("partner_offices").onDelete("RESTRICT");
    t.text("form_number").notNullable().unique();
    t.text("source").notNullable();
    t.date("period_from").notNullable();
    t.date("period_to").notNullable();
    t.text("scan_storage_key");
    t.text("scan_content_type");
    t.text("status").notNullable().defaultTo("draft");
    t.text("note");
    t.integer("created_by").notNullable().references("id").inTable("users").onDelete("RESTRICT");
    t.timestamp("created_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp("updated_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer("submitted_by").references("id").inTable("users").onDelete("RESTRICT");
    t.timestamp("submitted_at", { useTz: true });
    t.integer("decided_by").references("id").inTable("users").onDelete("RESTRICT");
    t.timestamp("decided_at", { useTz: true });
    t.timestamp("reminded_at", { useTz: true });
    t.check("form_number ~ '^TX-FORM-[0-9]{6,}$'", [], "market_transaction_batches_form_number");
    t.check("source IN ('form', 'excel')", [], "market_transaction_batches_source");
    t.check("status IN ('draft', 'awaiting_approval', 'returned', 'approved', 'partially_approved', 'rolled_back')", [], "market_transaction_batches_status");
    t.check("period_from <= period_to", [], "market_transaction_batches_period");
    t.check("(scan_storage_key IS NULL) = (scan_content_type IS NULL)", [], "market_transaction_batches_scan_pair");
    t.check("scan_content_type IS NULL OR scan_content_type IN ('image/webp', 'application/pdf')", [], "market_transaction_batches_scan_type");
    t.check("(submitted_by IS NULL) = (submitted_at IS NULL)", [], "market_transaction_batches_submitted_pair");
    t.check("(decided_by IS NULL) = (decided_at IS NULL)", [], "market_transaction_batches_decided_pair");
    t.check("status = 'draft' OR submitted_at IS NOT NULL", [], "market_transaction_batches_submitted");
    t.check("status NOT IN ('approved', 'partially_approved', 'rolled_back') OR decided_at IS NOT NULL", [], "market_transaction_batches_decided");
    // No self-approval (SPEC §28.9): whoever submitted never decides.
    t.check("decided_by IS NULL OR decided_by <> submitted_by", [], "market_transaction_batches_no_self_approval");
    t.check("note IS NULL OR char_length(note) <= 500", [], "market_transaction_batches_note");
    t.index(["office_id"]);
    t.index(["status", "submitted_at"]);
  });

  await knex.schema.createTable("market_transactions", (t) => {
    t.bigIncrements("id");
    t.text("source").notNullable().defaultTo("office_survey");
    t.integer("office_id").references("id").inTable("partner_offices").onDelete("RESTRICT");
    t.integer("batch_id").references("id").inTable("market_transaction_batches").onDelete("RESTRICT");
    t.text("form_number");
    t.text("deal_type").notNullable();
    t.date("deal_date").notNullable();
    t.text("property_type").notNullable();
    t.integer("governorate_id").notNullable().references("id").inTable("admin_areas").onDelete("RESTRICT");
    t.integer("city_id").references("id").inTable("admin_areas").onDelete("RESTRICT");
    t.integer("admin_area_id").notNullable().references("id").inTable("admin_areas").onDelete("RESTRICT");
    t.decimal("final_price", 14, 3).notNullable();
    t.decimal("asking_price", 14, 3);
    t.specificType("currency", "char(3)").notNullable();
    t.decimal("area_sqm", 12, 2);
    t.decimal("land_area_sqm", 12, 2);
    t.text("land_zoning");
    t.smallint("bedrooms");
    t.smallint("bathrooms");
    t.smallint("floor_number");
    t.smallint("building_age_years");
    t.text("finishing");
    t.text("furnished");
    t.integer("days_on_market");
    t.text("payment_method").notNullable().defaultTo("unknown");
    t.text("buyer_category").notNullable().defaultTo("unknown");
    t.text("evidence_type").notNullable();
    t.text("parcel_encrypted");
    t.text("parcel_hash");
    t.text("notes");
    t.text("verification_status").notNullable().defaultTo("unverified");
    t.text("approval_status").notNullable().defaultTo("pending");
    t.text("rejection_reason");
    t.bigInteger("duplicate_of").references("id").inTable("market_transactions").onDelete("SET NULL");
    t.boolean("is_outlier").notNullable().defaultTo(false);
    t.timestamp("rolled_back_at", { useTz: true });
    t.integer("created_by").references("id").inTable("users").onDelete("RESTRICT");
    t.timestamp("created_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp("updated_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.check("source IN ('office_survey', 'platform_deal', 'dls')", [], "market_transactions_source");
    // An office survey deal always belongs to an office and a batch; the other sources come later.
    t.check("source <> 'office_survey' OR (office_id IS NOT NULL AND batch_id IS NOT NULL AND form_number IS NOT NULL)", [], "market_transactions_office_survey");
    t.check("deal_type IN ('sale', 'annual_lease', 'investment_lease')", [], "market_transactions_deal_type");
    t.check(`property_type IN (${list(PROPERTY_TYPES)})`, [], "market_transactions_property_type");
    t.check(`land_zoning IS NULL OR land_zoning IN (${list(LAND_ZONINGS)})`, [], "market_transactions_land_zoning");
    t.check("finishing IS NULL OR finishing IN ('super_deluxe', 'deluxe', 'standard', 'unfinished')", [], "market_transactions_finishing");
    t.check("furnished IS NULL OR furnished IN ('yes', 'no', 'partial')", [], "market_transactions_furnished");
    t.check("payment_method IN ('cash', 'bank_finance', 'owner_instalments', 'mixed', 'unknown')", [], "market_transactions_payment_method");
    t.check("buyer_category IN ('jordanian_resident', 'jordanian_abroad', 'gulf', 'other_nationality', 'company', 'unknown')", [], "market_transactions_buyer_category");
    t.check("evidence_type IN ('sale_contract_or_title_deed', 'lease_contract', 'commission_invoice', 'office_records_only')", [], "market_transactions_evidence_type");
    t.check("verification_status IN ('unverified', 'evidence_seen', 'dls_matched', 'rejected')", [], "market_transactions_verification");
    t.check("approval_status IN ('pending', 'approved', 'rejected')", [], "market_transactions_approval");
    t.check("(approval_status = 'rejected') = (rejection_reason IS NOT NULL)", [], "market_transactions_rejection_reason");
    t.check("final_price > 0 AND (asking_price IS NULL OR asking_price > 0)", [], "market_transactions_prices");
    t.check("(area_sqm IS NULL OR area_sqm > 0) AND (land_area_sqm IS NULL OR land_area_sqm > 0)", [], "market_transactions_sizes");
    t.check("currency ~ '^[A-Z]{3}$'", [], "market_transactions_currency");
    t.check("(parcel_encrypted IS NULL) = (parcel_hash IS NULL)", [], "market_transactions_parcel_pair");
    t.check("duplicate_of IS NULL OR duplicate_of <> id", [], "market_transactions_not_own_duplicate");
    t.check("notes IS NULL OR char_length(notes) <= 500", [], "market_transactions_notes");
    t.check("days_on_market IS NULL OR days_on_market >= 0", [], "market_transactions_days");
    t.index(["batch_id"]);
    t.index(["admin_area_id", "property_type", "deal_type"]);
    t.index(["parcel_hash"]);
  });

  await knex.raw(`
    CREATE VIEW market_transactions_approved AS
    SELECT t.* FROM market_transactions t
      LEFT JOIN market_transaction_batches b ON b.id = t.batch_id
     WHERE t.approval_status = 'approved'
       AND t.rolled_back_at IS NULL
       AND (t.batch_id IS NULL OR b.status IN ('approved', 'partially_approved'))`);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw("DROP VIEW IF EXISTS market_transactions_approved");
  await knex.schema.dropTableIfExists("market_transactions");
  await knex.schema.dropTableIfExists("market_transaction_batches");
  await knex.raw("DROP SEQUENCE IF EXISTS market_transaction_form_seq");
  await knex.schema.dropTableIfExists("partner_offices");
}
