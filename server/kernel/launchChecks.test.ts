import { describe, expect, it } from "vitest";
import { missingLegalItems } from "../../app/kernel/shared/companyLegal";
import { COMMISSION_TERMS_VERSION } from "../../app/modules/deals/shared";
import { devQuickLoginEnabled, devQuickLoginWarning, envSchema, type Env } from "./env";
import { assertLaunchReady, launchProblems } from "./launchChecks";
import { CommissionRateError, listingCommissionRate, validateCommissionRate } from "../modules/deals";

// Every active country's legal record is complete: nothing to report.
const legal: Array<{ code: string; missing: string[] }> = [];

describe("production launch guard (SPEC §20)", () => {
  it("passes with reviewed terms and every active country's legal record complete", () => {
    expect(launchProblems({ termsVersion: COMMISSION_TERMS_VERSION, termsIsDraft: false, legal })).toEqual([]);
    expect(() => assertLaunchReady({ termsVersion: COMMISSION_TERMS_VERSION, termsIsDraft: false, legal })).not.toThrow();
  });

  it("refuses draft terms and names each incomplete country and missing item, never a value (milestone 7g: from the database)", () => {
    const missing = missingLegalItems("JO", { nameAr: "شركة الذكاء العقاري", taxNumber: "123456789", extra: {} });
    expect(missing).toEqual(["nameEn", "commercialRegistrationNumber", "salesTaxRegistered", "dlsLicenseNumber"]);
    const problems = launchProblems({ termsVersion: "2026-11-draft", termsIsDraft: true, legal: [{ code: "JO", missing }] });
    expect(problems[0]).toMatch(/draft/);
    expect(problems[1]).toContain("JO");
    for (const item of missing) expect(problems[1]).toContain(item);
    expect(problems.join("\n")).not.toContain("123456789");
    expect(problems).toHaveLength(2);
    expect(() => assertLaunchReady({ termsVersion: COMMISSION_TERMS_VERSION, termsIsDraft: false, legal: [{ code: "JO", missing }] })).toThrow(/Refusing to start in production/);
  });

  it("checks the country's own required items (SPEC §2.1 extra) and accepts 'not registered' for sales tax", () => {
    const full = { nameAr: "أ", nameEn: "A", commercialRegistrationNumber: "1", taxNumber: "12345", salesTaxRegistered: false, dlsLicenseNumber: "RE-1", extra: {} };
    expect(missingLegalItems("JO", full)).toEqual([]);
    expect(missingLegalItems("SA", full)).toEqual(["extra.fal_license_number"]);
    expect(missingLegalItems("SA", { ...full, extra: { fal_license_number: "123" } })).toEqual([]);
    expect(missingLegalItems("JO", null)).toHaveLength(6);
  });

  it("no longer reads the COMPANY_* variables (milestone 7g): they are not part of the env schema", () => {
    for (const name of ["COMPANY_LEGAL_NAME_AR", "COMPANY_LEGAL_NAME_EN", "COMPANY_CR_NUMBER", "COMPANY_TAX_NUMBER", "COMPANY_SALES_TAX_REGISTERED", "COMPANY_DLS_LICENSE_NUMBER"]) {
      expect(Object.keys(envSchema.shape)).not.toContain(name);
    }
  });

  it("refuses to start in production with the dev quick login switched on (SPEC §20)", () => {
    expect(launchProblems({ termsVersion: COMMISSION_TERMS_VERSION, termsIsDraft: false, legal, devQuickLogin: false })).toEqual([]);
    const problems = launchProblems({ termsVersion: COMMISSION_TERMS_VERSION, termsIsDraft: false, legal, devQuickLogin: true });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("DEV_QUICK_LOGIN");
    expect(() => assertLaunchReady({ termsVersion: COMMISSION_TERMS_VERSION, termsIsDraft: false, legal, devQuickLogin: true })).toThrow(/Refusing to start in production/);
  });

  it("enables the dev quick login only outside production AND with DEV_QUICK_LOGIN=true", () => {
    const base = { NODE_ENV: "development", PUBLIC_BASE_URL: "http://localhost:3000" } as Env;
    expect(devQuickLoginEnabled({ ...base, DEV_QUICK_LOGIN: "true" })).toBe(true);
    expect(devQuickLoginEnabled({ ...base, DEV_QUICK_LOGIN: "false" })).toBe(false);
    expect(devQuickLoginEnabled({ ...base, DEV_QUICK_LOGIN: undefined })).toBe(false);
    expect(devQuickLoginEnabled({ ...base, NODE_ENV: "test", DEV_QUICK_LOGIN: "true" })).toBe(true);
    expect(devQuickLoginEnabled({ ...base, NODE_ENV: "production", DEV_QUICK_LOGIN: "true" })).toBe(false);
  });

  it("keeps the dev quick login off, with a startup warning, when PUBLIC_BASE_URL is not local, whatever NODE_ENV says", () => {
    const on = { NODE_ENV: "development", DEV_QUICK_LOGIN: "true" } as Env;
    for (const url of ["http://localhost:3000", "http://127.0.0.1:5173", "https://localhost"]) {
      expect(devQuickLoginEnabled({ ...on, PUBLIC_BASE_URL: url })).toBe(true);
      expect(devQuickLoginWarning({ ...on, PUBLIC_BASE_URL: url })).toBeNull();
    }
    for (const url of ["https://aqar.example", "http://192.168.1.10:3000", "http://localhost.aqar.example", "http://127.0.0.2:3000"]) {
      for (const NODE_ENV of ["development", "test"] as const) {
        expect(devQuickLoginEnabled({ ...on, NODE_ENV, PUBLIC_BASE_URL: url })).toBe(false);
        expect(devQuickLoginWarning({ ...on, NODE_ENV, PUBLIC_BASE_URL: url })).toMatch(/DEV_QUICK_LOGIN=true is ignored/);
      }
    }
    expect(devQuickLoginWarning({ ...on, DEV_QUICK_LOGIN: "false", PUBLIC_BASE_URL: "https://aqar.example" })).toBeNull();
  });

});

describe("commission rate rules (SPEC §19)", () => {
  const jordan = { commissionRate: 0.01, commissionRateMax: 0.05 };
  it("defaults to the country's rate; an agreed rate must be > 0 and ≤ the cap", () => {
    expect(listingCommissionRate(jordan)).toBe(0.01);
    expect(listingCommissionRate(jordan, 0.025)).toBe(0.025);
    expect(listingCommissionRate(jordan, 0.05)).toBe(0.05);
    expect(() => listingCommissionRate(jordan, 0.0501)).toThrow(CommissionRateError);
    expect(() => validateCommissionRate(0, 0.05)).toThrow("rate_not_positive");
    expect(() => validateCommissionRate(-0.01, 0.05)).toThrow("rate_not_positive");
    expect(() => validateCommissionRate(Number.NaN, 0.05)).toThrow("rate_not_positive");
    expect(() => validateCommissionRate(0.06, 0.05)).toThrow("rate_above_cap");
  });
});
