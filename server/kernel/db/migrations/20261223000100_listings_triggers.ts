import type { Knex } from "knex";

/**
 * OR-0c PR 2 (SPEC §40.1a, "contract"): the triggers that derive offer data move from `properties` to `listings`.
 * Nothing is dropped from `properties` here (no column drop before the owner's OK, OR-0c plan PRs 5a/5b).
 *
 * - **Asking-price snapshots** (SPEC §28.7): `listings_indicator_snapshot` fires on `listings` (status and price
 *   are offer columns) and replaces `properties_indicator_snapshot`. Same events and rules; the asset's
 *   `admin_area_id` / `property_type` are read from the listing's property; it writes `listing_id` and the
 *   denormalised `property_id` itself. While the double write lasts the listing row is written by `syncListings` in
 *   the same transaction as the property, so the events and their times are the same as before.
 * - **Currency** (CLAUDE.md rule 5): `listings_currency` sets `listings.currency` from the property's country on
 *   every insert and on any change of `currency` or `property_id`; `properties_country_currency` re-derives it when a
 *   property's country changes. `properties_currency` stays until `properties.currency` is dropped (PR 5a).
 * - **Text search** (SPEC §5.6): `listings.search_tsv` / `search_norm`, kept by `listings_search` from the listing's
 *   texts and its property's area path (the same function body as `properties_search_columns`), with the same
 *   GIN indexes. An area rename or move still re-indexes (`admin_areas_refresh_listing_search` now refreshes the
 *   listings too), and so does a change of a property's area (`properties_area_listing_search`). The columns are
 *   backfilled by copying `properties`' (same inputs, same function), so the search order cannot change. The
 *   search module reads the listing's columns from now on; `properties.search_tsv` / `search_norm` and their
 *   trigger stay, unread, until PR 5a.
 */

const SEARCH_BODY = `
    DECLARE
      t_ar text;
      t_en text;
      d_ar text;
      d_en text;
      path_ar text;
      path_en text;
      area_id int;
    BEGIN
      SELECT p.admin_area_id INTO area_id FROM properties p WHERE p.id = NEW.property_id;
      t_ar := aqar_strip_contacts(aqar_normalize_ar(coalesce(NEW.title_ar, '')));
      t_en := aqar_strip_contacts(aqar_normalize_ar(coalesce(NEW.title_en, '')));
      d_ar := aqar_strip_contacts(aqar_normalize_ar(coalesce(NEW.description_ar, '')));
      d_en := aqar_strip_contacts(aqar_normalize_ar(coalesce(NEW.description_en, '')));

      WITH RECURSIVE up AS (
        SELECT id, parent_id, name_ar, name_en, 0 AS depth FROM admin_areas WHERE id = area_id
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
    END`;

/** The area-rename refresh as OR-0a left it (restored by `down`). */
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
    UPDATE listings l SET updated_at = r.updated_at FROM refreshed r WHERE l.id = r.id;
    RETURN NULL;
  END
  $f$`;

/**
 * The same refresh, now also re-indexing the listings of those properties: `property_id = property_id` fires
 * `listings_search`. `updated_at` is still copied, so the parity check keeps agreeing (listings has no updated_at
 * trigger). The properties' own update is kept while their (unread) search columns exist.
 */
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
    UPDATE listings l SET updated_at = r.updated_at, property_id = l.property_id FROM refreshed r WHERE l.property_id = r.id;
    RETURN NULL;
  END
  $f$`;

const SNAPSHOT_BEFORE = `
  CREATE FUNCTION properties_indicator_snapshot() RETURNS trigger AS $$
  DECLARE
    ev text := NULL;
  BEGIN
    IF NEW.status = 'published' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'published') THEN
      ev := 'published';
    ELSIF NEW.status IN ('archived', 'sold', 'rented') AND TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status
          AND NEW.published_at IS NOT NULL THEN
      ev := 'closed';
    ELSIF TG_OP = 'UPDATE' AND NEW.price IS DISTINCT FROM OLD.price AND NEW.published_at IS NOT NULL THEN
      ev := 'price_changed';
    END IF;
    IF ev IS NOT NULL THEN
      INSERT INTO listing_indicator_snapshots (property_id, event, asking_price, currency, status, admin_area_id, property_type)
      VALUES (NEW.id, ev, NEW.price, NEW.currency, NEW.status, NEW.admin_area_id, NEW.property_type);
    END IF;
    RETURN NULL;
  END;
  $$ LANGUAGE plpgsql`;

