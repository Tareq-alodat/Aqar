/**
 * Before the journeys' server starts: recreate aqar_e2e_test, migrate it and seed it with the test seed
 * (scenario listings, placeholder photos, no network) plus the synthetic test markets. Run by playwright.config.ts's webServer command.
 */
import knexFactory from "knex";
import config from "../knexfile";
import { seed, TEST_SEED } from "../server/db/seeds/01_dev_data";
import { e2eDatabaseUrl } from "./database";

const url = new URL(e2eDatabaseUrl());
const name = url.pathname.slice(1);
if (!/^[a-z0-9_]+_test$/.test(name)) throw new Error(`Refusing to prepare "${name}": the e2e database name must end in _test`);
const admin = new URL(url);
admin.pathname = "/postgres";
const server = knexFactory({ client: "pg", connection: admin.toString(), pool: { min: 0, max: 1 } });
try {
  await server.raw(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await server.raw(`CREATE DATABASE "${name}"`);
} finally {
  await server.destroy();
}
const db = knexFactory({ ...config, connection: url.toString(), pool: { min: 0, max: 4 } });
try {
  await db.migrate.latest();
  // The journeys also see the demo buildings (one building pin for several units, SPEC §4.3), and the test markets
  // Kuwait, Egypt and Germany (switched on in this database only) for the country switch (SPEC §2.1, §5.2).
  await seed(db, { ...TEST_SEED, buildings: true, markets: ["KW", "EG", "DE"] });
} finally {
  await db.destroy();
}
console.log(`e2e database ready: ${name}`);
