import type { Knex } from "knex";

/**
 * Milestone 7h — organizations with multiple users (SPEC §3.1, flat model approved 2026-12-13).
 *
 * - **`companies` becomes `organizations`:** same rows, ids, licence columns, indexes and trigger (renamed). `kind`
 *   becomes `company | office | broker`: `individual` (an agent's own office) becomes `office`; `broker` comes
 *   with milestone 10b.
 * - **`organization_members`:** one row per membership, **no role** (every member has the same rights). Added and
 *   removed only by staff (`added_by`, `removed_by` + `removal_reason`). A user has at most one active membership
 *   (partial unique index). There are no invitations and no owner.
 * - **Backfill:** every agent with a company becomes an active member of it (`joined_at`: the approval of their
 *   registration, else the account's creation; `added_by`: the reviewer who approved it, else null).
 * - **`properties.organization_id`:** the lister organization (null for private owners). Existing agent listings
 *   (not recorded as owner listings at submission, `commission_payer_type`) get their agent's organization.
 * - **`agent_applications.company_id` → `organization_id`**; **`users.company_id` is dropped** (the membership
 *   replaces it).
 *
 * Audit rows written before this migration keep `entity_type = 'company'` (append-only); new ones use
 * `organization`.
 */

const KINDS = ["company", "office", "broker"];
const list = (values: string[]) => values.map((v) => `'${v}'`).join(", ");

