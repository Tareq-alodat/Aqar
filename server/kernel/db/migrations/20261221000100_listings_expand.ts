import type { Knex } from "knex";

/**
 * Milestone OR-0a — property and listing split, **expand** step (SPEC §40.1a).
 *
 * - **`listings`** (the offer): one row per existing `properties` row, **with the same id**, and
 *   `listings.property_id` = that id (one listing per property at the start). The offer's columns are copied from
 *   `properties`; `listing_purpose` (the §19.4 values) is derived from `listing_type` + `rent_period`, and
 *   `transaction_kind` is generated from it. `organization_id` and `owner_id` (milestone 7h's lister) are copied
 *   too: they belong to the listing (§40.1a).
 * - **`listing_id`** on every listing-level table (`property_images`, `price_history`, `property_views`,
 *   `saved_properties`, `listing_indicator_snapshots`, `listing_price_proposals`, `listing_reports`,
 *   `listing_payment_plans`, `listing_finishes`, `listing_assistant_runs`, `listing_risk_flags`), backfilled from
 *   `property_id` (same value). Until each module's OR-0b PR writes it, a trigger copies `property_id` into it on
 *   every insert and on every change of `property_id`; the foreign keys to `listings` come with OR-0b ("its
 *   foreign keys for new rows", §40.1a), so nothing here depends on the order in which a listing row is written.
 * - **Nothing is dropped and nothing reads the new columns yet.** The listings module writes both tables in one
 *   transaction (`syncListings`, `server/modules/listings/services/listingCopy.ts`); a DB test checks that the
 *   copies agree. The one other write to `properties`, the area-rename refresh of the search columns (a trigger),
 *   copies the refreshed `updated_at` into `listings` itself (below).
 *
 * Not copied: `search_tsv` / `search_norm` (derived by a trigger from the text and the property's area; the
 * search PR of OR-0b decides where the index lives) and the asset's columns (§40.1a).
 */

const STATUSES = ["draft", "pending", "published", "rejected", "returned", "reserved", "sold", "rented", "archived"];
const PURPOSES = ["sale", "annual_lease", "investment_lease", "short_term_rent", "exchange"];
const list = (values: string[]) => values.map((v) => `'${v}'`).join(", ");

/** The offer's columns of today's `properties` (§40.1a), copied as they are. */
const COPIED = [
  "organization_id",
  "owner_id",
  "listing_type",
  "rent_period",
  "price",
  "currency",
  "price_state",
  "ownership_status",
  "shared_fraction_numerator",
  "shared_fraction_denominator",
  "shared_co_owners_count",
  "lister_type",
  "registration_fee_exempt",
  "title_ar",
  "title_en",
  "description_ar",
  "description_en",
  "assistant_filled",
  "owner_phone_encrypted",
  "owner_phone_hash",
  "offers_visibility",
  "assigned_supervisor_id",
  "assigned_at",
  "supervisor_changed_by_lister",
  "commission_payer_type",
  "commission_terms_version",
  "commission_terms_accepted_at",
  "commission_rate",
  "status",
  "status_reason",
  "returned_fields",
  "returned_snapshot",
  "review_started_at",
  "review_reminded_at",
  "overdue_reassigned_at",
  "view_count",
  "slug",
  "published_at",
  "created_at",
  "updated_at",
];

/** The listing-level tables that get `listing_id` (§40.1a, "Tables"). */
const LISTING_LEVEL = [
  "property_images",
  "price_history",
  "property_views",
  "saved_properties",
  "listing_indicator_snapshots",
  "listing_price_proposals",
  "listing_reports",
  "listing_payment_plans",
  "listing_finishes",
  "listing_assistant_runs",
  "listing_risk_flags",
];

/** `listing_purpose` from today's columns (§40.1a "Transaction kind"). */
const PURPOSE_SQL = `CASE p.listing_type
    WHEN 'sale' THEN 'sale'
    WHEN 'exchange' THEN 'exchange'
    WHEN 'rent' THEN CASE WHEN p.rent_period IN ('daily', 'weekly') THEN 'short_term_rent' ELSE 'annual_lease' END
  END`;

/** The area-rename refresh of the text-search migration, as it was before OR-0a (restored by `down`). */
const AREA_REFRESH_BEFORE = `
  CREATE OR REPLACE FUNCTION admin_areas_refresh_listing_search() RETURNS trigger
  LANGUAGE plpgsql AS $f$
  BEGIN
    UPDATE properties SET admin_area_id = admin_area_id
     WHERE admin_area_id IN (
       WITH RECURSIVE d AS (
         SELECT NEW.id AS id
         UNION
         SELECT a.id FROM admin_areas a JOIN d ON a.parent_id = d.id
       ) SELECT id FROM d);
    RETURN NULL;
  END
  $f$`;

