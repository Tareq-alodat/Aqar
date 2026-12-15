import type { Knex } from "knex";

/**
 * Milestone 7g, administration (SPEC §2.1, §4.1, §9):
 *
 * - **`countries.iso_numeric`:** the ISO 3166-1 numeric code (Jordan 400). `audit_log.entity_id` and
 *   `status_history.entity_id` are numbers, so a country's entries use it (entity type `country`).
 * - **`countries.sales_tax_rate`:** the general sales-tax rate added to commissions and subscriptions when the company
 *   is registered there (SPEC §19.2, §19.6; Jordan 16 %). A country setting, separate from the legal record's
 *   `sales_tax_registered`; readiness item 3 checks both.
 * - **`countries.tenure_options`:** which tenure values the country offers (SPEC §4.1; edited with the address fields).
 * - **Legal settings per country** (`country_legal_settings`, owned by the kernel with `countries`) and their
 *   append-only history (`country_legal_settings_history`: the full record, who, when and the reason).
 *   Jordan's record is copied **once** from the `COMPANY_*` environment variables that held it until now; from here
 *   the code reads only the database. Empty variables leave the fields empty (development).
 * - **Tenure and service charge** on `properties` (SPEC §4.1): optional, public, text-free. The service charge is a
 *   description of a cost in the listing's currency, never part of the price.
 */

const ISO_NUMERIC: Record<string, number> = { JO: 400, SA: 682, KW: 414, AE: 784 };
const TENURES = ["freehold", "leasehold", "usufruct", "other"] as const;
const list = (values: readonly string[]) => values.map((v) => `'${v}'`).join(", ");

const LEGAL_COLUMNS = (t: Knex.CreateTableBuilder) => {
  t.text("legal_name_ar");
  t.text("legal_name_en");
  t.text("cr_number");
  t.text("tax_number");
  t.boolean("sales_tax_registered");
  // Jordan: the DLS real-estate office licence.
  t.text("real_estate_license_number");
  // The country's own required items (keys listed per country in code: app/kernel/shared/companyLegal.ts).
  t.jsonb("extra").notNullable().defaultTo("{}");
};

const env = (name: string): string | null => {
  const v = process.env[name]?.trim();
  return v ? v : null;
};

