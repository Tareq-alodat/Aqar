/**
 * Listing & commission terms (SPEC §19). Listings store the version the lister
 * accepted. The text is `docs/legal/commission-terms.md`; its header must carry
 * this version (tested). A version ending in "-draft" is placeholder text: the
 * server refuses to start in production while one is active (SPEC §20).
 */
export const COMMISSION_TERMS_VERSION = "2026-12-v1";

export function isDraftTermsVersion(version: string): boolean {
  return version.endsWith("-draft");
}

/**
 * The commission terms version that applies in each market (SPEC §2.1 readiness item 3, §19). Only Jordan has terms
 * today; a country without an entry cannot be activated until its reviewed terms are added here.
 */
export const COMMISSION_TERMS_BY_COUNTRY: Readonly<Record<string, string>> = { JO: COMMISSION_TERMS_VERSION };
