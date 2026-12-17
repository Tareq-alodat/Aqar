import type { Knex } from "knex";

/**
 * OR-0c PR 4 (SPEC §40.1a, "contract"): the double write stops. From here the listings module writes the offer to
 * `listings` and the asset to `properties`, and each module writes `listing_id` itself.
 *
 * - **Own ids.** `listings.id` gets its own sequence, `listings_id_seq`, starting above every id in use (listings
 *   and properties). The properties sequence jumps a further 1,000,000, so a new property never has the id of a
 *   listing: code that still mixes a listing id with a property id fails loudly (not found, foreign key) instead
 *   of quietly reaching another row. Property ids are internal (URLs and every API carry the listing id).
 * - **`listing_id_from_property` is gone** from the 11 listing-level tables; `listing_id` is NOT NULL on the 10
 *   whose `property_id` is (not `listing_assistant_runs`, whose rows outlive a deleted listing), and each table's
 *   own keys get a twin on `listing_id` (the `property_id` ones stay until PR 5b drops the column).
 * - **The offer columns of `properties` are frozen.** They become nullable with no default, and the trigger
 *   `properties_offer_frozen` refuses to write a value into any of them (clearing one, which a `SET NULL` foreign
 *   key does, is allowed). The old rows keep their last double-written values until PR 5a drops the columns. The
 *   triggers that wrote them (`properties_currency`, `properties_search`) are dropped; the area-rename refresh
 *   now touches only `listings`.
 * - **`listings` takes over the rules it relied on `properties` for:** the title, price, commission-rate, shared
 *   ownership and value-list checks, a deferred constraint trigger for "a submitted listing has a location" (the
 *   location is the property's), `listing_purpose` derived from listing type and rent period (until 10b asks it),
 *   and its own `updated_at` trigger.
 * - **`listing_contract`** (one row) records the first property id after the cut, for the contract check
 *   (`npm run listings:parity`, server/modules/listings/services/listingContract.ts): every property created after it has no offer value.
 *
 * `down` puts the double write back: it refuses (counts only) unless every property has exactly one listing,
 * gives each property the id of its listing again (every foreign key to `properties` follows), copies the offer
 * columns back and restores the old schema. On a server, a rollback after new listings were created is a restore
 * of the pre-deploy backup (docs/deploy/staging.md); `down` exists for the tests and for a rollback right after
 * the deploy.
 */

/** The offer columns of `properties` (scripts/architecture/offerColumns.ts), frozen here. */
const FROZEN = [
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
  "search_tsv",
  "search_norm",
] as const;

/** What `down` copies back from the listing (the double-written columns; search_* are recomputed by their trigger). */
const COPIED_BACK = [...FROZEN.filter((c) => c !== "search_tsv" && c !== "search_norm"), "created_at", "updated_at"];

/** NOT NULL and default of the frozen columns before this migration (restored by `down`). */
const BEFORE: Record<string, { notNull: true; default?: string }> = {
  owner_id: { notNull: true },
  listing_type: { notNull: true },
  currency: { notNull: true },
  offers_visibility: { notNull: true, default: "'amounts_only'::text" },
  status: { notNull: true, default: "'draft'::text" },
  view_count: { notNull: true, default: "0" },
  supervisor_changed_by_lister: { notNull: true, default: "false" },
  registration_fee_exempt: { notNull: true, default: "false" },
  assistant_filled: { notNull: true, default: "'{}'::jsonb" },
  search_tsv: { notNull: true, default: "''::tsvector" },
  search_norm: { notNull: true, default: "''::text" },
};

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
const NOT_NULL_LISTING_ID = LISTING_LEVEL.filter((t) => t !== "listing_assistant_runs");

/** The listing-level keys on `property_id`, twinned on `listing_id`. */
const LISTING_KEYS: Array<{ name: string; table: string; columns: string; deferred?: true }> = [
  { name: "saved_properties_user_listing_unique", table: "saved_properties", columns: "user_id, listing_id" },
  { name: "property_views_listing_visitor_day_unique", table: "property_views", columns: "listing_id, visitor_hash, view_date" },
  { name: "listing_payment_plans_listing_unique", table: "listing_payment_plans", columns: "listing_id" },
  { name: "listing_finishes_listing_unique", table: "listing_finishes", columns: "listing_id" },
  // Deferred like its property_id twin: reordering photos swaps order_index values inside one transaction.
  { name: "property_images_listing_order_unique", table: "property_images", columns: "listing_id, kind, order_index", deferred: true },
];

