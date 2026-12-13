import { describe, expect, it } from "vitest";
import { canMarkReduced, defaultListerType, EMPTY_INTAKE, intakeStepIssues, intakeStepSchema, type IntakeCheckInput, type IntakeView } from "./intake";
import { missingForSubmit, saveStepSchema, wizardSteps, WIZARD_STEPS, type DraftView } from "./listingForm";

/** Listing intake, phase 1 (SPEC §7): the save body, the per-step Zod checks and the submit rules. */

const input = (intake: Partial<IntakeView> = {}, over: Partial<IntakeCheckInput> = {}): IntakeCheckInput => ({
  propertyType: "apartment",
  listingType: "sale",
  price: 100000,
  areaSqm: 150,
  landAreaSqm: null,
  intake: { ...EMPTY_INTAKE, ...intake },
  ...over,
});

describe("intakeStepSchema", () => {
  it("accepts any subset and null to clear, and refuses unknown keys and values", () => {
    expect(intakeStepSchema.safeParse({}).success).toBe(true);
    expect(intakeStepSchema.safeParse({ paymentPlan: null, finishes: null, priceState: null }).success).toBe(true);
    expect(intakeStepSchema.safeParse({ expectedDeliveryDate: "2027-02-30" }).success).toBe(false);
    expect(intakeStepSchema.safeParse({ ownershipStatus: "joint" }).success).toBe(false);
    expect(intakeStepSchema.safeParse({ finishes: { homeSystemsQualityIndex: 0 } }).success).toBe(false);
    expect(intakeStepSchema.safeParse({ finishes: { airConditioning: "split" } }).success).toBe(false);
    expect(intakeStepSchema.safeParse({ finishes: { finishesNotes: "x".repeat(2001) } }).success).toBe(false);
    expect(saveStepSchema.safeParse({ step: "intake", data: { listerType: "broker" } }).success).toBe(true);
  });
});

describe("intakeStepIssues", () => {
  it("details: a basis needs its area, bare land has no construction, a delivery date only while under construction", () => {
    expect(intakeStepIssues("details", input({ areaBasis: "registered_title" }), 3)).toEqual({});
    expect(intakeStepIssues("details", input({ areaBasis: "registered_title" }, { areaSqm: null }), 3)).toEqual({ areaBasis: "area_missing" });
    expect(intakeStepIssues("details", input({ landAreaBasis: "registered_title" }, { landAreaSqm: 500 }), 3)).toEqual({ landAreaBasis: "area_missing" });
    expect(intakeStepIssues("details", input({ landAreaBasis: "registered_title" }, { propertyType: "villa", landAreaSqm: 500 }), 3)).toEqual({});
    expect(intakeStepIssues("details", input({ constructionStatus: "ready" }, { propertyType: "land" }), 3)).toEqual({ constructionStatus: "not_applicable" });
    expect(intakeStepIssues("details", input({ constructionStatus: "ready", expectedDeliveryDate: "2027-01-01" }), 3)).toEqual({ expectedDeliveryDate: "not_applicable" });
    expect(intakeStepIssues("details", input({ constructionStatus: "under_construction", expectedDeliveryDate: "2027-01-01" }), 3)).toEqual({});
  });

  it("ownership: a shared ownership needs a proper fraction and at least 2 owners; `reduced` needs a lower price than before", () => {
    expect(intakeStepIssues("ownership", input({ ownershipStatus: "full" }), 3)).toEqual({});
    expect(intakeStepIssues("ownership", input({ ownershipStatus: "shared" }), 3)).toEqual({ sharedFraction: "required", sharedCoOwnersCount: "required" });
    expect(intakeStepIssues("ownership", input({ ownershipStatus: "shared", sharedFractionNumerator: 5, sharedFractionDenominator: 4, sharedCoOwnersCount: 3 }), 3)).toEqual({ sharedFraction: "fraction" });
    expect(intakeStepIssues("ownership", input({ ownershipStatus: "shared", sharedFractionNumerator: 2, sharedFractionDenominator: 15, sharedCoOwnersCount: 3 }), 3)).toEqual({});
    expect(intakeStepIssues("ownership", input({ priceState: "reduced" }), 3)).toEqual({ priceState: "reduced_needs_history" });
    expect(intakeStepIssues("ownership", input({ priceState: "reduced", previousAskingPrice: 120000 }), 3)).toEqual({});
    expect(intakeStepIssues("ownership", input({}, { price: 100.1234 }), 3)).toEqual({ price: "decimals" });
  });

  it("payment: a plan needs its down payment, instalment and months, in the currency's decimals, and only on a sale", () => {
    const plan = { downPayment: 20000, monthlyInstallment: 1000, installmentMonths: 60, deliveryLinkedBalancePct: null };
    expect(intakeStepIssues("payment", input({ paymentPlan: plan }), 3)).toEqual({});
    expect(intakeStepIssues("payment", input({ paymentPlan: { ...plan, installmentMonths: null } }), 3)).toEqual({ "paymentPlan.installmentMonths": "required" });
    expect(intakeStepIssues("payment", input({ paymentPlan: { ...plan, monthlyInstallment: 10.5 } }), 0)).toEqual({ "paymentPlan.monthlyInstallment": "decimals" });
    expect(intakeStepIssues("payment", input({ paymentPlan: { ...plan, downPayment: 200000 } }), 3)).toEqual({ "paymentPlan.downPayment": "over_price" });
    expect(intakeStepIssues("payment", input({ paymentPlan: plan }, { listingType: "rent" }), 3)).toEqual({ paymentPlan: "not_applicable" });
  });

  it("finishes: not for bare land", () => {
    const finishes = { fixtureBrand: "Grohe", mixerOrigin: null, securityDoorType: null, furnitureBrand: null, furnitureHasWarranty: null, homeSystemsQualityIndex: 3, finishesNotes: null };
    expect(intakeStepIssues("finishes", input({ finishes }), 3)).toEqual({});
    expect(intakeStepIssues("finishes", input({ finishes }, { propertyType: "land" }), 3)).toEqual({ finishes: "not_applicable" });
    // A value out of its shape is reported as `invalid` on its field.
    expect(intakeStepIssues("finishes", input({ finishes: { ...finishes, homeSystemsQualityIndex: 9 } }), 3)).toEqual({ homeSystemsQualityIndex: "invalid" });
  });
});

