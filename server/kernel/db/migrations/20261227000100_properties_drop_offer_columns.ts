import type { Knex } from "knex";

/**
 * OR-0c PR 5a (SPEC §40.1a, "contract"): the offer columns of `properties` are dropped. Since PR 4 (migration
 * `…_listings_own_ids`) they were frozen: nothing wrote them (trigger `properties_offer_frozen`), nothing read them
 * (`npm run check:architecture`, category `properties-offer-column`, and the poison DB test), and the old rows only
 * kept their last double-written copy of what their listing holds. The offer lives on `listings` alone; a property
 * is the physical asset and has no user, organization, status or price column at all.
 *
 * Dropped with the columns: their checks, foreign keys and indexes (among them the old search indexes on
 * `search_tsv` / `search_norm`), the trigger `properties_offer_frozen` and its function, the two trigger functions
 * PR 4 left without a trigger (`properties_search_columns`, `set_property_currency`; kept so far only for PR 4's
 * `down`), and `listing_contract`, whose cut served only the check that nothing wrote the frozen columns. The index on
 * the lister's phone hash (SPEC §8) moves to `listings.owner_phone_hash`, where OR-0a never added one.
 *
 * **Up refuses** (counts only, nothing changed) when dropping would lose an offer that is not on a listing: a
 * property created after the cut that holds an offer value (something wrote the frozen columns: look into it
 * first), or a property with offer values and no listing that is not a merged-away row (`merged_into_id`).
 *
 * **Down** gives the schema of PR 4 back: the columns nullable without a default, their checks, foreign keys and
 * indexes, the frozen trigger, the two functions and `listing_contract` with its cut at the next property id (so
 * every property stays "before the cut", as PR 4's check expects). The columns come back empty: their old values
 * were a stale copy that nothing read, and PR 4's own `down` copies every offer back from the listings. Down
 * loses nothing, so it never refuses.
 */

/** The offer columns of `properties` and the old search index, with their types, in PR 4's order (its frozen trigger checks them in this order). */
const COLUMNS: ReadonlyArray<readonly [string, string]> = [
  ["organization_id", "integer"],
  ["owner_id", "integer"],
  ["listing_type", "text"],
  ["rent_period", "text"],
  ["price", "numeric(14,3)"],
  ["currency", "character(3)"],
  ["price_state", "text"],
  ["ownership_status", "text"],
  ["shared_fraction_numerator", "integer"],
  ["shared_fraction_denominator", "integer"],
  ["shared_co_owners_count", "integer"],
  ["lister_type", "text"],
  ["registration_fee_exempt", "boolean"],
  ["title_ar", "text"],
  ["title_en", "text"],
  ["description_ar", "text"],
  ["description_en", "text"],
  ["assistant_filled", "jsonb"],
  ["owner_phone_encrypted", "text"],
  ["owner_phone_hash", "text"],
  ["offers_visibility", "text"],
  ["assigned_supervisor_id", "integer"],
  ["assigned_at", "timestamp with time zone"],
  ["supervisor_changed_by_lister", "boolean"],
  ["commission_payer_type", "text"],
  ["commission_terms_version", "text"],
  ["commission_terms_accepted_at", "timestamp with time zone"],
  ["commission_rate", "numeric(6,4)"],
  ["status", "text"],
  ["status_reason", "text"],
  ["returned_fields", "text[]"],
  ["returned_snapshot", "jsonb"],
  ["review_started_at", "timestamp with time zone"],
  ["review_reminded_at", "timestamp with time zone"],
  ["overdue_reassigned_at", "timestamp with time zone"],
  ["view_count", "integer"],
  ["slug", "text"],
  ["published_at", "timestamp with time zone"],
  ["search_tsv", "tsvector"],
  ["search_norm", "text"],
];