/** The same refresh, copying the rows' new `updated_at` into their listings (the OR-0a double write). */
const AREA_REFRESH_AFTER = `
  CREATE OR REPLACE FUNCTION admin_areas_refresh_listing_search() RETURNS trigger
  LANGUAGE plpgsql AS $f$
  BEGIN
    WITH refreshed AS (
      UPDATE properties SET admin_area_id = admin_area_id
       WHERE admin_area_id IN (
         WITH RECURSIVE d AS (
           SELECT NEW.id AS id
           UNION
           SELECT a.id FROM admin_areas a JOIN d ON a.parent_id = d.id
         ) SELECT id FROM d)
      RETURNING id, updated_at)
    UPDATE listings l SET updated_at = r.updated_at FROM refreshed r WHERE l.id = r.id;
    RETURN NULL;
  END
  $f$`;

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable("listings", (t) => {
    // Same id as the property row for every existing listing; new rows get the property's id too until OR-0c.
    t.integer("id").primary();
    t.integer("property_id").notNullable().references("id").inTable("properties").onDelete("CASCADE");
    t.integer("organization_id").references("id").inTable("organizations").onDelete("RESTRICT");
    t.integer("owner_id").notNullable().references("id").inTable("users").onDelete("RESTRICT");
    t.text("listing_type").notNullable();
    t.text("rent_period");
    t.text("listing_purpose").notNullable();
    t.decimal("price", 14, 3);
    t.specificType("currency", "character(3)").notNullable();
    t.text("price_state");
    t.text("ownership_status");
    t.integer("shared_fraction_numerator");
    t.integer("shared_fraction_denominator");
    t.integer("shared_co_owners_count");
    t.text("lister_type");
    t.boolean("registration_fee_exempt").notNullable().defaultTo(false);
    t.text("title_ar");
    t.text("title_en");
    t.text("description_ar");
    t.text("description_en");
    t.jsonb("assistant_filled").notNullable().defaultTo("{}");
    t.text("owner_phone_encrypted");
    t.text("owner_phone_hash");
    t.text("offers_visibility").notNullable().defaultTo("amounts_only");
    t.integer("assigned_supervisor_id").references("id").inTable("users").onDelete("SET NULL");
    t.timestamp("assigned_at", { useTz: true });
    t.boolean("supervisor_changed_by_lister").notNullable().defaultTo(false);
    t.text("commission_payer_type");
    t.text("commission_terms_version");
    t.timestamp("commission_terms_accepted_at", { useTz: true });
    t.decimal("commission_rate", 6, 4);
    t.text("status").notNullable().defaultTo("draft");
    t.text("status_reason");
    t.specificType("returned_fields", "text[]");
    t.jsonb("returned_snapshot");
    t.timestamp("review_started_at", { useTz: true });
    t.timestamp("review_reminded_at", { useTz: true });
    t.timestamp("overdue_reassigned_at", { useTz: true });
    t.integer("view_count").notNullable().defaultTo(0);
    t.text("slug");
    t.timestamp("published_at", { useTz: true });
    // Copied from the property row by the double write (no updated_at trigger here until OR-0c).
    t.timestamp("created_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp("updated_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());

    t.check(`status IN (${list(STATUSES)})`, [], "listings_status_check");
    t.check("listing_type IN ('sale', 'rent', 'exchange')", [], "listings_listing_type_check");
    t.check("(listing_type = 'rent') = (rent_period IS NOT NULL)", [], "listings_rent_period");
    t.check("rent_period IS NULL OR rent_period IN ('daily', 'weekly', 'monthly', 'yearly')", [], "listings_rent_period_check");
    t.check(`listing_purpose IN (${list(PURPOSES)})`, [], "listings_listing_purpose_check");
    // The purpose agrees with the listing type until 10b asks it (§40.1a); investment_lease is a rent.
    t.check(
      `CASE listing_type
         WHEN 'sale' THEN listing_purpose = 'sale'
         WHEN 'exchange' THEN listing_purpose = 'exchange'
         ELSE listing_purpose IN ('annual_lease', 'investment_lease', 'short_term_rent')
       END`,
      [],
      "listings_purpose_matches_type",
    );
    t.check("price IS NULL OR price >= 0", [], "listings_price_nonnegative");
    t.check("(owner_phone_encrypted IS NULL) = (owner_phone_hash IS NULL)", [], "listings_phone_pair");
    t.check("status = 'draft' OR owner_phone_encrypted IS NOT NULL", [], "listings_phone_required");
    t.check("(commission_terms_version IS NULL) = (commission_terms_accepted_at IS NULL)", [], "listings_terms_pair");
    t.check("assigned_supervisor_id IS NULL OR assigned_at IS NOT NULL", [], "listings_assigned_at");
    t.check("status <> 'published' OR published_at IS NOT NULL", [], "listings_published_at");
    t.check("status NOT IN ('rejected', 'returned') OR (status_reason IS NOT NULL AND length(btrim(status_reason)) > 0)", [], "listings_status_reason");
    t.check("status <> 'returned' OR cardinality(returned_fields) > 0", [], "listings_returned_fields");
    t.check("view_count >= 0", [], "listings_view_count");
    t.check("jsonb_typeof(assistant_filled) = 'object'", [], "listings_assistant_filled_shape");

    t.index(["property_id"]);
    t.index(["owner_id", "status"], "listings_owner_status");
    t.index(["organization_id"]);
    t.index(["assigned_supervisor_id", "status"]);
  });
  await knex.raw(
    `ALTER TABLE listings ADD COLUMN transaction_kind text GENERATED ALWAYS AS (
       CASE listing_purpose
         WHEN 'sale' THEN 'sale'
         WHEN 'annual_lease' THEN 'annual_rent'
         WHEN 'investment_lease' THEN 'annual_rent'
         WHEN 'short_term_rent' THEN 'short_term_rent'
         WHEN 'exchange' THEN 'exchange'
       END) STORED`,
  );

  // ── Backfill: one listing per property, same id ──────────────────────────
  await knex.raw(
    `INSERT INTO listings (id, property_id, listing_purpose, ${COPIED.join(", ")})
     SELECT p.id, p.id, ${PURPOSE_SQL}, ${COPIED.map((c) => `p.${c}`).join(", ")}
       FROM properties p
      ORDER BY p.id`,
  );

  // ── listing_id on the listing-level tables ───────────────────────────────
  // Until OR-0b each writer sets property_id only; this keeps listing_id equal to it (one listing per property).
  await knex.raw(`
    CREATE FUNCTION listing_id_from_property() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.property_id IS NOT NULL THEN
        NEW.listing_id := NEW.property_id;
      ELSIF TG_OP = 'UPDATE' THEN
        NEW.listing_id := NULL;
      END IF;
      RETURN NEW;
    END $$`);
  for (const table of LISTING_LEVEL) {
    await knex.schema.alterTable(table, (t) => {
      t.integer("listing_id");
      t.index(["listing_id"]);
    });
    // The backfill only copies a value: the table's own triggers are paused for it (the append-only guard of
    // listing_indicator_snapshots refuses any UPDATE; updated_at triggers would restamp the rows). Inside the
    // migration's transaction, so they are back on before anything else can write.
    await knex.raw("ALTER TABLE ?? DISABLE TRIGGER USER", [table]);
    await knex.raw(`UPDATE ?? SET listing_id = property_id WHERE property_id IS NOT NULL`, [table]);
    await knex.raw("ALTER TABLE ?? ENABLE TRIGGER USER", [table]);
    await knex.raw(
      `CREATE TRIGGER ?? BEFORE INSERT OR UPDATE OF property_id ON ?? FOR EACH ROW EXECUTE FUNCTION listing_id_from_property()`,
      [`${table}_listing_id`, table],
    );
  }

  // The one write to `properties` that the listings module does not make: renaming or moving an area refreshes
  // the search columns of its listings through a trigger (text search, SPEC §5.6), which also moves their
  // `updated_at`. The same statement copies that into `listings`, so the copies agree there too.
  await knex.raw(AREA_REFRESH_AFTER);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(AREA_REFRESH_BEFORE);
  for (const table of LISTING_LEVEL) {
    await knex.raw("DROP TRIGGER IF EXISTS ?? ON ??", [`${table}_listing_id`, table]);
    await knex.schema.alterTable(table, (t) => {
      t.dropColumn("listing_id");
    });
  }
  await knex.raw("DROP FUNCTION IF EXISTS listing_id_from_property()");
  await knex.schema.dropTable("listings");
}