/** Checks of `properties` on offer columns that `listings` did not have yet (same expressions). */
const LISTING_CHECKS: Array<[string, string]> = [
  ["listings_title_required", "status IN ('draft', 'returned') OR title_ar IS NOT NULL OR title_en IS NOT NULL"],
  ["listings_price_required", "price IS NOT NULL OR listing_type = 'exchange' OR status IN ('draft', 'returned')"],
  [
    "listings_commission_rate",
    "(commission_rate IS NULL) = (commission_terms_version IS NULL) AND (commission_rate IS NULL OR (commission_rate > 0 AND commission_rate < 1))",
  ],
  [
    "listings_shared_ownership_shape",
    `(ownership_status = 'shared' OR (shared_fraction_numerator IS NULL AND shared_fraction_denominator IS NULL AND shared_co_owners_count IS NULL))
     AND ((shared_fraction_numerator IS NULL) = (shared_fraction_denominator IS NULL))
     AND (shared_fraction_numerator IS NULL OR (shared_fraction_numerator >= 1 AND shared_fraction_numerator < shared_fraction_denominator AND shared_fraction_denominator <= 100000))
     AND (shared_co_owners_count IS NULL OR (shared_co_owners_count >= 2 AND shared_co_owners_count <= 1000))`,
  ],
  ["listings_price_state_check", "price_state IN ('fixed', 'negotiable', 'slightly_negotiable', 'reduced')"],
  ["listings_ownership_status_check", "ownership_status IN ('full', 'shared')"],
  ["listings_lister_type_check", "lister_type IN ('developer', 'owner', 'broker')"],
  ["listings_commission_payer_type_check", "commission_payer_type IN ('agent', 'owner')"],
  ["listings_offers_visibility_check", "offers_visibility IN ('public', 'amounts_only', 'private')"],
];

/** The properties sequence starts this far above the listings one. */
const PROPERTY_ID_GAP = 1_000_000;

const FROZEN_FN = `
  CREATE FUNCTION properties_offer_frozen() RETURNS trigger LANGUAGE plpgsql AS $f$
  BEGIN
${FROZEN.map(
  (c) => `    IF NEW.${c} IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.${c} IS DISTINCT FROM OLD.${c}) THEN
      RAISE EXCEPTION 'properties.${c} is read-only since OR-0c: write the listing (SPEC §40.1a)' USING ERRCODE = 'check_violation';
    END IF;`,
).join("\n")}
    RETURN NEW;
  END
  $f$`;

/** The area-rename refresh of OR-0c PR 2 (restored by `down`). */
const AREA_REFRESH_BEFORE = `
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
    UPDATE listings l SET updated_at = r.updated_at, property_id = l.property_id FROM refreshed r WHERE l.property_id = r.id;
    RETURN NULL;
  END
  $f$`;

/** The refresh touches only the listings of the properties in the renamed areas (their search columns). */
const AREA_REFRESH_AFTER = `
  CREATE OR REPLACE FUNCTION admin_areas_refresh_listing_search() RETURNS trigger
  LANGUAGE plpgsql AS $f$
  BEGIN
    UPDATE listings l SET property_id = l.property_id
      FROM properties p
     WHERE p.id = l.property_id
       AND p.admin_area_id IN (
         WITH RECURSIVE d AS (
           SELECT NEW.id AS id
           UNION
           SELECT a.id FROM admin_areas a JOIN d ON a.parent_id = d.id
         ) SELECT id FROM d);
    RETURN NULL;
  END
  $f$`;

const one = async (knex: Knex, sql: string): Promise<number> => Number((await knex.raw<{ rows: Array<{ n: string | number }> }>(sql)).rows[0]?.n ?? 0);

/** Runs `work` in the caller's transaction, or in one of its own (tests call `up` / `down` on the pool: the temp table and the paused triggers need one connection, and a failure must leave nothing half done). */
const inTransaction = (knex: Knex, work: (k: Knex) => Promise<void>): Promise<void> =>
  (knex as Knex & { isTransaction?: boolean }).isTransaction ? work(knex) : knex.transaction((trx) => work(trx));

