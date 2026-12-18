import type { Knex } from "knex";

/**
 * Listings whose country does not match their pin (SPEC §7, owner decision 2026-12-18): before this change every
 * new draft was created in Jordan, so a Kuwait pin could sit on a Jordan listing. Read-only: it only reports, so
 * the owner can decide on a fix. The pin's country is the country whose active areas cover it, else the country of
 * the nearest active area centroid within 5 km (the rule the map's "near me" and the wizard use), over every
 * country, active or not.
 */
export interface CountryReport {
  /** Listings with a pin. */
  withPin: number;
  /** Pin in another country than the listing's, by status and by (listing country → pin country). */
  mismatched: { total: number; byStatus: Record<string, number>; byPair: Record<string, number>; examples: Array<{ id: number; status: string; country: string; pinCountry: string }> };
  /** Pin in no country's areas (nor near one). */
  outsideAll: { total: number; byStatus: Record<string, number> };
}

const NEAR_M = 5000;

export async function listingCountryReport(db: Knex, limit = 20): Promise<CountryReport> {
  const rows = (
    await db.raw<{ rows: Array<{ id: number; status: string; country: string; pin_country: string | null }> }>(
      `SELECT l.id, l.status, btrim(p.country_code) AS country,
              coalesce(
                (SELECT btrim(a.country_code) FROM admin_areas a
                  WHERE a.is_active AND ST_Covers(a.boundary, p.point)
                  ORDER BY (a.country_code = p.country_code) DESC LIMIT 1),
                (SELECT btrim(a.country_code) FROM admin_areas a
                  WHERE a.is_active AND ST_DWithin(a.centroid, p.point, ?)
                  ORDER BY ST_Distance(a.centroid, p.point) LIMIT 1)
              ) AS pin_country
         FROM listings l JOIN properties p ON p.id = l.property_id
        WHERE p.point IS NOT NULL
        ORDER BY l.id`,
      [NEAR_M],
    )
  ).rows;
  const report: CountryReport = { withPin: rows.length, mismatched: { total: 0, byStatus: {}, byPair: {}, examples: [] }, outsideAll: { total: 0, byStatus: {} } };
  const bump = (m: Record<string, number>, k: string) => (m[k] = (m[k] ?? 0) + 1);
  for (const r of rows) {
    if (r.pin_country === null) {
      report.outsideAll.total++;
      bump(report.outsideAll.byStatus, r.status);
    } else if (r.pin_country !== r.country) {
      report.mismatched.total++;
      bump(report.mismatched.byStatus, r.status);
      bump(report.mismatched.byPair, `${r.country}→${r.pin_country}`);
      if (report.mismatched.examples.length < limit) report.mismatched.examples.push({ id: r.id, status: r.status, country: r.country, pinCountry: r.pin_country });
    }
  }
  return report;
}

export function formatCountryReport(r: CountryReport): string {
  const kv = (m: Record<string, number>) => Object.entries(m).map(([k, v]) => `${k} ${v}`).join(", ") || "none";
  return [
    `listings with a pin: ${r.withPin}`,
    `country ≠ pin's country: ${r.mismatched.total} (by status: ${kv(r.mismatched.byStatus)}; listing→pin: ${kv(r.mismatched.byPair)})`,
    ...r.mismatched.examples.map((e) => `  #${e.id} ${e.status}: listing ${e.country}, pin in ${e.pinCountry}`),
    `pin in no country: ${r.outsideAll.total} (by status: ${kv(r.outsideAll.byStatus)})`,
  ].join("\n");
}
