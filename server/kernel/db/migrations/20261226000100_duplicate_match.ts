import type { Knex } from "knex";

/**
 * OR-0c PR 6a (SPEC §40.1a, §31; flag `duplicate_match_check`): the instant match check.
 *
 * - **`listing_risk_flags.type`** accepts `duplicate_match` (danger, blocking): the listing matches another lister's
 *   property. Raised by the match check only; the system never resolves it, only a staff decision does.
 * - **`countries.match_size_tolerance_pct`** (default 5 %, 0–50) and **`countries.match_distance_m`** (default 30 m,
 *   5–500): the approximate match, the same type and size within that tolerance and distance (SPEC §0.1, the country
 *   settings screen, audited).
 * - **`properties.merged_into_id`:** a property emptied by a same-lister link (the wizard's exact-match link at
 *   creation, or the duplicate-match screen) keeps its row, pointing at the property its listing moved to, so its
 *   audit trail stays readable. It has no listing; the contract check accepts exactly these.
 * - **`listings.property_detached_at`:** set on an earlier lister's closed listings when another lister's new listing
 *   is linked to their property (§40.1a "Creating"): from then on the earlier lister sees only the listing's own text,
 *   photos and price, never the property's pin, identifiers or details.
 *
 * - **Listing-level keys move off `property_id`.** Until now every property had one listing, so the 1:1 and "one per"
 *   keys of the listing-level tables could still name `property_id`. The exact-match link puts a second listing (the
 *   same lister's sale next to its rent) on one property, so those keys move to `listing_id` (their `listing_id` twins
 *   exist since OR-0c PR 4 for five of them; the open-flag and pending-proposal keys get theirs here). No column is
 *   dropped (`property_id` stays until PR 5b).
 *
 * - **`listings_returned_fields`** also accepts a listing returned by the match check's "same property" decision
 *   (`status_reason = 'duplicate_match'`) with no field to change: the lister is told only the fixed neutral text.
 *
 * `down` refuses (counts only) while a merged property or a detached listing exists (the old code cannot undo a
 * changed property); `duplicate_match` flags are deleted (the decisions stay in `audit_log`) and a match-returned
 * listing gets `location` as its field to change. On a server, a rollback after the deploy is a backup restore.
 */