export async function up(knex: Knex): Promise<void> {
  // ── Asking-price snapshots ───────────────────────────────────────────────
  await knex.raw("DROP TRIGGER properties_indicator_snapshot ON properties");
  await knex.raw("DROP FUNCTION properties_indicator_snapshot()");
  await knex.raw(`
    CREATE FUNCTION listings_indicator_snapshot() RETURNS trigger AS $$
    DECLARE
      ev text := NULL;
      area_id int;
      ptype text;
    BEGIN
      IF NEW.status = 'published' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'published') THEN
        ev := 'published';
      ELSIF NEW.status IN ('archived', 'sold', 'rented') AND TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status
            AND NEW.published_at IS NOT NULL THEN
        ev := 'closed';
      ELSIF TG_OP = 'UPDATE' AND NEW.price IS DISTINCT FROM OLD.price AND NEW.published_at IS NOT NULL THEN
        ev := 'price_changed';
      END IF;
      IF ev IS NOT NULL THEN
        SELECT p.admin_area_id, p.property_type INTO area_id, ptype FROM properties p WHERE p.id = NEW.property_id;
        INSERT INTO listing_indicator_snapshots (listing_id, property_id, event, asking_price, currency, status, admin_area_id, property_type)
        VALUES (NEW.id, NEW.property_id, ev, NEW.price, NEW.currency, NEW.status, area_id, ptype);
      END IF;
      RETURN NULL;
    END;
    $$ LANGUAGE plpgsql
  `);
  await knex.raw(`
    CREATE TRIGGER listings_indicator_snapshot AFTER INSERT OR UPDATE OF status, price ON listings
      FOR EACH ROW EXECUTE FUNCTION listings_indicator_snapshot()
  `);

  // ── Currency ─────────────────────────────────────────────────────────────
  await knex.raw(`
    CREATE FUNCTION set_listing_currency() RETURNS trigger AS $$
    BEGIN
      SELECT c.currency INTO NEW.currency
        FROM properties p JOIN countries c ON c.code = p.country_code
       WHERE p.id = NEW.property_id;
      IF NEW.currency IS NULL THEN
        RAISE EXCEPTION 'No currency for the country of property %', NEW.property_id;
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql
  `);
  await knex.raw(
    "CREATE TRIGGER listings_currency BEFORE INSERT OR UPDATE OF currency, property_id ON listings FOR EACH ROW EXECUTE FUNCTION set_listing_currency()",
  );
  await knex.raw(`
    CREATE FUNCTION properties_country_listing_currency() RETURNS trigger AS $$
    BEGIN
      UPDATE listings SET currency = NULL WHERE property_id = NEW.id;
      RETURN NULL;
    END;
    $$ LANGUAGE plpgsql
  `);
  await knex.raw(`
    CREATE TRIGGER properties_country_currency AFTER UPDATE OF country_code ON properties
      FOR EACH ROW WHEN (OLD.country_code IS DISTINCT FROM NEW.country_code)
      EXECUTE FUNCTION properties_country_listing_currency()
  `);

  // ── Text search ──────────────────────────────────────────────────────────
  await knex.raw(`
    ALTER TABLE listings
      ADD COLUMN search_tsv tsvector NOT NULL DEFAULT ''::tsvector,
      ADD COLUMN search_norm text NOT NULL DEFAULT ''
  `);
  await knex.raw(`CREATE FUNCTION listings_search_columns() RETURNS trigger LANGUAGE plpgsql AS $f$ ${SEARCH_BODY} $f$`);
  await knex.raw(`
    CREATE TRIGGER listings_search
      BEFORE INSERT OR UPDATE OF title_ar, title_en, description_ar, description_en, property_id ON listings
      FOR EACH ROW EXECUTE FUNCTION listings_search_columns()
  `);
  await knex.raw(`
    CREATE FUNCTION properties_area_listing_search() RETURNS trigger LANGUAGE plpgsql AS $f$
    BEGIN
      UPDATE listings SET property_id = property_id WHERE property_id = NEW.id;
      RETURN NULL;
    END
    $f$
  `);
  await knex.raw(`
    CREATE TRIGGER properties_area_listing_search AFTER UPDATE OF admin_area_id ON properties
      FOR EACH ROW WHEN (OLD.admin_area_id IS DISTINCT FROM NEW.admin_area_id)
      EXECUTE FUNCTION properties_area_listing_search()
  `);
  await knex.raw(AREA_REFRESH_AFTER);

  // Backfill from the property rows (same inputs, same function). User triggers off so nothing else moves
  // (no snapshot, no currency or search re-derivation, no updated_at).
  await knex.raw("ALTER TABLE listings DISABLE TRIGGER USER");
  await knex.raw(`
    UPDATE listings l SET search_tsv = p.search_tsv, search_norm = p.search_norm
      FROM properties p WHERE p.id = l.property_id
  `);
  await knex.raw("ALTER TABLE listings ENABLE TRIGGER USER");
  await knex.raw("CREATE INDEX listings_search_tsv ON listings USING GIN (search_tsv)");
  await knex.raw("CREATE INDEX listings_search_norm_trgm ON listings USING GIN (search_norm gin_trgm_ops)");
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(AREA_REFRESH_BEFORE);
  await knex.raw("DROP TRIGGER IF EXISTS properties_area_listing_search ON properties");
  await knex.raw("DROP FUNCTION IF EXISTS properties_area_listing_search()");
  await knex.raw("DROP TRIGGER IF EXISTS listings_search ON listings");
  await knex.raw("DROP FUNCTION IF EXISTS listings_search_columns()");
  await knex.raw("DROP INDEX IF EXISTS listings_search_norm_trgm");
  await knex.raw("DROP INDEX IF EXISTS listings_search_tsv");
  await knex.raw("ALTER TABLE listings DROP COLUMN IF EXISTS search_tsv, DROP COLUMN IF EXISTS search_norm");

  await knex.raw("DROP TRIGGER IF EXISTS properties_country_currency ON properties");
  await knex.raw("DROP FUNCTION IF EXISTS properties_country_listing_currency()");
  await knex.raw("DROP TRIGGER IF EXISTS listings_currency ON listings");
  await knex.raw("DROP FUNCTION IF EXISTS set_listing_currency()");

  await knex.raw("DROP TRIGGER IF EXISTS listings_indicator_snapshot ON listings");
  await knex.raw("DROP FUNCTION IF EXISTS listings_indicator_snapshot()");
  await knex.raw(SNAPSHOT_BEFORE);
  await knex.raw(`
    CREATE TRIGGER properties_indicator_snapshot AFTER INSERT OR UPDATE OF status, price ON properties
      FOR EACH ROW EXECUTE FUNCTION properties_indicator_snapshot()
  `);
}