export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable("countries", (t) => {
    t.smallint("iso_numeric");
    t.decimal("sales_tax_rate", 5, 4);
    t.specificType("tenure_options", "text[]").notNullable().defaultTo(knex.raw(`ARRAY[${list(TENURES)}]::text[]`));
  });
  for (const [code, n] of Object.entries(ISO_NUMERIC)) await knex("countries").where({ code }).update({ iso_numeric: n });
  // Jordan's general sales tax (16 %); the other countries' rates are set before their activation.
  await knex("countries").where({ code: "JO" }).update({ sales_tax_rate: 0.16 });
  await knex.raw("ALTER TABLE countries ADD CONSTRAINT countries_sales_tax_rate CHECK (sales_tax_rate IS NULL OR (sales_tax_rate >= 0 AND sales_tax_rate < 1))");
  // A country added later by hand must carry its code: the column is required from here.
  await knex.raw("ALTER TABLE countries ALTER COLUMN iso_numeric SET NOT NULL");
  await knex.raw("ALTER TABLE countries ADD CONSTRAINT countries_iso_numeric_unique UNIQUE (iso_numeric)");
  await knex.raw("ALTER TABLE countries ADD CONSTRAINT countries_iso_numeric_range CHECK (iso_numeric BETWEEN 1 AND 999)");
  await knex.raw(`ALTER TABLE countries ADD CONSTRAINT countries_tenure_options CHECK (tenure_options <@ ARRAY[${list(TENURES)}]::text[])`);

  await knex.schema.createTable("country_legal_settings", (t) => {
    t.specificType("country_code", "char(2)").primary().references("code").inTable("countries").onDelete("RESTRICT");
    LEGAL_COLUMNS(t);
    t.integer("updated_by").references("id").inTable("users").onDelete("SET NULL");
    t.timestamp("updated_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.check("jsonb_typeof(extra) = 'object'", [], "country_legal_settings_extra");
  });

  await knex.schema.createTable("country_legal_settings_history", (t) => {
    t.bigIncrements("id");
    t.specificType("country_code", "char(2)").notNullable().references("code").inTable("countries").onDelete("RESTRICT");
    LEGAL_COLUMNS(t);
    // RESTRICT, not SET NULL: a cascade would UPDATE an append-only row. Null = the one-time copy from the environment.
    t.integer("changed_by").references("id").inTable("users").onDelete("RESTRICT");
    t.text("reason").notNullable();
    t.timestamp("changed_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(["country_code", "changed_at"]);
  });
  await knex.raw("CREATE TRIGGER country_legal_settings_history_no_change BEFORE UPDATE OR DELETE ON country_legal_settings_history FOR EACH ROW EXECUTE FUNCTION aqar_append_only()");
  await knex.raw("CREATE TRIGGER country_legal_settings_history_no_truncate BEFORE TRUNCATE ON country_legal_settings_history FOR EACH STATEMENT EXECUTE FUNCTION aqar_append_only()");

  // Jordan: today's COMPANY_* values, copied once (SPEC §2.1). Nothing reads these variables after this.
  if (await knex("countries").where({ code: "JO" }).first("code")) {
    const salesTax = env("COMPANY_SALES_TAX_REGISTERED");
    const record = {
      legal_name_ar: env("COMPANY_LEGAL_NAME_AR"),
      legal_name_en: env("COMPANY_LEGAL_NAME_EN"),
      cr_number: env("COMPANY_CR_NUMBER"),
      tax_number: env("COMPANY_TAX_NUMBER"),
      sales_tax_registered: salesTax === "true" ? true : salesTax === "false" ? false : null,
      real_estate_license_number: env("COMPANY_DLS_LICENSE_NUMBER"),
      extra: JSON.stringify({}),
    };
    await knex("country_legal_settings").insert({ country_code: "JO", ...record });
    await knex("country_legal_settings_history").insert({ country_code: "JO", ...record, changed_by: null, reason: "Copied once from the COMPANY_* environment variables (milestone 7g)." });
  }

  await knex.schema.alterTable("properties", (t) => {
    t.text("tenure");
    t.smallint("lease_years_remaining");
    t.decimal("service_charge", 14, 3);
    t.text("service_charge_period");
    t.check(`tenure IS NULL OR tenure IN (${list(TENURES)})`, [], "properties_tenure");
    t.check("lease_years_remaining IS NULL OR (lease_years_remaining BETWEEN 1 AND 999 AND tenure IN ('leasehold', 'usufruct'))", [], "properties_lease_years");
    t.check("service_charge IS NULL OR service_charge >= 0", [], "properties_service_charge");
    t.check("service_charge_period IS NULL OR service_charge_period IN ('monthly', 'yearly')", [], "properties_service_charge_period");
    t.check("(service_charge IS NULL) = (service_charge_period IS NULL)", [], "properties_service_charge_pair");
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable("properties", (t) => {
    t.dropChecks(["properties_tenure", "properties_lease_years", "properties_service_charge", "properties_service_charge_period", "properties_service_charge_pair"]);
    t.dropColumns("tenure", "lease_years_remaining", "service_charge", "service_charge_period");
  });
  await knex.schema.dropTable("country_legal_settings_history");
  await knex.schema.dropTable("country_legal_settings");
  await knex.raw("ALTER TABLE countries DROP CONSTRAINT countries_tenure_options");
  await knex.raw("ALTER TABLE countries DROP CONSTRAINT IF EXISTS countries_sales_tax_rate");
  await knex.raw("ALTER TABLE countries DROP CONSTRAINT countries_iso_numeric_range");
  await knex.raw("ALTER TABLE countries DROP CONSTRAINT countries_iso_numeric_unique");
  await knex.schema.alterTable("countries", (t) => {
    t.dropColumns("iso_numeric", "tenure_options");
  });
  await knex.raw("ALTER TABLE countries DROP COLUMN IF EXISTS sales_tax_rate");
}