describe("helpers", () => {
  it("canMarkReduced and defaultListerType", () => {
    expect(canMarkReduced(90, 100)).toBe(true);
    expect(canMarkReduced(100, 100)).toBe(false);
    expect(canMarkReduced(null, 100)).toBe(false);
    expect(canMarkReduced(90, null)).toBe(false);
    expect(defaultListerType("agent")).toBe("broker");
    expect(defaultListerType("owner")).toBe("owner");
  });

  it("wizardSteps: eight steps with the flag on, the earlier five with it off", () => {
    expect(wizardSteps(true)).toEqual(WIZARD_STEPS);
    expect(wizardSteps(true)).toEqual(["type", "location", "details", "ownership", "payment", "finishes", "photos", "review"]);
    expect(wizardSteps(false)).toEqual(["type", "location", "details", "photos", "review"]);
  });
});

describe("missingForSubmit with intake facts", () => {
  const draft = (intake: Partial<IntakeView>): DraftView => ({
    id: 1,
    status: "draft",
    countryCode: "JO",
    propertyType: "apartment",
    listingType: "sale",
    rentPeriod: null,
    location: { point: { lng: 35.88, lat: 31.95 }, displayPoint: { lng: 35.881, lat: 31.951 }, areaPath: [], needsReview: false },
    address: {},
    identifiers: {},
    identifiersNeedingDls: [],
    details: {
      price: 100000,
      areaSqm: 150,
      landAreaSqm: null,
      landZoning: null,
      apartmentStyle: null,
      bedrooms: null,
      bathrooms: null,
      floors: null,
      floorNumber: null,
      ageYears: null,
      parking: false,
      garden: false,
      pool: false,
      elevator: false,
      furnished: null,
      amenities: [],
      tenure: null,
      leaseYearsRemaining: null,
      serviceCharge: null,
      serviceChargePeriod: null,
      titleAr: "شقة",
      titleEn: null,
      descriptionAr: null,
      descriptionEn: null,
    },
    intake: { ...EMPTY_INTAKE, ...intake },
    assistantFilled: {},
    offersVisibility: "public",
    images: [{ id: 1, url: "/u/1.webp", thumbnailUrl: "/u/1-thumb.webp", width: 10, height: 10 }],
    floorPlans: [],
    slug: null,
    updatedAt: new Date(0).toISOString(),
  });
  const none = { requiredAddress: [], requiredIdentifiers: [] };

  it("unstated facts are not required; stated ones must be complete, one line per fact", () => {
    expect(missingForSubmit(draft({}), none)).toEqual([]);
    expect(missingForSubmit(draft({ ownershipStatus: "shared", paymentPlan: { downPayment: 1, monthlyInstallment: null, installmentMonths: null, deliveryLinkedBalancePct: null } }), none)).toEqual([
      { step: "ownership", field: "sharedFraction" },
      { step: "ownership", field: "sharedCoOwnersCount" },
      { step: "payment", field: "paymentPlan" },
    ]);
    expect(missingForSubmit(draft({ priceState: "reduced", previousAskingPrice: 90000 }), none)).toEqual([{ step: "ownership", field: "priceState" }]);
  });
});
