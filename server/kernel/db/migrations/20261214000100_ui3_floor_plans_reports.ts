import type { Knex } from "knex";

/**
 * UI-3 (SPEC §10, §4.4, §14.10):
 *
 * - **Floor plans** live with the photos in `property_images`, told apart by `kind` (`photo` | `floor_plan`, default
 *   `photo`). Each kind has its own order: photos 0–19 (the first is the cover), floor plans 0–2 (at most 3, never
 *   the cover and not counted in the 20-photo limit). The order is unique per listing and kind (still deferred, so
 *   swaps inside one statement order are fine).
 * - **Listing reports** ("Report a problem with this listing"): `listing_reports`. A report never changes the
 *   listing by itself; staff handle or dismiss it (status history + audit). The reporter is never shown to the
 *   lister; visitors are kept only as an IP hash.
 */

const REPORT_REASONS = ["wrong_price", "wrong_details", "not_available", "wrong_location", "other"] as const;
const REPORT_STATUSES = ["open", "handled", "dismissed"] as const;
const list = (values: readonly string[]) => values.map((v) => `'${v}'`).join(", ");

export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable("property_images", (t) => {
    t.text("kind").notNullable().defaultTo("photo");
    t.check("kind IN ('photo', 'floor_plan')", [], "property_images_kind");
  });
  await knex.raw("ALTER TABLE property_images DROP CONSTRAINT property_images_order_range");
  await knex.raw(
    `ALTER TABLE property_images ADD CONSTRAINT property_images_order_range
       CHECK ((kind = 'photo' AND order_index BETWEEN 0 AND 19) OR (kind = 'floor_plan' AND order_index BETWEEN 0 AND 2))`,
  );
  await knex.raw("ALTER TABLE property_images DROP CONSTRAINT property_images_order_unique");
  await knex.raw(
    "ALTER TABLE property_images ADD CONSTRAINT property_images_order_unique UNIQUE (property_id, kind, order_index) DEFERRABLE INITIALLY DEFERRED",
  );

  await knex.schema.createTable("listing_reports", (t) => {
    t.bigIncrements("id");
    t.integer("property_id").notNullable().references("id").inTable("properties").onDelete("CASCADE");
    t.text("reason").notNullable();
    t.text("note");
    t.integer("reporter_user_id").references("id").inTable("users").onDelete("SET NULL");
    t.text("reporter_ip_hash").notNullable();
    t.text("status").notNullable().defaultTo("open");
    t.integer("handled_by").references("id").inTable("users").onDelete("SET NULL");
    t.timestamp("handled_at", { useTz: true });
    t.text("handled_note");
    t.timestamp("created_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.check(`reason IN (${list(REPORT_REASONS)})`, [], "listing_reports_reason");
    t.check(`status IN (${list(REPORT_STATUSES)})`, [], "listing_reports_status");
    t.check("note IS NULL OR char_length(note) BETWEEN 1 AND 500", [], "listing_reports_note_length");
    t.check("handled_note IS NULL OR char_length(handled_note) BETWEEN 1 AND 500", [], "listing_reports_handled_note_length");
    t.check("(status = 'open') = (handled_at IS NULL)", [], "listing_reports_handled_at");
    t.index(["status", "created_at"]);
    t.index(["property_id", "created_at"]);
    t.index(["reporter_ip_hash", "property_id", "created_at"]);
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTable("listing_reports");
  await knex("property_images").where({ kind: "floor_plan" }).delete();
  await knex.raw("ALTER TABLE property_images DROP CONSTRAINT property_images_order_unique");
  await knex.raw("ALTER TABLE property_images ADD CONSTRAINT property_images_order_unique UNIQUE (property_id, order_index) DEFERRABLE INITIALLY DEFERRED");
  await knex.raw("ALTER TABLE property_images DROP CONSTRAINT property_images_order_range");
  await knex.raw("ALTER TABLE property_images ADD CONSTRAINT property_images_order_range CHECK (order_index BETWEEN 0 AND 19)");
  await knex.schema.alterTable("property_images", (t) => {
    t.dropChecks(["property_images_kind"]);
    t.dropColumn("kind");
  });
}
