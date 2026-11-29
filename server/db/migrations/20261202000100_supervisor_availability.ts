import type { Knex } from "knex";

/**
 * Milestone 7b-2 — supervisor availability (SPEC §4.2 B, §26).
 * - `supervisor_profiles.max_open_listings`: workload cap (open = pending, returned, published,
 *   reserved), default 30, set by the super_admin per supervisor.
 * - `countries.review_deadline_hours`: review deadline (default 48 h).
 * - `supervisor_leaves`: leave with dates and a backup supervisor. `listings_moved_at` marks a
 *   started leave whose open listings were moved (the job does it once).
 * - `properties.review_started_at` (submission or resubmission), `review_reminded_at` (the 1×
 *   reminder was sent) and `overdue_reassigned_at` (the 2× reassignment was done): they make the
 *   overdue job idempotent.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable("supervisor_profiles", (t) => {
    t.integer("max_open_listings").notNullable().defaultTo(30);
    t.check("max_open_listings BETWEEN 1 AND 100000", [], "supervisor_profiles_max_open_listings");
  });
  await knex.schema.alterTable("countries", (t) => {
    t.integer("review_deadline_hours").notNullable().defaultTo(48);
    t.check("review_deadline_hours BETWEEN 1 AND 720", [], "countries_review_deadline_hours");
  });

  await knex.schema.createTable("supervisor_leaves", (t) => {
    t.increments("id");
    t.integer("supervisor_id").notNullable().references("user_id").inTable("supervisor_profiles").onDelete("CASCADE");
    t.date("starts_on").notNullable();
    t.date("ends_on").notNullable();
    t.integer("backup_supervisor_id").notNullable().references("user_id").inTable("supervisor_profiles").onDelete("RESTRICT");
    t.integer("created_by").references("id").inTable("users").onDelete("SET NULL");
    t.timestamp("created_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp("listings_moved_at", { useTz: true });
    t.timestamp("cancelled_at", { useTz: true });
    t.integer("cancelled_by").references("id").inTable("users").onDelete("SET NULL");
    t.check("ends_on >= starts_on", [], "supervisor_leaves_dates");
    t.check("backup_supervisor_id <> supervisor_id", [], "supervisor_leaves_backup");
    t.index(["supervisor_id", "starts_on"]);
  });

  await knex.schema.alterTable("properties", (t) => {
    t.timestamp("review_started_at", { useTz: true });
    t.timestamp("review_reminded_at", { useTz: true });
    t.timestamp("overdue_reassigned_at", { useTz: true });
  });
  // Listings already waiting: their latest submission.
  await knex.raw(`
    UPDATE properties p SET review_started_at = COALESCE(
      (SELECT max(h.created_at) FROM status_history h
        WHERE h.entity_type = 'listing' AND h.entity_id = p.id AND h.to_status = 'pending'),
      p.updated_at)
     WHERE p.status = 'pending'`);
  await knex.raw("CREATE INDEX properties_review_due ON properties (review_started_at) WHERE status = 'pending'");
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw("DROP INDEX properties_review_due");
  await knex.schema.alterTable("properties", (t) => {
    t.dropColumn("overdue_reassigned_at");
    t.dropColumn("review_reminded_at");
    t.dropColumn("review_started_at");
  });
  await knex.schema.dropTable("supervisor_leaves");
  await knex.schema.alterTable("countries", (t) => {
    t.dropChecks(["countries_review_deadline_hours"]);
    t.dropColumn("review_deadline_hours");
  });
  await knex.schema.alterTable("supervisor_profiles", (t) => {
    t.dropChecks(["supervisor_profiles_max_open_listings"]);
    t.dropColumn("max_open_listings");
  });
}