export async function up(knex: Knex): Promise<void> {
  // ── companies → organizations ─────────────────────────────────────────────
  await knex.raw("ALTER TABLE companies RENAME TO organizations");
  await knex.raw("ALTER SEQUENCE companies_id_seq RENAME TO organizations_id_seq");
  await knex.raw("ALTER INDEX companies_pkey RENAME TO organizations_pkey");
  await knex.raw("ALTER TABLE organizations RENAME CONSTRAINT companies_slug_unique TO organizations_slug_unique");
  await knex.raw("ALTER TABLE organizations RENAME CONSTRAINT companies_slug_format TO organizations_slug_format");
  await knex.raw("ALTER TABLE organizations RENAME CONSTRAINT companies_license_verified_by_foreign TO organizations_license_verified_by_foreign");
  await knex.raw("ALTER TABLE organizations RENAME CONSTRAINT companies_office_admin_area_id_foreign TO organizations_office_admin_area_id_foreign");
  await knex.raw("ALTER INDEX companies_license_number RENAME TO organizations_license_number");
  await knex.raw("ALTER INDEX companies_license_expiry RENAME TO organizations_license_expiry");
  await knex.raw("ALTER TRIGGER companies_updated_at ON organizations RENAME TO organizations_updated_at");
  await knex.raw("ALTER TABLE organizations DROP CONSTRAINT companies_kind");
  await knex("organizations").where({ kind: "individual" }).update({ kind: "office" });
  await knex.raw(`ALTER TABLE organizations ADD CONSTRAINT organizations_kind CHECK (kind IN (${list(KINDS)}))`);

  // ── organization_members ──────────────────────────────────────────────────
  await knex.schema.createTable("organization_members", (t) => {
    t.increments("id");
    t.integer("organization_id").notNullable().references("id").inTable("organizations").onDelete("RESTRICT");
    t.integer("user_id").notNullable().references("id").inTable("users").onDelete("RESTRICT");
    t.timestamp("joined_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer("added_by").references("id").inTable("users").onDelete("SET NULL");
    t.timestamp("removed_at", { useTz: true });
    t.integer("removed_by").references("id").inTable("users").onDelete("SET NULL");
    t.text("removal_reason");
    t.check("(removed_at IS NULL) = (removal_reason IS NULL)", [], "organization_members_removal");
    t.check("removal_reason IS NULL OR length(btrim(removal_reason)) > 0", [], "organization_members_reason");
    t.index(["organization_id"]);
  });
  // A user has at most one active membership.
  await knex.raw("CREATE UNIQUE INDEX organization_members_one_active ON organization_members (user_id) WHERE removed_at IS NULL");

  await knex.raw(`
    INSERT INTO organization_members (organization_id, user_id, joined_at, added_by)
    SELECT u.company_id, u.id,
           COALESCE(a.decided_at, u.created_at),
           a.decided_by
      FROM users u
      LEFT JOIN LATERAL (
        SELECT aa.decided_at, aa.decided_by FROM agent_applications aa
         WHERE aa.user_id = u.id AND aa.kind = 'registration' AND aa.status = 'approved'
         ORDER BY aa.decided_at DESC NULLS LAST, aa.id DESC LIMIT 1
      ) a ON true
     WHERE u.company_id IS NOT NULL
     ORDER BY u.id`);

  // ── properties.organization_id ────────────────────────────────────────────
  await knex.schema.alterTable("properties", (t) => {
    t.integer("organization_id").references("id").inTable("organizations").onDelete("RESTRICT");
    t.index(["organization_id"]);
  });
  await knex.raw(`
    UPDATE properties p SET organization_id = u.company_id
      FROM users u
     WHERE u.id = p.owner_id AND u.company_id IS NOT NULL AND u.role = 'agent'
       AND p.commission_payer_type IS DISTINCT FROM 'owner'`);

  // ── agent_applications.company_id → organization_id ───────────────────────
  await knex.raw("ALTER TABLE agent_applications RENAME COLUMN company_id TO organization_id");
  await knex.raw("ALTER TABLE agent_applications RENAME CONSTRAINT agent_applications_company_id_foreign TO agent_applications_organization_id_foreign");
  await knex.raw("ALTER TABLE agent_applications RENAME CONSTRAINT agent_applications_renewal_company TO agent_applications_renewal_organization");
  await knex.raw("ALTER INDEX agent_applications_company_id_index RENAME TO agent_applications_organization_id_index");

  // ── users.company_id is replaced by the membership ────────────────────────
  await knex.schema.alterTable("users", (t) => {
    t.dropChecks(["users_company_agent_only"]);
    t.dropIndex(["company_id"]);
    t.dropForeign(["company_id"]);
    t.dropColumn("company_id");
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable("users", (t) => {
    t.integer("company_id").references("id").inTable("organizations").onDelete("SET NULL");
    t.index(["company_id"]);
  });
  await knex.raw(`UPDATE users u SET company_id = m.organization_id FROM organization_members m WHERE m.user_id = u.id AND m.removed_at IS NULL AND u.role = 'agent'`);
  await knex.raw("ALTER TABLE users ADD CONSTRAINT users_company_agent_only CHECK (company_id IS NULL OR role = 'agent')");

  await knex.raw("ALTER INDEX agent_applications_organization_id_index RENAME TO agent_applications_company_id_index");
  await knex.raw("ALTER TABLE agent_applications RENAME CONSTRAINT agent_applications_renewal_organization TO agent_applications_renewal_company");
  await knex.raw("ALTER TABLE agent_applications RENAME CONSTRAINT agent_applications_organization_id_foreign TO agent_applications_company_id_foreign");
  await knex.raw("ALTER TABLE agent_applications RENAME COLUMN organization_id TO company_id");

  await knex.schema.alterTable("properties", (t) => {
    t.dropIndex(["organization_id"]);
    t.dropColumn("organization_id");
  });
  await knex.schema.dropTable("organization_members");

  await knex.raw("ALTER TABLE organizations DROP CONSTRAINT organizations_kind");
  await knex("organizations").where({ kind: "office" }).update({ kind: "individual" });
  await knex.raw("ALTER TABLE organizations ADD CONSTRAINT companies_kind CHECK (kind IN ('company', 'individual'))");
  await knex.raw("ALTER TRIGGER organizations_updated_at ON organizations RENAME TO companies_updated_at");
  await knex.raw("ALTER INDEX organizations_license_expiry RENAME TO companies_license_expiry");
  await knex.raw("ALTER INDEX organizations_license_number RENAME TO companies_license_number");
  await knex.raw("ALTER TABLE organizations RENAME CONSTRAINT organizations_office_admin_area_id_foreign TO companies_office_admin_area_id_foreign");
  await knex.raw("ALTER TABLE organizations RENAME CONSTRAINT organizations_license_verified_by_foreign TO companies_license_verified_by_foreign");
  await knex.raw("ALTER TABLE organizations RENAME CONSTRAINT organizations_slug_format TO companies_slug_format");
  await knex.raw("ALTER TABLE organizations RENAME CONSTRAINT organizations_slug_unique TO companies_slug_unique");
  await knex.raw("ALTER INDEX organizations_pkey RENAME TO companies_pkey");
  await knex.raw("ALTER SEQUENCE organizations_id_seq RENAME TO companies_id_seq");
  await knex.raw("ALTER TABLE organizations RENAME TO companies");
}
