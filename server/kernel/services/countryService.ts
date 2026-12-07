import type { Knex } from "knex";

/** What the map page needs about a country (SPEC §2.1): currency for prices, default view. */
export interface CountryInfo {
  code: string;
  currency: string;
  currencyDecimals: number;
  center: { lng: number; lat: number };
  zoom: number;
}

export async function getCountry(db: Knex, code: string): Promise<CountryInfo | null> {
  const row = await db("countries")
    .where({ code, is_active: true })
    .first(
      "code",
      "currency",
      "currency_decimals",
      "default_zoom",
      db.raw("ST_X(default_center::geometry) AS lng"),
      db.raw("ST_Y(default_center::geometry) AS lat"),
    );
  if (!row) return null;
  return {
    code: row.code.trim(),
    currency: row.currency.trim(),
    currencyDecimals: row.currency_decimals,
    center: { lng: Number(row.lng), lat: Number(row.lat) },
    zoom: row.default_zoom,
  };
}

/** What submitting a listing needs about its country: phone prefix (masking), currency decimals (prices), commission rate (terms). */
export interface CountrySubmissionInfo {
  code: string;
  phonePrefix: string;
  currency: string;
  currencyDecimals: number;
  /** Default commission rate (no agreement). */
  commissionRate: number;
  /** Highest rate an agreement may set (SPEC §19; Jordan 5 %). */
  commissionRateMax: number;
}

export async function getCountrySubmissionInfo(db: Knex, code: string): Promise<CountrySubmissionInfo | null> {
  const row = await db("countries")
    .where({ code, is_active: true })
    .first("code", "phone_prefix", "currency", "currency_decimals", "commission_rate", "commission_rate_max");
  if (!row) return null;
  return {
    code: row.code.trim(),
    phonePrefix: row.phone_prefix,
    currency: row.currency.trim(),
    currencyDecimals: row.currency_decimals,
    commissionRate: Number(row.commission_rate),
    commissionRateMax: Number(row.commission_rate_max),
  };
}

/** Whether a market is live (`countries.is_active`): listings are created, submitted and shown only there. */
export async function isCountryActive(db: Knex | Knex.Transaction, code: string): Promise<boolean> {
  return Boolean(await db("countries").where({ code: code.trim(), is_active: true }).first("code"));
}

/** A country that is live on the site (`countries.is_active`), with its names from the settings. */
export interface ActiveCountryInfo {
  /** "JO" */
  code: string;
  /** URL segment, "jo". */
  slug: string;
  nameAr: string;
  nameEn: string;
}

const ACTIVE_TTL_MS = 60_000;
let activeCache: { at: number; list: ActiveCountryInfo[] } | null = null;

/** The active countries, from the database (cached for a minute: the map's API calls check it on every move). */
export async function listActiveCountries(db: Knex): Promise<ActiveCountryInfo[]> {
  if (activeCache && Date.now() - activeCache.at < ACTIVE_TTL_MS) return activeCache.list;
  const rows = (await db("countries").where({ is_active: true }).orderBy("code").select("code", "name_ar", "name_en")) as Array<{ code: string; name_ar: string; name_en: string }>;
  const list = rows.map((r) => ({ code: r.code.trim(), slug: r.code.trim().toLowerCase(), nameAr: r.name_ar, nameEn: r.name_en }));
  activeCache = { at: Date.now(), list };
  return list;
}

/** Tests that change `countries.is_active`. */
export function clearActiveCountriesCache(): void {
  activeCache = null;
}
