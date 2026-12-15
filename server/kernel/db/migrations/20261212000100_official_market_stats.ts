import type { Knex } from "knex";

/**
 * Official market statistics (SPEC §40.15; owned by the intelligence module, migrations stay in the kernel's folder).
 *
 * - `official_sources`: the registry of where the numbers come from (the columns of docs/intelligence/seed/source_registry.csv)
 *   plus the ingestion state (`last_checked_at`, `last_success_at`, `last_error`).
 * - `official_market_stats`: one row per number with its full origin. Aggregates only (tier T3, enforced by a CHECK): never
 *   a unit price. Rows arrive `pending` and become `active` only when a super_admin approves them; a higher-precedence
 *   active row marks the others `superseded` (precedence is in the service, `official/precedence.ts`). At most ONE active
 *   row per series (the unique key without `source_kind`), enforced by a partial unique index. A wrong active row is
 *   `retired` by a super_admin with a reason (and can then be corrected by a re-import). Every status change is written to
 *   `status_history` (entity type `official_stat`). `source_code` must be a registered source (FK).
 * - `official_source_files`: the original files a fetcher downloaded (private, encrypted; only the hash and the key here).
 *
 * Staff only. Nothing reads these tables for a public page or an engine yet (12b reads `active` rows as priors).
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable("official_sources", (t) => {
    t.text("source_code").primary();
    t.text("publisher").notNullable();
    t.text("country_code").notNullable(); // "ALL" for global open datasets
    t.text("dataset").notNullable();
    t.text("frequency").notNullable();
    t.text("primary_url_or_pattern").notNullable().defaultTo("");
    t.text("format").notNullable().defaultTo("");
    t.text("fetch_method").notNullable().defaultTo("");
    t.text("parser").notNullable().defaultTo("");
    t.integer("expected_lag_days").notNullable().defaultTo(30);
    t.boolean("review_required").notNullable().defaultTo(true);
    t.text("tier").notNullable().defaultTo("");
    t.text("license_note").notNullable().defaultTo("");
    t.text("status").notNullable();
    t.timestamp("last_checked_at", { useTz: true }).nullable();
    t.timestamp("last_success_at", { useTz: true }).nullable();
    t.text("last_error").nullable();
    t.timestamp("created_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp("updated_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.check("expected_lag_days >= 0", [], "official_sources_lag");
    t.check("frequency IN ('daily','weekly','monthly','quarterly','yearly')", [], "official_sources_frequency");
  });

  await knex.schema.createTable("official_market_stats", (t) => {
    t.bigIncrements("id");
    t.text("country_code").notNullable();
    t.text("source_code").notNullable().references("source_code").inTable("official_sources").onDelete("RESTRICT");
    t.text("publisher").notNullable();
    t.text("source_url").notNullable();
    t.text("source_kind").notNullable();
    t.text("metric_code").notNullable();
    t.text("metric_ar").notNullable();
    t.text("metric_en").notNullable();
    t.text("geography_level").notNullable();
    t.text("geography").notNullable();
    t.text("property_type").notNullable().defaultTo("all");
    t.text("period_type").notNullable();
    t.date("period_start").notNullable();
    t.date("period_end").notNullable();
    t.specificType("value", "numeric(18,6)").nullable();
    t.text("unit").notNullable();
    t.specificType("change_pct", "numeric(12,4)").nullable();
    t.text("change_vs").nullable();
    t.text("derivation").notNullable().defaultTo("reported");
    t.text("derivation_note").nullable();
    t.text("verification_tier").notNullable();
    t.text("verification_note").nullable();
    t.date("published_at").nullable();
    t.timestamp("collected_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.text("status").notNullable().defaultTo("pending");
    t.integer("approved_by").nullable().references("id").inTable("users").onDelete("SET NULL");
    t.timestamp("approved_at", { useTz: true }).nullable();
    t.text("status_reason").nullable();
    t.bigInteger("source_file_id").nullable();
    t.timestamp("created_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.check("source_kind IN ('official_pdf','official_api','official_site','secondary_press','aggregator','manual')", [], "official_stats_source_kind");
    t.check("period_type IN ('month','months','quarter','ytd','year','stock')", [], "official_stats_period_type");
    t.check("derivation IN ('reported','derived')", [], "official_stats_derivation");
    // Official aggregates are tier T3 only: a T1/T2/T5 tag here would let an aggregate pass the valuation-input guard.
    t.check("verification_tier = 'T3'", [], "official_stats_tier");
    t.check("status IN ('pending','active','superseded','rejected','retired')", [], "official_stats_status");
    t.check("period_end >= period_start", [], "official_stats_period");
    t.check("derivation = 'reported' OR coalesce(btrim(derivation_note), '') <> ''", [], "official_stats_derived_note");
    t.check("metric_code ~ '^[a-z0-9_]+$'", [], "official_stats_metric_code");
    t.unique(
      ["country_code", "source_code", "metric_code", "geography", "property_type", "period_type", "period_start", "period_end", "source_kind"],
      { indexName: "official_market_stats_key" },
    );
    t.index(["status", "created_at"]);
    t.index(["country_code", "metric_code", "period_start"]);
  });
  // One active value per series (the unique key without source_kind). The approval also takes an advisory lock per series,
  // so a concurrent second approval waits and is then stored `superseded` instead of failing on this index.
  await knex.raw(
    `CREATE UNIQUE INDEX official_market_stats_one_active ON official_market_stats
       (country_code, source_code, metric_code, geography, property_type, period_type, period_start, period_end)
       WHERE status = 'active'`,
  );

  await knex.schema.createTable("official_source_files", (t) => {
    t.bigIncrements("id");
    t.text("source_code").notNullable().references("source_code").inTable("official_sources").onDelete("RESTRICT");
    t.text("url").notNullable();
    t.specificType("sha256", "char(64)").notNullable();
    t.text("storage_key").notNullable(); // PrivateStorage key (encrypted at rest); never served by a URL
    t.integer("size_bytes").notNullable();
    t.timestamp("fetched_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.unique(["source_code", "sha256"]);
  });
  await knex.schema.alterTable("official_market_stats", (t) => {
    t.foreign("source_file_id").references("id").inTable("official_source_files").onDelete("SET NULL");
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists("official_market_stats");
  await knex.schema.dropTableIfExists("official_source_files");
  await knex.schema.dropTableIfExists("official_sources");
}