/** The checks and foreign keys of `properties` on those columns (dropped with them; `down` adds them back unchanged). */
const CONSTRAINTS: ReadonlyArray<readonly [string, string]> = [
  ["properties_assigned_at", 'CHECK (((assigned_supervisor_id IS NULL) OR (assigned_at IS NOT NULL)))'],
  ["properties_assigned_supervisor_id_foreign", 'FOREIGN KEY (assigned_supervisor_id) REFERENCES users(id) ON DELETE SET NULL'],
  ["properties_assistant_filled_shape", "CHECK ((jsonb_typeof(assistant_filled) = 'object'::text))"],
  ["properties_commission_payer_type_check", "CHECK ((commission_payer_type = ANY (ARRAY['agent'::text, 'owner'::text])))"],
  ["properties_commission_rate", 'CHECK ((((commission_rate IS NULL) = (commission_terms_version IS NULL)) AND ((commission_rate IS NULL) OR ((commission_rate > (0)::numeric) AND (commission_rate < (1)::numeric)))))'],
  ["properties_lister_type_check", "CHECK ((lister_type = ANY (ARRAY['developer'::text, 'owner'::text, 'broker'::text])))"],
  ["properties_listing_type_check", "CHECK ((listing_type = ANY (ARRAY['sale'::text, 'rent'::text, 'exchange'::text])))"],
  ["properties_location_required", "CHECK (((status = 'draft'::text) OR (status = 'returned'::text) OR ((point IS NOT NULL) AND (display_point IS NOT NULL))))"],
  ["properties_offers_visibility_check", "CHECK ((offers_visibility = ANY (ARRAY['public'::text, 'amounts_only'::text, 'private'::text])))"],
  ["properties_organization_id_foreign", 'FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT'],
  ["properties_owner_id_foreign", 'FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE RESTRICT'],
  ["properties_ownership_status_check", "CHECK ((ownership_status = ANY (ARRAY['full'::text, 'shared'::text])))"],
  ["properties_phone_pair", 'CHECK (((owner_phone_encrypted IS NULL) = (owner_phone_hash IS NULL)))'],
  ["properties_phone_required", "CHECK (((status = 'draft'::text) OR (owner_phone_encrypted IS NOT NULL)))"],
  ["properties_price_nonnegative", 'CHECK (((price IS NULL) OR (price >= (0)::numeric)))'],
  ["properties_price_required", "CHECK (((price IS NOT NULL) OR (listing_type = 'exchange'::text) OR ((status = 'draft'::text) OR (status = 'returned'::text))))"],
  ["properties_price_state_check", "CHECK ((price_state = ANY (ARRAY['fixed'::text, 'negotiable'::text, 'slightly_negotiable'::text, 'reduced'::text])))"],
  ["properties_published_at", "CHECK (((status <> 'published'::text) OR (published_at IS NOT NULL)))"],
  ["properties_rent_period", "CHECK (((listing_type = 'rent'::text) = (rent_period IS NOT NULL)))"],
  ["properties_rent_period_check", "CHECK ((rent_period = ANY (ARRAY['daily'::text, 'weekly'::text, 'monthly'::text, 'yearly'::text])))"],
  ["properties_returned_fields", "CHECK (((status <> 'returned'::text) OR (cardinality(returned_fields) > 0)))"],
  ["properties_shared_ownership_shape", "CHECK ((((ownership_status = 'shared'::text) OR ((shared_fraction_numerator IS NULL) AND (shared_fraction_denominator IS NULL) AND (shared_co_owners_count IS NULL))) AND ((shared_fraction_numerator IS NULL) = (shared_fraction_denominator IS NULL)) AND ((shared_fraction_numerator IS NULL) OR ((shared_fraction_numerator >= 1) AND (shared_fraction_numerator < shared_fraction_denominator) AND (shared_fraction_denominator <= 100000))) AND ((shared_co_owners_count IS NULL) OR ((shared_co_owners_count >= 2) AND (shared_co_owners_count <= 1000)))))"],
  ["properties_status_check", "CHECK ((status = ANY (ARRAY['draft'::text, 'pending'::text, 'published'::text, 'rejected'::text, 'returned'::text, 'reserved'::text, 'sold'::text, 'rented'::text, 'archived'::text])))"],
  ["properties_status_reason", "CHECK ((((status <> 'rejected'::text) AND (status <> 'returned'::text)) OR ((status_reason IS NOT NULL) AND (length(btrim(status_reason)) > 0))))"],
  ["properties_terms_pair", 'CHECK (((commission_terms_version IS NULL) = (commission_terms_accepted_at IS NULL)))'],
  ["properties_title_required", "CHECK (((status = 'draft'::text) OR (status = 'returned'::text) OR (title_ar IS NOT NULL) OR (title_en IS NOT NULL)))"],
  ["properties_view_count", 'CHECK ((view_count >= 0))'],
];

