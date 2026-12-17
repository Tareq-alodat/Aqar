import type { Knex } from "knex";

/**
 * Milestone 7h follow-up (SPEC §3.1, §28.9): 12a's `partner_offices.company_id` follows `companies` → `organizations`
 * and becomes `organization_id`, with its foreign key and partial unique index (one partner office per registered
 * organization). Same values; the foreign key already points at `organizations` since the table was renamed.
 */

export async function up(knex: Knex): Promise<void> {
  await knex.raw("ALTER TABLE partner_offices RENAME COLUMN company_id TO organization_id");
  await knex.raw("ALTER TABLE partner_offices RENAME CONSTRAINT partner_offices_company_id_foreign TO partner_offices_organization_id_foreign");
  await knex.raw("ALTER INDEX partner_offices_company RENAME TO partner_offices_organization");
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw("ALTER INDEX partner_offices_organization RENAME TO partner_offices_company");
  await knex.raw("ALTER TABLE partner_offices RENAME CONSTRAINT partner_offices_organization_id_foreign TO partner_offices_company_id_foreign");
  await knex.raw("ALTER TABLE partner_offices RENAME COLUMN organization_id TO company_id");
}