export const up = (knex: Knex): Promise<void> => inTransaction(knex, upIn);
export const down = (knex: Knex): Promise<void> => inTransaction(knex, downIn);

async function upIn(knex: Knex): Promise<void> {
  // ── Own ids ──────────────────────────────────────────────────────────────
  const top = await one(knex, "SELECT greatest(coalesce((SELECT max(id) FROM listings), 0), coalesce((SELECT max(id) FROM properties), 0)) AS n");
  await knex.raw("CREATE SEQUENCE listings_id_seq AS integer OWNED BY listings.id");
  await knex.raw("SELECT setval('listings_id_seq', ?, false)", [top + 1]);
  await knex.raw("ALTER TABLE listings ALTER COLUMN id SET DEFAULT nextval('listings_id_seq')");
  await knex.raw("SELECT setval(pg_get_serial_sequence('properties', 'id'), ?, false)", [top + 1 + PROPERTY_ID_GAP]);
  await knex.raw("CREATE TABLE listing_contract (id smallint PRIMARY KEY CHECK (id = 1), first_new_property_id integer NOT NULL, cut_at timestamptz NOT NULL DEFAULT now())");
  await knex.raw("INSERT INTO listing_contract (id, first_new_property_id) VALUES (1, ?)", [top + 1 + PROPERTY_ID_GAP]);

  // ── listing_id written by each module ────────────────────────────────────
  for (const table of LISTING_LEVEL) await knex.raw("DROP TRIGGER IF EXISTS ?? ON ??", [`${table}_listing_id`, table]);
  const leftover = await one(knex, "SELECT count(*) AS n FROM pg_trigger WHERE tgfoid = 'listing_id_from_property'::regproc");
  if (leftover) throw new Error(`listings_own_ids: ${leftover} triggers still use listing_id_from_property`);
  await knex.raw("DROP FUNCTION listing_id_from_property()");
  for (const table of NOT_NULL_LISTING_ID) await knex.raw("ALTER TABLE ?? ALTER COLUMN listing_id SET NOT NULL", [table]);
  for (const k of LISTING_KEYS) {
    if (k.deferred) await knex.raw(`ALTER TABLE ?? ADD CONSTRAINT ?? UNIQUE (${k.columns}) DEFERRABLE INITIALLY DEFERRED`, [k.table, k.name]);
    else await knex.raw(`CREATE UNIQUE INDEX ?? ON ?? (${k.columns})`, [k.name, k.table]);
  }

  // ── The offer columns of properties: frozen ──────────────────────────────
  await knex.raw("DROP TRIGGER properties_currency ON properties");
  await knex.raw("DROP TRIGGER properties_search ON properties");
  await knex.raw(AREA_REFRESH_AFTER);
  for (const c of FROZEN) await knex.raw("ALTER TABLE properties ALTER COLUMN ?? DROP NOT NULL, ALTER COLUMN ?? DROP DEFAULT", [c, c]);
  await knex.raw(FROZEN_FN);
  await knex.raw("CREATE TRIGGER properties_offer_frozen BEFORE INSERT OR UPDATE ON properties FOR EACH ROW EXECUTE FUNCTION properties_offer_frozen()");

  // ── listings: its own rules ──────────────────────────────────────────────
  for (const [name, expr] of LISTING_CHECKS) await knex.raw(`ALTER TABLE listings ADD CONSTRAINT ?? CHECK (${expr})`, [name]);
  await knex.raw(`
    CREATE FUNCTION listings_location_required() RETURNS trigger LANGUAGE plpgsql AS $f$
    BEGIN
      IF TG_TABLE_NAME = 'listings' THEN
        IF NEW.status NOT IN ('draft', 'returned')
           AND EXISTS (SELECT 1 FROM properties p WHERE p.id = NEW.property_id AND (p.point IS NULL OR p.display_point IS NULL)) THEN
          RAISE EXCEPTION 'listing % is % without a location', NEW.id, NEW.status USING ERRCODE = 'check_violation';
        END IF;
      ELSIF (NEW.point IS NULL OR NEW.display_point IS NULL)
            AND EXISTS (SELECT 1 FROM listings l WHERE l.property_id = NEW.id AND l.status NOT IN ('draft', 'returned')) THEN
        RAISE EXCEPTION 'property % lost its location while a listing of it is submitted', NEW.id USING ERRCODE = 'check_violation';
      END IF;
      RETURN NULL;
    END
    $f$`);
  await knex.raw(`CREATE CONSTRAINT TRIGGER listings_location_required AFTER INSERT OR UPDATE OF status, property_id ON listings
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION listings_location_required()`);
  await knex.raw(`CREATE CONSTRAINT TRIGGER properties_listing_location_required AFTER UPDATE OF point, display_point ON properties
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION listings_location_required()`);
  // The purpose follows listing type and rent period until 10b asks it (§40.1a; the rule syncListings applied).
  await knex.raw(`
    CREATE FUNCTION listings_purpose() RETURNS trigger LANGUAGE plpgsql AS $f$
    BEGIN
      IF TG_OP = 'INSERT' OR NEW.listing_type IS DISTINCT FROM OLD.listing_type OR NEW.rent_period IS DISTINCT FROM OLD.rent_period THEN
        NEW.listing_purpose := CASE NEW.listing_type
          WHEN 'sale' THEN 'sale'
          WHEN 'exchange' THEN 'exchange'
          WHEN 'rent' THEN CASE WHEN NEW.rent_period IN ('daily', 'weekly') THEN 'short_term_rent' ELSE 'annual_lease' END
        END;
      END IF;
      RETURN NEW;
    END
    $f$`);
  await knex.raw("CREATE TRIGGER listings_purpose BEFORE INSERT OR UPDATE ON listings FOR EACH ROW EXECUTE FUNCTION listings_purpose()");
  await knex.raw("CREATE TRIGGER listings_updated_at BEFORE UPDATE ON listings FOR EACH ROW EXECUTE FUNCTION set_updated_at()");
}

