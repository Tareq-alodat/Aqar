import type { Knex } from "knex";

/**
 * Milestone 7f-flags, feature flags (SPEC §32.1): the values the super_admin sets over the code defaults of the
 * registry (`app/kernel/shared/featureFlags.ts`). Owned by the kernel.
 *
 * - One row per (key, level, level_value); `level_value` is null for `global`, else the environment name, the country
 *   code, the group key (`role:supervisor`) or the user id as text.
 * - `enabled` null: the row carries only the kill switch (`kill_switch` true), so clearing the kill switch never
 *   leaves a value behind that the admin did not set.
 * - Keys are not checked against a list here: the registry is in code, and the service refuses an unknown key.
 * - Every change is audited (`feature_flag_changed`, before/after, reason); the table itself keeps only the current
 *   value, its reason and who set it.
 */

const LEVELS = ["global", "environment", "country", "user_group", "user"] as const;
const list = (values: readonly string[]) => values.map((v) => `'${v}'`).join(", ");

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable("feature_flags", (t) => {
    t.increments("id");
    t.text("key").notNullable();
    t.text("level").notNullable();
    t.text("level_value");
    t.boolean("enabled");
    t.boolean("kill_switch").notNullable().defaultTo(false);
    t.text("reason").notNullable();
    t.integer("updated_by").notNullable().references("id").inTable("users").onDelete("RESTRICT");
    t.timestamp("updated_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.check(`level IN (${list(LEVELS)})`, [], "feature_flags_level");
    t.check("key ~ '^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)*$' AND char_length(key) <= 80", [], "feature_flags_key_format");
    // Global has no value; every other level has one.
    t.check("(level = 'global') = (level_value IS NULL)", [], "feature_flags_level_value");
    t.check("level_value IS NULL OR char_length(level_value) BETWEEN 1 AND 40", [], "feature_flags_level_value_length");
    t.check("level <> 'user' OR level_value ~ '^[1-9][0-9]{0,9}$'", [], "feature_flags_user_id");
    // The kill switch belongs to the flag, so it sits on the global row only; a row says something.
    t.check("NOT kill_switch OR level = 'global'", [], "feature_flags_kill_switch_global");
    t.check("enabled IS NOT NULL OR kill_switch", [], "feature_flags_has_value");
    t.check("char_length(reason) BETWEEN 1 AND 500", [], "feature_flags_reason_length");
  });
  // NULLS NOT DISTINCT: one global row per key (PostgreSQL 15+).
  await knex.raw("CREATE UNIQUE INDEX feature_flags_target ON feature_flags (key, level, level_value) NULLS NOT DISTINCT");
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists("feature_flags");
}