const OLD_TYPES = [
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
const list = (values: readonly string[]) => values.map((v) => `'${v}'`).join(", ");

/** The listing-level keys on `property_id` and where they move (`listing_id` twins). */
const PRIMARY_KEYS = [
  { table: "listing_payment_plans", pkey: "listing_payment_plans_pkey", twin: "listing_payment_plans_listing_unique", columns: "property_id" },
  { table: "listing_finishes", pkey: "listing_finishes_pkey", twin: "listing_finishes_listing_unique", columns: "property_id" },
  { table: "property_views", pkey: "property_views_pkey", twin: "property_views_listing_visitor_day_unique", columns: "property_id, visitor_hash, view_date" },
] as const;

export async function up(knex: Knex): Promise<void> {
  for (const k of PRIMARY_KEYS) {
    await knex.raw(`ALTER TABLE ${k.table} DROP CONSTRAINT ${k.pkey}`);
    await knex.raw(`ALTER TABLE ${k.table} ADD CONSTRAINT ${k.pkey} PRIMARY KEY USING INDEX ${k.twin}`);
  }
  await knex.raw("ALTER TABLE saved_properties DROP CONSTRAINT saved_properties_user_id_property_id_unique");
  await knex.raw("ALTER TABLE property_images DROP CONSTRAINT property_images_order_unique");
  await knex.raw("DROP INDEX listing_risk_flags_one_open");
  await knex.raw("CREATE UNIQUE INDEX listing_risk_flags_one_open ON listing_risk_flags (listing_id, type) WHERE status = 'open'");
  await knex.raw("DROP INDEX listing_price_proposals_one_pending");
  await knex.raw("CREATE UNIQUE INDEX listing_price_proposals_one_pending ON listing_price_proposals (listing_id) WHERE status = 'pending'");

  await knex.raw("ALTER TABLE listing_risk_flags DROP CONSTRAINT listing_risk_flags_type");
  await knex.raw(`ALTER TABLE listing_risk_flags ADD CONSTRAINT listing_risk_flags_type CHECK (type IN (${list([...OLD_TYPES, "duplicate_match"])}))`);
  await knex.raw("ALTER TABLE listings DROP CONSTRAINT listings_returned_fields");
  await knex.raw("ALTER TABLE listings ADD CONSTRAINT listings_returned_fields CHECK (status <> 'returned' OR cardinality(returned_fields) > 0 OR status_reason = 'duplicate_match')");

  await knex.schema.alterTable("countries", (t) => {
    t.decimal("match_size_tolerance_pct", 5, 2).notNullable().defaultTo(5);
    t.integer("match_distance_m").notNullable().defaultTo(30);
  });
  await knex.raw("ALTER TABLE countries ADD CONSTRAINT countries_match_size_tolerance CHECK (match_size_tolerance_pct >= 0 AND match_size_tolerance_pct <= 50)");
  await knex.raw("ALTER TABLE countries ADD CONSTRAINT countries_match_distance CHECK (match_distance_m >= 5 AND match_distance_m <= 500)");

  await knex.schema.alterTable("properties", (t) => {
    t.integer("merged_into_id").references("id").inTable("properties").onDelete("RESTRICT");
  });
  await knex.raw("ALTER TABLE properties ADD CONSTRAINT properties_merged_into_other CHECK (merged_into_id IS NULL OR merged_into_id <> id)");
  await knex.raw("CREATE INDEX properties_merged_into ON properties (merged_into_id) WHERE merged_into_id IS NOT NULL");

  await knex.schema.alterTable("listings", (t) => {
    t.timestamp("property_detached_at", { useTz: true });
  });
}

export async function down(knex: Knex): Promise<void> {
  // Merged properties and detached listings change which property a listing has: the old code cannot undo that.
  const r = (
    await knex.raw<{ rows: Array<{ merged: number; detached: number }> }>(`
      SELECT (SELECT count(*)::int FROM properties WHERE merged_into_id IS NOT NULL) AS merged,
             (SELECT count(*)::int FROM listings WHERE property_detached_at IS NOT NULL) AS detached`)
  ).rows[0]!;
  if (r.merged || r.detached) {
    throw new Error(`duplicate_match down: ${r.merged} merged properties and ${r.detached} detached listings exist; restore the pre-deploy backup instead (SPEC §40.1a).`);
  }
  // The match flags go (the old code does not know the type; every staff decision on one stays in audit_log, and
  // the old duplicate_identifier check raises its own flags again on the next risk refresh).
  await knex("listing_risk_flags").where({ type: "duplicate_match" }).delete();
  await knex.raw("UPDATE listings SET returned_fields = '{location}' WHERE status = 'returned' AND status_reason = 'duplicate_match' AND cardinality(coalesce(returned_fields, '{}')) = 0");
  await knex.raw("ALTER TABLE listings DROP CONSTRAINT listings_returned_fields");
  await knex.raw("ALTER TABLE listings ADD CONSTRAINT listings_returned_fields CHECK (status <> 'returned' OR cardinality(returned_fields) > 0)");
  await knex.schema.alterTable("listings", (t) => t.dropColumn("property_detached_at"));
  await knex.raw("DROP INDEX IF EXISTS properties_merged_into");
  await knex.raw("ALTER TABLE properties DROP CONSTRAINT IF EXISTS properties_merged_into_other");
  await knex.schema.alterTable("properties", (t) => t.dropColumn("merged_into_id"));
  await knex.raw("ALTER TABLE countries DROP CONSTRAINT IF EXISTS countries_match_distance");
  await knex.raw("ALTER TABLE countries DROP CONSTRAINT IF EXISTS countries_match_size_tolerance");
  await knex.schema.alterTable("countries", (t) => {
    t.dropColumn("match_distance_m");
    t.dropColumn("match_size_tolerance_pct");
  });
  await knex.raw("ALTER TABLE listing_risk_flags DROP CONSTRAINT listing_risk_flags_type");
  await knex.raw(`ALTER TABLE listing_risk_flags ADD CONSTRAINT listing_risk_flags_type CHECK (type IN (${list(OLD_TYPES)}))`);

  // The property_id keys come back (they hold while every property has one listing, which the check above implies
  // for the data this migration's features create; a property with two listings by other means stops the rollback).
  await knex.raw("DROP INDEX listing_price_proposals_one_pending");
  await knex.raw("CREATE UNIQUE INDEX listing_price_proposals_one_pending ON listing_price_proposals (property_id) WHERE status = 'pending'");
  await knex.raw("DROP INDEX listing_risk_flags_one_open");
  await knex.raw("CREATE UNIQUE INDEX listing_risk_flags_one_open ON listing_risk_flags (property_id, type) WHERE status = 'open'");
  await knex.raw("ALTER TABLE property_images ADD CONSTRAINT property_images_order_unique UNIQUE (property_id, kind, order_index) DEFERRABLE INITIALLY DEFERRED");
  await knex.raw("ALTER TABLE saved_properties ADD CONSTRAINT saved_properties_user_id_property_id_unique UNIQUE (user_id, property_id)");
  for (const k of PRIMARY_KEYS) {
    await knex.raw(`ALTER TABLE ${k.table} DROP CONSTRAINT ${k.pkey}`);
    await knex.raw(`CREATE UNIQUE INDEX ${k.twin} ON ${k.table} (${k.table === "property_views" ? "listing_id, visitor_hash, view_date" : "listing_id"})`);
    await knex.raw(`ALTER TABLE ${k.table} ADD CONSTRAINT ${k.pkey} PRIMARY KEY (${k.columns})`);
  }
}
