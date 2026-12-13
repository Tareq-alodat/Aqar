import type { AppLoadContext } from "react-router";
import { DEFAULT_COUNTRY, type PartialCompanyLegal } from "~/kernel/shared";
import { getLegalSettings } from "../../../server/kernel";

/**
 * The company's legal details for pages (SPEC §2.1, milestone 7g): the country's record in `country_legal_settings`,
 * public by nature. The root loader passes the default market's; a page about one country (a listing) passes its own
 * as `pageLegal` in its loader data, which the footer prefers. Only the public fields, never the history or editor.
 */
export async function loadCompanyLegal(context: AppLoadContext, countryCode: string = DEFAULT_COUNTRY): Promise<PartialCompanyLegal> {
  const r = await getLegalSettings(context.services.db, countryCode.toUpperCase());
  if (!r) return {};
  const out: PartialCompanyLegal = {};
  if (r.nameAr) out.nameAr = r.nameAr;
  if (r.nameEn) out.nameEn = r.nameEn;
  if (r.commercialRegistrationNumber) out.commercialRegistrationNumber = r.commercialRegistrationNumber;
  if (r.taxNumber) out.taxNumber = r.taxNumber;
  if (r.salesTaxRegistered !== undefined) out.salesTaxRegistered = r.salesTaxRegistered;
  if (r.dlsLicenseNumber) out.dlsLicenseNumber = r.dlsLicenseNumber;
  return out;
}
