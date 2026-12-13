import type { Knex } from "knex";

/**
 * Listing assistant, listing intake phase 2 (SPEC §37.3, §37.3a): free-text extraction in the submit wizard.
 *
 * - `properties.assistant_filled`: the fields the lister confirmed from the assistant, with the value confirmed
 *   (`{ "bedrooms": 3, "priceState": "negotiable" }`). The wizard marks a field "assistant filled" only while it
 *   still holds that value (SPEC §7), so a later manual edit clears the mark without another write.
 * - `listing_assistant_runs`: one row per extraction, for the per-lister daily limit and the monthly cost cap
 *   (SPEC §37 common rules; §11 fair-use limits live in the database so a restart does not reset them). The
 *   pasted text and the extracted values are never stored, only counts, token usage and cost.
 */

const OUTCOMES = ["pending", "ok", "invalid", "refused", "error"];

export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable("properties", (t) => {
    t.jsonb("assistant_filled").notNullable().defaultTo("{}");
  });
  await knex.raw(`ALTER TABLE properties ADD CONSTRAINT properties_assistant_filled_shape CHECK (jsonb_typeof(assistant_filled) = 'object')`);

  await knex.schema.createTable("listing_assistant_runs", (t) => {
    t.bigIncrements("id");
    t.integer("user_id").notNullable().references("id").inTable("users").onDelete("CASCADE");
    t.integer("property_id").references("id").inTable("properties").onDelete("SET NULL");
    t.timestamp("created_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.text("provider").notNullable();
    t.text("model").notNullable();
    t.text("outcome").notNullable().defaultTo("pending");
    t.integer("input_tokens").notNullable().defaultTo(0);
    t.integer("output_tokens").notNullable().defaultTo(0);
    t.integer("cache_read_tokens").notNullable().defaultTo(0);
    t.integer("cache_write_tokens").notNullable().defaultTo(0);
    t.decimal("cost_usd", 12, 6).notNullable().defaultTo(0);
    t.smallint("proposed_count").notNullable().defaultTo(0);
    t.smallint("dropped_count").notNullable().defaultTo(0);
    t.index(["user_id", "created_at"]);
    t.index(["created_at"]);
  });
  await knex.raw(`ALTER TABLE listing_assistant_runs ADD CONSTRAINT listing_assistant_runs_shape CHECK (
    outcome IN (${OUTCOMES.map((o) => `'${o}'`).join(", ")})
    AND provider IN ('anthropic', 'mock')
    AND input_tokens >= 0 AND output_tokens >= 0 AND cache_read_tokens >= 0 AND cache_write_tokens >= 0
    AND cost_usd >= 0 AND proposed_count >= 0 AND dropped_count >= 0)`);
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTable("listing_assistant_runs");
  await knex.raw("ALTER TABLE properties DROP CONSTRAINT properties_assistant_filled_shape");
  await knex.schema.alterTable("properties", (t) => {
    t.dropColumn("assistant_filled");
  });
}
