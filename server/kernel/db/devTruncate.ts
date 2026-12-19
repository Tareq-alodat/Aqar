import type { Knex } from "knex";
import { currentAppEnv } from "../appEnv";

/**
 * Empties tables for the dev seed and the database tests only.
 *
 * `status_history` and `audit_log` are append-only: their triggers reject
 * UPDATE, DELETE and TRUNCATE, and `TRUNCATE … CASCADE` from `users` reaches
 * them. The schema has no bypass; instead this sets
 * `session_replication_role = replica` for one transaction, which skips
 * ordinary triggers and which PostgreSQL allows only to superusers (the dev
 * Docker and CI roles). The production application role is not a superuser
 * (SPEC §16), so this cannot work there — and it refuses to run in production
 * anyway.
 */
export async function truncateForDev(knex: Knex, tables: string[]): Promise<void> {
  // Keyed on APP_ENV (server/kernel/appEnv.ts): staging runs NODE_ENV=production but may reseed its demo data.
  if (currentAppEnv() === "production") throw new Error("Refusing to truncate tables: APP_ENV is production.");
  for (const t of tables) if (!/^[a-z_]+$/.test(t)) throw new Error(`Unexpected table name "${t}"`);
  await knex.transaction(async (trx) => {
    await trx.raw("SET LOCAL session_replication_role = replica");
    await trx.raw(`TRUNCATE ${tables.join(", ")} RESTART IDENTITY CASCADE`);
    // Since OR-0c PR 5a a property has no user column, so a cascade from `users` (or `organizations`) empties
    // `listings` but no longer reaches `properties`, which would be left without a listing. Empty them too, as the
    // old `properties.owner_id` foreign key did (SPEC §40.1a: a property exists only with its listings).
    const left = (
      await trx.raw<{ rows: Array<{ split: boolean }> }>(
        `SELECT to_regclass('listings') IS NOT NULL AND to_regclass('properties') IS NOT NULL AS split`,
      )
    ).rows[0]?.split;
    if (left) {
      const r = await trx.raw<{ rows: Array<{ empty: boolean }> }>(
        "SELECT NOT EXISTS (SELECT 1 FROM listings) AND EXISTS (SELECT 1 FROM properties) AS empty",
      );
      if (r.rows[0]?.empty) await trx.raw("TRUNCATE properties RESTART IDENTITY CASCADE");
    }
  });
}