async function downIn(knex: Knex): Promise<void> {
  // The double write needs one listing per property with the property's id.
  const notOne = await one(knex, "SELECT count(*) AS n FROM properties p WHERE (SELECT count(*) FROM listings l WHERE l.property_id = p.id) <> 1");
  if (notOne) {
    throw new Error(`listings_own_ids down: ${notOne} properties have no listing or more than one; restore the pre-deploy backup instead (SPEC §40.1a).`);
  }
  const taken = await one(
    knex,
    `SELECT count(*) AS n FROM listings l JOIN properties p ON p.id = l.id
      WHERE l.id <> l.property_id AND NOT EXISTS (SELECT 1 FROM listings o WHERE o.property_id = p.id AND o.id <> o.property_id)`,
  );
  if (taken) throw new Error(`listings_own_ids down: ${taken} listings have the id of another property; restore the pre-deploy backup instead.`);

  // ── listings: back to the OR-0a table ────────────────────────────────────
  await knex.raw("DROP TRIGGER listings_updated_at ON listings");
  await knex.raw("DROP TRIGGER listings_purpose ON listings");
  await knex.raw("DROP FUNCTION listings_purpose()");
  await knex.raw("DROP TRIGGER properties_listing_location_required ON properties");
  await knex.raw("DROP TRIGGER listings_location_required ON listings");
  await knex.raw("DROP FUNCTION listings_location_required()");
  for (const [name] of LISTING_CHECKS) await knex.raw("ALTER TABLE listings DROP CONSTRAINT ??", [name]);
  await knex.raw("DROP TRIGGER properties_offer_frozen ON properties");
  await knex.raw("DROP FUNCTION properties_offer_frozen()");

  // ── Each property takes its listing's id again ───────────────────────────
  await renumberProperties(knex);

  // ── The offer columns of properties: copied back from the listings ───────
  await knex.raw(AREA_REFRESH_BEFORE);
  await knex.raw(`CREATE TRIGGER properties_search BEFORE INSERT OR UPDATE OF title_ar, title_en, description_ar, description_en, admin_area_id ON properties
    FOR EACH ROW EXECUTE FUNCTION properties_search_columns()`);
  await knex.raw("CREATE TRIGGER properties_currency BEFORE INSERT OR UPDATE OF country_code, currency ON properties FOR EACH ROW EXECUTE FUNCTION set_property_currency()");
  await knex.raw("ALTER TABLE properties DISABLE TRIGGER properties_updated_at");
  await knex.raw(`UPDATE properties p SET ${COPIED_BACK.map((c) => `${c} = l.${c}`).join(", ")} FROM listings l WHERE l.id = p.id`);
  await knex.raw("ALTER TABLE properties ENABLE TRIGGER properties_updated_at");
  for (const c of FROZEN) {
    const b = BEFORE[c];
    if (b?.default) await knex.raw(`ALTER TABLE properties ALTER COLUMN ?? SET DEFAULT ${b.default}`, [c]);
    if (b?.notNull) await knex.raw("ALTER TABLE properties ALTER COLUMN ?? SET NOT NULL", [c]);
  }

  // ── listing_id kept by the trigger again ─────────────────────────────────
  for (const k of LISTING_KEYS) {
    if (k.deferred) await knex.raw("ALTER TABLE ?? DROP CONSTRAINT ??", [k.table, k.name]);
    else await knex.raw("DROP INDEX ??", [k.name]);
  }
  for (const table of NOT_NULL_LISTING_ID) await knex.raw("ALTER TABLE ?? ALTER COLUMN listing_id DROP NOT NULL", [table]);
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
    await knex.raw("CREATE TRIGGER ?? BEFORE INSERT OR UPDATE OF property_id ON ?? FOR EACH ROW EXECUTE FUNCTION listing_id_from_property()", [`${table}_listing_id`, table]);
  }

  // ── Ids: listings without a sequence, properties continuing from the top ─
  await knex.raw("DROP TABLE listing_contract");
  await knex.raw("ALTER TABLE listings ALTER COLUMN id DROP DEFAULT");
  await knex.raw("DROP SEQUENCE listings_id_seq");
  const top = await one(knex, "SELECT coalesce(max(id), 0) AS n FROM properties");
  await knex.raw("SELECT setval(pg_get_serial_sequence('properties', 'id'), ?, false)", [top + 1]);
}

