import type { Knex } from "knex";

/**
 * Asking-price snapshots (SPEC §28.7): the start of the indicator history, with only what exists
 * today — asking price, currency, status, area and type, per event (`published`, `price_changed`,
 * `closed`) with its time. Milestone 12b adds the indicator columns and the `monthly` event.
 *
 * - Written by a trigger on `properties`, so every code path is covered (approval, bulk approval,
 *   staff edits, an accepted price proposal, archive, a completed deal later):
 *   - `published`: the status becomes `published` (also back from `reserved`);
 *   - `price_changed`: the asking price changes on a listing that has been on the market
 *     (`published_at` set) — not in the same statement as `published`, which already carries it;
 *   - `closed`: the status becomes `archived`, `sold` or `rented` on a listing that has been on the market.
 * - Append-only (the same triggers as `audit_log`), staff-only: no API, page or loader reads it.
 * - Backfill: one `published` row per listing published now, at its `published_at`.
 */

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable("listing_indicator_snapshots", (t) => {
    t.bigIncrements("id");
    // RESTRICT: a cascade would DELETE append-only rows (only never-published drafts are ever deleted).
    t.integer("property_id").notNullable().references("id").inTable("properties").onDelete("RESTRICT");
    t.text("event").notNullable();
    t.timestamp("event_at", { useTz: true }).notNullable().defaultTo(knex.fn.now());
    // Null only for exchange listings (no price, SPEC §4.1).
    t.decimal("asking_price", 14, 3);
    t.specificType("currency", "char(3)").notNullable();
    t.text("status").notNullable();
    t.integer("admin_area_id").references("id").inTable("admin_areas").onDelete("RESTRICT");
    t.text("property_type").notNullable();
    t.check("event IN ('published', 'price_changed', 'closed')", [], "listing_indicator_snapshots_event");
    t.index(["property_id", "event_at"]);
    t.index(["admin_area_id", "property_type", "event_at"]);
  });

  await knex.raw(`CREATE TRIGGER listing_indicator_snapshots_no_change BEFORE UPDATE OR DELETE ON listing_indicator_snapshots FOR EACH ROW EXECUTE FUNCTION aqar_append_only()`);
  await knex.raw(`CREATE TRIGGER listing_indicator_snapshots_no_truncate BEFORE TRUNCATE ON listing_indicator_snapshots FOR EACH STATEMENT EXECUTE FUNCTION aqar_append_only()`);

  await knex.raw(`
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
    $$ LANGUAGE plpgsql
  `);
  await knex.raw(`
    CREATE TRIGGER properties_indicator_snapshot AFTER INSERT OR UPDATE OF status, price ON properties
      FOR EACH ROW EXECUTE FUNCTION properties_indicator_snapshot()
  `);

  // Backfill: the listings on the market now, once each, at the time they were published.
  await knex.raw(`
    INSERT INTO listing_indicator_snapshots (property_id, event, event_at, asking_price, currency, status, admin_area_id, property_type)
    SELECT id, 'published', COALESCE(published_at, now()), price, currency, status, admin_area_id, property_type
      FROM properties WHERE status = 'published' ORDER BY id
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw("DROP TRIGGER properties_indicator_snapshot ON properties");
  await knex.raw("DROP FUNCTION properties_indicator_snapshot()");
  await knex.schema.dropTable("listing_indicator_snapshots");
}