/** Their indexes (`down` creates them again). */
const INDEXES: readonly string[] = [
  "CREATE INDEX properties_assigned_supervisor_id_status_index ON properties USING btree (assigned_supervisor_id, status)",
  "CREATE INDEX properties_organization_id_index ON properties USING btree (organization_id)",
  "CREATE INDEX properties_owner_id_index ON properties USING btree (owner_id)",
  "CREATE INDEX properties_owner_phone_hash_index ON properties USING btree (owner_phone_hash)",
  "CREATE INDEX properties_owner_status ON properties USING btree (owner_id, status)",
  "CREATE INDEX properties_review_due ON properties USING btree (review_started_at) WHERE (status = 'pending'::text)",
  "CREATE INDEX properties_review_queue ON properties USING btree (status, assigned_supervisor_id, updated_at)",
  "CREATE INDEX properties_search ON properties USING btree (country_code, status, listing_type, property_type, price)",
  "CREATE INDEX properties_search_norm_trgm ON properties USING gin (search_norm gin_trgm_ops)",
  "CREATE INDEX properties_search_tsv ON properties USING gin (search_tsv)",
  "CREATE INDEX properties_status_published ON properties USING btree (status, published_at DESC)",
];

const FROZEN_FN = `
  CREATE FUNCTION properties_offer_frozen() RETURNS trigger LANGUAGE plpgsql AS $f$
  BEGIN
${COLUMNS.map(
  ([c]) => `    IF NEW.${c} IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.${c} IS DISTINCT FROM OLD.${c}) THEN
      RAISE EXCEPTION 'properties.${c} is read-only since OR-0c: write the listing (SPEC §40.1a)' USING ERRCODE = 'check_violation';
    END IF;`,
).join("\n")}
    RETURN NEW;
  END
  $f$`;

/** The trigger functions PR 4 left without a trigger; its `down` attaches them again. */
const SEARCH_FN = `
  CREATE FUNCTION properties_search_columns() RETURNS trigger LANGUAGE plpgsql AS $function$
    DECLARE
      t_ar text;
      t_en text;
      d_ar text;
      d_en text;
      path_ar text;
      path_en text;
    BEGIN
      t_ar := aqar_strip_contacts(aqar_normalize_ar(coalesce(NEW.title_ar, '')));
      t_en := aqar_strip_contacts(aqar_normalize_ar(coalesce(NEW.title_en, '')));
      d_ar := aqar_strip_contacts(aqar_normalize_ar(coalesce(NEW.description_ar, '')));
      d_en := aqar_strip_contacts(aqar_normalize_ar(coalesce(NEW.description_en, '')));

      WITH RECURSIVE up AS (
        SELECT id, parent_id, name_ar, name_en, 0 AS depth FROM admin_areas WHERE id = NEW.admin_area_id
        UNION ALL
        SELECT a.id, a.parent_id, a.name_ar, a.name_en, up.depth + 1
          FROM admin_areas a JOIN up ON a.id = up.parent_id
         WHERE up.depth < 10
      )
      SELECT coalesce(string_agg(aqar_normalize_ar(name_ar), ' ' ORDER BY depth), ''),
             coalesce(string_agg(aqar_normalize_ar(coalesce(name_en, '')), ' ' ORDER BY depth), '')
        INTO path_ar, path_en
        FROM up;

      NEW.search_tsv :=
           setweight(to_tsvector('arabic', t_ar), 'A')
        || setweight(to_tsvector('english', t_en), 'A')
        || setweight(to_tsvector('simple', t_ar || ' ' || t_en), 'A')
        || setweight(to_tsvector('arabic', path_ar), 'B')
        || setweight(to_tsvector('english', path_en), 'B')
        || setweight(to_tsvector('simple', path_ar || ' ' || path_en), 'B')
        || setweight(to_tsvector('arabic', d_ar), 'C')
        || setweight(to_tsvector('english', d_en), 'C')
        || setweight(to_tsvector('simple', d_ar || ' ' || d_en), 'D');
      NEW.search_norm := btrim(regexp_replace(concat_ws(' ', t_ar, t_en, path_ar, path_en), '[[:space:]]+', ' ', 'g'));
      RETURN NEW;
    END
    $function$`;
