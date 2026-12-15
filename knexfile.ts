import "dotenv/config";
import type { Knex } from "knex";
import pg from "pg";

// DATE (OID 1082) comes back as the "YYYY-MM-DD" string, not a JS Date at local midnight: a Date read on a server east of
// UTC (Jordan, UTC+3) turned into the previous day through toISOString(). Timestamps (timestamptz) are unchanged.
pg.types.setTypeParser(pg.types.builtins.DATE, (value: string) => value);

const config: Knex.Config = {
  client: "pg",
  connection: process.env.DATABASE_URL,
  pool: { min: 0, max: 10 },
  migrations: {
    directory: "./server/kernel/db/migrations",
    extension: "ts",
    loadExtensions: [".ts"],
  },
  seeds: {
    directory: "./server/db/seeds",
    extension: "ts",
    loadExtensions: [".ts"],
  },
};

export default config;
