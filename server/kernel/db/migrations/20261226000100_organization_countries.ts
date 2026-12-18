import type { Knex } from "knex";

/**
 * An office's extra approved countries (SPEC §3.1, §7; owner decisions 2026-12-18). Additive only: one new table,
 * nothing existing changes and no data is rewritten.
 *
 * An organization's countries are its office area's country plus the rows here, which only the super_admin adds or
 * removes (with a reason, audited). Its listings are created in those countries: with one, members are never asked;
 * with several, the member picks one of them for each listing. An organization with neither has no country, and
 * its members cannot start a listing until staff set one.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable("organization_countries", (t) => {
    t.increments("id");
    t.integer("organization_id").notNullable().references("id").inTable("organizations").onDelete("RESTRICT");
    t.specificType("country_code", "char(2)").notNullable().references("code").inTable("countries").onDelete("RESTRICT");
    t.integer("added_by").references("id").inTable("users").onDelete("SET NULL");
    t.timestamp("added_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.text("reason").notNullable();
    t.check("length(btrim(reason)) > 0", [], "organization_countries_reason");
    t.unique(["organization_id", "country_code"]);
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTable("organization_countries");
}
