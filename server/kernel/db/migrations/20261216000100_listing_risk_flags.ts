import type { Knex } from "knex";

/**
 * Milestone 7e-risk, listing risk flags (SPEC §31): staff-only warnings on a listing, owned by the risk module.
 *
 * - **`listing_risk_flags`:** one row per flag. `level` info / warning / danger, `source` auto (raised and re-checked
 *   by the system) / staff (raised by the supervisor in scope or the super_admin, with a reason), `status` open /
 *   resolved / dismissed. `details` holds figures only (no listing text, no personal data). `raised_by` /
 *   `decided_by` null = the system. `reason`: a staff flag's reason while open; the decision's reason once decided
 *   (the raise reason stays in `status_history`). At most one **open** flag per listing and type.
 * - **The checks of 7b–7d move in:** listings flagged for location review and type review become open auto flags
 *   (`location_review`, `type_review`), with a `status_history` row each; then `properties.needs_location_review`
 *   and `properties.needs_type_review` are dropped. The DLS, duplicate-identifier and licence checks were computed
 *   on read; their flags are raised by the first re-check (submit, edit, DLS check, approval or the 15-minute job).
 *   Drafts get no location flag here: their check runs when they are submitted.
 */

const TYPES = [
  "location_review",
  "type_review",
  "dls_area_mismatch",
  "dls_pin_distance",
  "duplicate_identifier",
  "same_building",
  "licence_grace",
  "price_below_admin_value",
  "staff_concern",
] as const;
const LEVELS = ["info", "warning", "danger"] as const;
const SOURCES = ["auto", "staff"] as const;
const STATUSES = ["open", "resolved", "dismissed"] as const;
const list = (values: readonly string[]) => values.map((v) => `'${v}'`).join(", ");

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable("listing_risk_flags", (t) => {
    t.bigIncrements("id");
    t.integer("property_id").notNullable().references("id").inTable("properties").onDelete("CASCADE");
    t.text("type").notNullable();
    t.text("level").notNullable();
    t.text("source").notNullable();
    t.text("status").notNullable().defaultTo("open");
    t.jsonb("details").notNullable().defaultTo("{}");
    t.integer("raised_by").references("id").inTable("users").onDelete("RESTRICT");
    t.timestamp("raised_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.integer("decided_by").references("id").inTable("users").onDelete("RESTRICT");
    t.timestamp("decided_at", { useTz: true });
    t.text("reason");
    t.check(`type IN (${list(TYPES)})`, [], "listing_risk_flags_type");
    t.check(`level IN (${list(LEVELS)})`, [], "listing_risk_flags_level");
    t.check(`source IN (${list(SOURCES)})`, [], "listing_risk_flags_source");
    t.check(`status IN (${list(STATUSES)})`, [], "listing_risk_flags_status");
    // Staff flags are their own type, always raised by someone with a reason; auto flags by the system.
    t.check("(source = 'staff') = (type = 'staff_concern')", [], "listing_risk_flags_source_type");
    t.check("source = 'auto' OR (raised_by IS NOT NULL AND reason IS NOT NULL)", [], "listing_risk_flags_staff_raise");
    t.check("source = 'staff' OR raised_by IS NULL", [], "listing_risk_flags_auto_raise");
    // Decided ⇔ a decision time; every decision has a reason ("condition cleared" when the system resolves).
    t.check("(status = 'open') = (decided_at IS NULL)", [], "listing_risk_flags_decided_at");
    t.check("status = 'open' OR reason IS NOT NULL", [], "listing_risk_flags_decision_reason");
    t.check("status <> 'open' OR decided_by IS NULL", [], "listing_risk_flags_open_undecided");
    t.check("reason IS NULL OR char_length(reason) BETWEEN 1 AND 1000", [], "listing_risk_flags_reason_length");
    t.check("jsonb_typeof(details) = 'object'", [], "listing_risk_flags_details_object");
    t.index(["property_id", "status"]);
    t.index(["property_id", "type", "decided_at"]);
  });
  await knex.raw("CREATE UNIQUE INDEX listing_risk_flags_one_open ON listing_risk_flags (property_id, type) WHERE status = 'open'");

  // The two stored checks become open auto flags (location: not for drafts, re-checked on submit).
  const moved = await knex.raw<{ rows: Array<{ id: number }> }>(
    `INSERT INTO listing_risk_flags (property_id, type, level, source)
     SELECT id, 'location_review', 'warning', 'auto' FROM properties WHERE needs_location_review AND status <> 'draft'
     UNION ALL
     SELECT id, 'type_review', 'warning', 'auto' FROM properties WHERE needs_type_review
     RETURNING id`,
  );
  for (const { id } of moved.rows) {
    await knex("status_history").insert({ entity_type: "listing_risk_flag", entity_id: id, from_status: null, to_status: "open", actor_user_id: null, reason: "migrated" });
  }

  await knex.schema.alterTable("properties", (t) => {
    t.dropColumn("needs_location_review");
    t.dropColumn("needs_type_review");
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable("properties", (t) => {
    t.boolean("needs_location_review").notNullable().defaultTo(false);
    t.boolean("needs_type_review").notNullable().defaultTo(false);
  });
  await knex.raw(
    `UPDATE properties p SET
       needs_location_review = EXISTS (SELECT 1 FROM listing_risk_flags f WHERE f.property_id = p.id AND f.type = 'location_review' AND f.status = 'open'),
       needs_type_review = EXISTS (SELECT 1 FROM listing_risk_flags f WHERE f.property_id = p.id AND f.type = 'type_review' AND f.status = 'open')`,
  );
  await knex.schema.dropTable("listing_risk_flags");
}
