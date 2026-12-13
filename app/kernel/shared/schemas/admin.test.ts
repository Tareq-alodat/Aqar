import { describe, expect, it } from "vitest";
import { auditFiltersSchema, countryCodeParamSchema, legalSettingsFormSchema, salesTaxRateFormSchema } from "./admin";

describe("administration schemas (milestone 7g)", () => {
  it("audit filters: absent and blank fields are null (the page loads with no query string)", () => {
    expect(auditFiltersSchema.parse({})).toEqual({ action: null, entityType: null, entityId: null, actorId: null, from: null, to: null, page: null });
    expect(auditFiltersSchema.parse({ action: "", page: "2", from: "2026-12-01" })).toMatchObject({ action: null, page: 2, from: "2026-12-01" });
    expect(auditFiltersSchema.safeParse({ action: "DROP TABLE" }).success).toBe(false);
  });

  it("country codes: supported ones only, upper case", () => {
    expect(countryCodeParamSchema.parse("jo")).toBe("JO");
    expect(countryCodeParamSchema.safeParse("fr").success).toBe(false);
  });

  it("legal form: every field optional, a reason required; the sales-tax rate is a percent", () => {
    expect(legalSettingsFormSchema.safeParse({ reason: "x" }).success).toBe(true);
    expect(legalSettingsFormSchema.safeParse({}).success).toBe(false);
    expect(legalSettingsFormSchema.safeParse({ taxNumber: "12a", reason: "x" }).success).toBe(false);
    expect(salesTaxRateFormSchema.parse({ salesTaxRatePct: "16", reason: "x" }).salesTaxRatePct).toBe(16);
    expect(salesTaxRateFormSchema.safeParse({ salesTaxRatePct: "100", reason: "x" }).success).toBe(false);
  });
});