const CURRENCY_FN = `
  CREATE FUNCTION set_property_currency() RETURNS trigger LANGUAGE plpgsql AS $function$
    BEGIN
      SELECT currency INTO NEW.currency FROM countries WHERE code = NEW.country_code;
      RETURN NEW;
    END;
    $function$`;

const one = async (knex: Knex, sql: string): Promise<number> => Number((await knex.raw<{ rows: Array<{ n: string | number }> }>(sql)).rows[0]?.n ?? 0);

/** SQL: the property holds a value in at least one offer column. */
const HAS_OFFER = COLUMNS.map(([c]) => `p.${c} IS NOT NULL`).join(" OR ");

const inTransaction = (knex: Knex, work: (k: Knex) => Promise<void>): Promise<void> =>
  (knex as Knex & { isTransaction?: boolean }).isTransaction ? work(knex) : knex.transaction((trx) => work(trx));

export const up = (knex: Knex): Promise<void> => inTransaction(knex, upIn);
export const down = (knex: Knex): Promise<void> => inTransaction(knex, downIn);

async function upIn(knex: Knex): Promise<void> {
  const written = await one(
    knex,
    `SELECT count(*) AS n FROM properties p WHERE p.id >= (SELECT first_new_property_id FROM listing_contract WHERE id = 1) AND (${HAS_OFFER})`,
  );
  if (written) {
    throw new Error(`properties_drop_offer_columns: ${written} properties created after the cut hold offer values; find what wrote them before dropping the columns (SPEC §40.1a).`);
  }
  const orphan = await one(
    knex,
    `SELECT count(*) AS n FROM properties p
      WHERE p.merged_into_id IS NULL AND NOT EXISTS (SELECT 1 FROM listings l WHERE l.property_id = p.id) AND (${HAS_OFFER})`,
  );
  if (orphan) throw new Error(`properties_drop_offer_columns: ${orphan} properties hold offer values but have no listing; the offer would be lost.`);

  await knex.raw("DROP TRIGGER properties_offer_frozen ON properties");
  await knex.raw("DROP FUNCTION properties_offer_frozen()");
  await knex.raw("DROP FUNCTION properties_search_columns()");
  await knex.raw("DROP FUNCTION set_property_currency()");
  // Their checks, foreign keys and indexes go with the columns (none is referenced from outside the table).
  await knex.raw(`ALTER TABLE properties ${COLUMNS.map(([c]) => `DROP COLUMN ${c}`).join(", ")}`);
  await knex.raw("DROP TABLE listing_contract");
  // The lister's phone hash stays indexed (SPEC §8: "indexed, for search without decrypting"); the index was on properties.
  await knex.raw("CREATE INDEX listings_owner_phone_hash_index ON listings (owner_phone_hash)");
}

async function downIn(knex: Knex): Promise<void> {
  await knex.raw("DROP INDEX listings_owner_phone_hash_index");
  await knex.raw(`ALTER TABLE properties ${COLUMNS.map(([c, type]) => `ADD COLUMN ${c} ${type}`).join(", ")}`);
  for (const [name, def] of CONSTRAINTS) await knex.raw(`ALTER TABLE properties ADD CONSTRAINT ?? ${def}`, [name]);
  for (const sql of INDEXES) await knex.raw(sql);
  await knex.raw(SEARCH_FN);
  await knex.raw(CURRENCY_FN);
  await knex.raw(FROZEN_FN);
  await knex.raw("CREATE TRIGGER properties_offer_frozen BEFORE INSERT OR UPDATE ON properties FOR EACH ROW EXECUTE FUNCTION properties_offer_frozen()");
  // Every property is "before the cut" again: the next one created is the first after it.
  await knex.raw("CREATE TABLE listing_contract (id smallint PRIMARY KEY CHECK (id = 1), first_new_property_id integer NOT NULL, cut_at timestamptz NOT NULL DEFAULT now())");
  await knex.raw(`INSERT INTO listing_contract (id, first_new_property_id)
    SELECT 1, CASE WHEN is_called THEN last_value + 1 ELSE last_value END FROM properties_id_seq`);
}