/**
 * Gives every property whose listing has another id that listing's id, and moves every reference with it: the
 * foreign keys to `properties` are dropped for the move and added back unchanged (the tables' own triggers are
 * paused for it, so append-only rows and `updated_at` stay as they were). Two steps through negative ids, so
 * ids that swap places cannot collide. Non-key mentions of a property id (audit entries) keep the old number.
 */
async function renumberProperties(knex: Knex): Promise<void> {
  const moves = await one(knex, "SELECT count(*) AS n FROM listings WHERE id <> property_id");
  if (!moves) return;
  const fks = (
    await knex.raw<{ rows: Array<{ table: string; name: string; column: string; def: string }> }>(`
      SELECT c.conrelid::regclass::text AS table, c.conname AS name, a.attname AS column, pg_get_constraintdef(c.oid) AS def
        FROM pg_constraint c
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
       WHERE c.contype = 'f' AND c.confrelid = 'properties'::regclass AND cardinality(c.conkey) = 1
       ORDER BY 1, 2`)
  ).rows;
  await knex.raw("CREATE TEMP TABLE property_moves ON COMMIT DROP AS SELECT property_id AS old_id, id AS new_id FROM listings WHERE id <> property_id");
  for (const fk of fks) await knex.raw("ALTER TABLE ?? DROP CONSTRAINT ??", [fk.table, fk.name]);
  const tables = [...new Set(["properties", ...fks.map((f) => f.table)])];
  for (const t of tables) await knex.raw("ALTER TABLE ?? DISABLE TRIGGER USER", [t]);
  const step = async (from: string, to: string) => {
    await knex.raw(`UPDATE properties t SET id = ${to} FROM property_moves m WHERE t.id = ${from}`);
    for (const fk of fks) await knex.raw(`UPDATE ?? t SET ?? = ${to} FROM property_moves m WHERE t.?? = ${from}`, [fk.table, fk.column, fk.column]);
  };
  await step("m.old_id", "-m.old_id");
  await step("-m.old_id", "m.new_id");
  // The moved rows queued checks of their deferred foreign keys to listings: run them now, before the triggers come back.
  await knex.raw("SET CONSTRAINTS ALL IMMEDIATE");
  for (const t of tables) await knex.raw("ALTER TABLE ?? ENABLE TRIGGER USER", [t]);
  for (const fk of fks) await knex.raw(`ALTER TABLE ?? ADD CONSTRAINT ?? ${fk.def}`, [fk.table, fk.name]);
}
