/** The journeys' own database: DATABASE_URL_TEST's server, database aqar_e2e_test (never the dev or test database). */
export function e2eDatabaseUrl(): string {
  const base = process.env.DATABASE_URL_TEST;
  if (!base) throw new Error("DATABASE_URL_TEST is not set (see .env.example): the journeys use its server.");
  const url = new URL(base);
  url.pathname = "/aqar_e2e_test";
  return url.toString();
}
