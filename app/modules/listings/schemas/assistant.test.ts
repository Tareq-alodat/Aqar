import { describe, expect, it } from "vitest";
import { ASSISTANT_FIELD_DEFS, ASSISTANT_FIELDS, assistantCurrentValue, assistantFieldApplies, parseAssistantValue, readNumber, stillFilled } from "./assistant";
import { EMPTY_INTAKE } from "./intake";
import type { DraftView } from "./listingForm";

/** The listing assistant's field catalog (SPEC §37.3, §37.3a): what it may fill and how each value is checked. */

const details: DraftView["details"] = {
  price: 85000,
  areaSqm: 150,
  landAreaSqm: null,
  landZoning: null,
  apartmentStyle: null,
  bedrooms: 3,
  bathrooms: null,
  floors: null,
  floorNumber: null,
  ageYears: null,
  parking: false,
  garden: false,
  pool: false,
  elevator: true,
  furnished: null,
  amenities: [],
  tenure: null,
  leaseYearsRemaining: null,
  serviceCharge: null,
  serviceChargePeriod: null,
  titleAr: null,
  titleEn: null,
  descriptionAr: null,
  descriptionEn: null,
};

describe("the catalog", () => {
  it("holds stated facts only: no score, summary, title or description (SPEC §40.1)", () => {
    for (const f of ["finishes.homeSystemsQualityIndex", "finishes.finishesNotes", "titleAr", "titleEn", "descriptionAr", "descriptionEn", "amenities"]) {
      expect(ASSISTANT_FIELDS).not.toContain(f);
    }
  });

  it("follows the manual steps' type rules", () => {
    expect(assistantFieldApplies("bedrooms", "land", "sale")).toBe(false);
    expect(assistantFieldApplies("landZoning", "land", "sale")).toBe(true);
    expect(assistantFieldApplies("landZoning", "apartment", "sale")).toBe(false);
    expect(assistantFieldApplies("paymentPlan.downPayment", "apartment", "rent")).toBe(false);
    expect(assistantFieldApplies("paymentPlan.downPayment", "apartment", "sale")).toBe(true);
    expect(assistantFieldApplies("finishes.mixerOrigin", "land", "sale")).toBe(false);
    expect(assistantFieldApplies("landAreaBasis", "apartment", "sale")).toBe(false);
    expect(assistantFieldApplies("landAreaBasis", "villa", "sale")).toBe(true);
    expect(assistantFieldApplies("constructionStatus", "land", "sale")).toBe(false);
  });

  it("sends each field to the step that shows it", () => {
    expect(ASSISTANT_FIELD_DEFS.price.step).toBe("ownership");
    expect(ASSISTANT_FIELD_DEFS.furnished.step).toBe("finishes");
    expect(ASSISTANT_FIELD_DEFS["paymentPlan.installmentMonths"].step).toBe("payment");
  });
});

describe("readNumber", () => {
  it("reads digits as written, Arabic-Indic too", () => {
    expect(readNumber("85,000")).toBe(85000);
    expect(readNumber("٨٥٠٠٠")).toBe(85000);
    expect(readNumber("1.5")).toBe(1.5);
    expect(readNumber("150 ألف")).toBeNull();
    expect(readNumber("3-4")).toBeNull();
  });
});

describe("parseAssistantValue", () => {
  it("checks each value with the manual path's Zod schema", () => {
    expect(parseAssistantValue("bedrooms", "3", 3)).toBe(3);
    expect(parseAssistantValue("bedrooms", "2.5", 3)).toBeNull();
    expect(parseAssistantValue("bedrooms", "51", 3)).toBeNull(); // over the details step's max
    expect(parseAssistantValue("floorNumber", "-1", 3)).toBe(-1);
    expect(parseAssistantValue("price", "85000", 3)).toBe(85000);
    expect(parseAssistantValue("price", "85000.1234", 3)).toBeNull(); // the currency's decimals
    expect(parseAssistantValue("priceState", "negotiable", 3)).toBe("negotiable");
    expect(parseAssistantValue("priceState", "cheap", 3)).toBeNull();
    expect(parseAssistantValue("elevator", "true", 3)).toBe(true);
    expect(parseAssistantValue("elevator", "yes", 3)).toBeNull();
    expect(parseAssistantValue("expectedDeliveryDate", "2027-06-30", 3)).toBe("2027-06-30");
    expect(parseAssistantValue("expectedDeliveryDate", "2027-06", 3)).toBeNull();
    expect(parseAssistantValue("paymentPlan.installmentMonths", "601", 3)).toBeNull();
    expect(parseAssistantValue("paymentPlan.deliveryLinkedBalancePct", "30", 3)).toBe(30);
    expect(parseAssistantValue("finishes.fixtureBrand", "Grohe", 3)).toBe("Grohe");
    expect(parseAssistantValue("finishes.fixtureBrand", "x".repeat(81), 3)).toBeNull();
    expect(parseAssistantValue("sharedCoOwnersCount", "1", 3)).toBeNull();
    expect(parseAssistantValue("bedrooms", "  ", 3)).toBeNull();
  });
});

describe("marks", () => {
  const draft = { details, intake: { ...EMPTY_INTAKE, priceState: "negotiable" as const, paymentPlan: { downPayment: 10000, monthlyInstallment: null, installmentMonths: 60, deliveryLinkedBalancePct: null } } };

  it("reads the draft's current value of each field", () => {
    expect(assistantCurrentValue(draft, "bedrooms")).toBe(3);
    expect(assistantCurrentValue(draft, "priceState")).toBe("negotiable");
    expect(assistantCurrentValue(draft, "paymentPlan.installmentMonths")).toBe(60);
    expect(assistantCurrentValue(draft, "finishes.mixerOrigin")).toBeNull();
  });

  it("keeps a mark only while the field holds the confirmed value", () => {
    const stored = { bedrooms: 3, price: 90000, priceState: "negotiable", "paymentPlan.installmentMonths": 60, nonsense: 1 };
    expect(stillFilled(draft, stored)).toEqual({ bedrooms: 3, priceState: "negotiable", "paymentPlan.installmentMonths": 60 });
    expect(stillFilled(draft, null)).toEqual({});
  });
});
