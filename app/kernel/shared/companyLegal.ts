/**
 * The operating company's legal details, per country (SPEC §2.1, §20; milestone 7g): shown in the footer (the page's
 * country) and on invoices (the invoice's country). Public information by nature. Stored in
 * `country_legal_settings`, edited only by the super_admin with a reason, audited, with history. The production
 * launch guard (`server/kernel/launchChecks.ts`) and country activation refuse an incomplete record. The sales-tax
 * *rate* is a country setting (`countries.sales_tax_rate`, SPEC §19.6); the record holds only whether the company is
 * registered.
 */
export interface CompanyLegal {
  nameAr: string;
  nameEn: string;
  /** Commercial registration number (السجل التجاري). */
  commercialRegistrationNumber: string;
  /** Tax identification number (الرقم الضريبي). */
  taxNumber: string;
  /** Registered for general sales tax: commission invoices then add the tax (SPEC §19). */
  salesTaxRegistered: boolean;
  /** Real-estate licence number (Jordan: the Department of Lands and Survey real-estate office licence). */
  dlsLicenseNumber: string;
}

export type PartialCompanyLegal = Partial<CompanyLegal>;

/** A country's full legal record as the countries screen edits it. */
export interface CountryLegalSettings extends PartialCompanyLegal {
  /** The country's own required items (keys from `LEGAL_EXTRA_KEYS`). */
  extra: Record<string, string>;
}

/**
 * The country's own required legal items (SPEC §2.1 `extra`), by country code. Jordan's licence is the record's
 * own `real_estate_license_number`, so it needs none; a Gulf country lists its keys here before activation.
 */
export const LEGAL_EXTRA_KEYS: Record<string, readonly string[]> = {
  JO: [],
  SA: ["fal_license_number"],
  KW: [],
  AE: [],
  EG: [],
  // Germany: the commercial register entry (court and number) and the broker permit (§ 34c GewO); also the Impressum.
  DE: ["handelsregister", "gewo_34c_permit"],
};

export const LEGAL_FIELDS = ["nameAr", "nameEn", "commercialRegistrationNumber", "taxNumber", "salesTaxRegistered", "dlsLicenseNumber"] as const;
export type LegalField = (typeof LEGAL_FIELDS)[number];

/** What is missing from a country's record (empty = complete): field names, then `extra.<key>` items. */
export function missingLegalItems(code: string, record: CountryLegalSettings | null): string[] {
  const missing: string[] = [];
  for (const f of LEGAL_FIELDS) {
    const v = record?.[f];
    if (v === undefined || v === null || v === "") missing.push(f);
  }
  for (const key of LEGAL_EXTRA_KEYS[code] ?? []) if (!record?.extra?.[key]) missing.push(`extra.${key}`);
  return missing;
}
