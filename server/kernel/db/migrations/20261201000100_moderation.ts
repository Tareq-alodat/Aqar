import type { Knex } from "knex";

/**
 * Milestone 7b — moderation (SPEC §4.2, §8.1, §9, §26).
 * - Listing status `returned` (returned for changes). Like a draft, a returned listing is
 *   being edited by its lister, so the completeness CHECKs that exempt drafts exempt it too;
 *   resubmitting re-validates it in full.
 * - `rejection_reason` → `status_reason` (SPEC §4.1): the reason for `rejected` or `returned`.
 * - `returned_fields` (what the lister must change) and `returned_snapshot` (fingerprints of
 *   those fields when it was returned, so a resubmit can check they were changed).
 * - `supervisor_changed_by_lister`: a lister may change the supervisor once per listing, on resubmit.
 * - `notifications` (in-app; email from milestone 15).
 */

const OLD_STATUSES = ["draft", "pending", "published", "rejected", "reserved", "sold", "rented", "archived"];
const NEW_STATUSES = ["draft", "pending", "published", "rejected", "returned", "reserved", "sold", "rented", "archived"];
const statusCheck = (values: string[]) => `CHECK (status = ANY (ARRAY[${values.map((v) => `'${v}'::text`).join(", ")}]))`;

/** Completeness CHECKs that apply once a listing leaves the lister's editing (draft, and from now on returned). */
const EDITING = (editing: string) => [
  ["properties_title_required", `${editing} OR title_ar IS NOT NULL OR title_en IS NOT NULL`],
  ["properties_price_required", `price IS NOT NULL OR listing_type = 'exchange' OR ${editing}`],
  ["properties_location_required", `${editing} OR (point IS NOT NULL AND display_point IS NOT NULL)`],
];

async function replaceChecks(knex: Knex, editing: string) {
  for (const [name, expr] of EDITING(editing)) {
    await knex.raw(`ALTER TABLE properties DROP CONSTRAINT ${name}`);
    await knex.raw(`ALTER TABLE properties ADD CONSTRAINT ${name} CHECK (${expr})`);
  }
}

export async function up(knex: Knex): Promise<void> {
  await knex.raw("ALTER TABLE properties DROP CONSTRAINT properties_status_check");
  await knex.raw(`ALTER TABLE properties ADD CONSTRAINT properties_status_check ${statusCheck(NEW_STATUSES)}`);
  // Written with OR, not IN: the catalog test reads the one `status = ANY` CHECK as the status list.
  await replaceChecks(knex, "(status = 'draft' OR status = 'returned')");

  await knex.raw("ALTER TABLE properties DROP CONSTRAINT properties_rejection_reason");
  await knex.schema.alterTable("properties", (t) => {
    t.renameColumn("rejection_reason", "status_reason");
  });
  await knex.schema.alterTable("properties", (t) => {
    t.specificType("returned_fields", "text[]");
    t.jsonb("returned_snapshot");
    t.boolean("supervisor_changed_by_lister").notNullable().defaultTo(false);
  });
  await knex.raw(`ALTER TABLE properties ADD CONSTRAINT properties_status_reason
    CHECK ((status <> 'rejected' AND status <> 'returned') OR (status_reason IS NOT NULL AND length(btrim(status_reason)) > 0))`);
  await knex.raw(`ALTER TABLE properties ADD CONSTRAINT properties_returned_fields
    CHECK (status <> 'returned' OR cardinality(returned_fields) > 0)`);
  // The moderation queues: pending listings per assignee, oldest first.
  await knex.raw("CREATE INDEX properties_review_queue ON properties (status, assigned_supervisor_id, updated_at)");

  await knex.schema.createTable("notifications", (t) => {
    t.bigIncrements("id");
    t.integer("user_id").notNullable().references("id").inTable("users").onDelete("CASCADE");
    t.text("kind").notNullable();
    t.text("entity_type");
    t.bigInteger("entity_id");
    // Display data only (ids, the listing title, a reason): never phones, emails or other personal data.
    t.jsonb("data").notNullable().defaultTo("{}");
    t.timestamp("read_at", { useTz: true });
    t.timestamp("created_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.check("kind ~ '^[a-z_]+$'", [], "notifications_kind");
    t.check("jsonb_typeof(data) = 'object'", [], "notifications_data_object");
    t.index(["user_id", "created_at"]);
  });
  await knex.raw("CREATE INDEX notifications_unread ON notifications (user_id) WHERE read_at IS NULL");
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTable("notifications");
  await knex.raw("DROP INDEX properties_review_queue");
  // Returned listings go back to the review queue (the old schema has no `returned`).
  await knex("properties").where({ status: "returned" }).update({ status: "pending", status_reason: null });
  await knex.raw("ALTER TABLE properties DROP CONSTRAINT properties_returned_fields");
  await knex.raw("ALTER TABLE properties DROP CONSTRAINT properties_status_reason");
  await knex.schema.alterTable("properties", (t) => {
    t.dropColumn("supervisor_changed_by_lister");
    t.dropColumn("returned_snapshot");
    t.dropColumn("returned_fields");
  });
  await knex.schema.alterTable("properties", (t) => {
    t.renameColumn("status_reason", "rejection_reason");
  });
  await knex.raw("ALTER TABLE properties ADD CONSTRAINT properties_rejection_reason CHECK (status <> 'rejected' OR rejection_reason IS NOT NULL)");
  await replaceChecks(knex, "status = 'draft'");
  await knex.raw("ALTER TABLE properties DROP CONSTRAINT properties_status_check");
  await knex.raw(`ALTER TABLE properties ADD CONSTRAINT properties_status_check ${statusCheck(OLD_STATUSES)}`);
}
