import type { Fetcher } from "../ingest";
import type { IngestEnv } from "../http";
import { cbjRatesFetcher } from "./cbjRates";
import { cbjRpiFetcher } from "./cbjResidentialPriceIndex";
import { dlsMonthlyFetcher } from "./dlsMonthly";
import { dosCpiRentFetcher } from "./dosCpiRent";
import { dosPermitsFetcher } from "./dosPermits";

/**
 * The fetchers of the scheduled ingestion (SPEC §40.15), all behind `OFFICIAL_STATS_INGEST`. The DLS fetcher is always on
 * (its URL is required at startup); the others only when their URL is set. A fetcher still runs only while its source is
 * `active` in `official_sources`. The opendata.gov.jo CKAN index (DLS_REPI) has no fetcher yet: the site could not be
 * reached to take a real sample (2026-12-12).
 */
export function officialFetchers(env: IngestEnv): Fetcher[] {
  const out: Fetcher[] = [dlsMonthlyFetcher({ listingUrl: env.OFFICIAL_DLS_LISTING_URL })];
  if (env.OFFICIAL_DOS_PXWEB_URL) out.push(dosCpiRentFetcher({ apiBase: env.OFFICIAL_DOS_PXWEB_URL }), dosPermitsFetcher({ apiBase: env.OFFICIAL_DOS_PXWEB_URL }));
  if (env.OFFICIAL_CBJ_BULLETIN_URL) out.push(cbjRatesFetcher({ listUrl: env.OFFICIAL_CBJ_BULLETIN_URL }));
  if (env.OFFICIAL_CBJ_RPI_URL) out.push(cbjRpiFetcher({ listUrl: env.OFFICIAL_CBJ_RPI_URL }));
  return out;
}
