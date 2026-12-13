import { describe, expect, it } from "vitest";
import { RETURN_FIELD_KEYS, RETURN_FIELDS } from "../../../../app/kernel/shared/constants";
import { approveSchema, rejectSchema, returnSchema } from "../../../../app/modules/moderation/shared";
import { EMPTY_INTAKE, WIZARD_STEPS, type DraftView } from "../../../../app/modules/listings/shared";
import { contactFindings, fieldFingerprints } from "../../listings";

/** Milestone 7b: return fields, fingerprints for "requested fields changed", contact findings, decision input. */

const view = (): DraftView => ({
  id: 1,
  status: "pending",
  countryCode: "JO",
  propertyType: "apartment",
  listingType: "sale",
  rentPeriod: null,
  location: { point: { lng: 35.9, lat: 31.95 }, displayPoint: { lng: 35.901, lat: 31.951 }, areaPath: [] },
  address: { street: "شارع زهران", building_number: "12" },
  identifiers: {},
  identifiersNeedingDls: [],
  details: {
    price: 100000,
    areaSqm: 150,
    landAreaSqm: null,
    landZoning: null,
    apartmentStyle: null,
    bedrooms: 3,
    bathrooms: 2,
    floors: null,
    floorNumber: 2,
    ageYears: 5,
    parking: true,
    garden: false,
    pool: false,
    elevator: true,
    furnished: "no",
    amenities: ["balcony", "air_conditioning"],
    tenure: null,
    leaseYearsRemaining: null,
    serviceCharge: null,
    serviceChargePeriod: null,
    titleAr: "شقة",
    titleEn: "Flat",
    descriptionAr: "وصف",
    descriptionEn: null,
  },
  intake: EMPTY_INTAKE,
  assistantFilled: {},
  offersVisibility: "amounts_only",
  images: [
    { id: 10, url: "/a.webp", thumbnailUrl: "/a-t.webp", width: 1, height: 1 },
    { id: 11, url: "/b.webp", thumbnailUrl: "/b-t.webp", width: 1, height: 1 },
  ],
  floorPlans: [],
  slug: null,
  updatedAt: new Date(0).toISOString(),
});

describe("return fields", () => {
  it("every field maps to a wizard step", () => {
    for (const f of RETURN_FIELD_KEYS) expect(WIZARD_STEPS).toContain(RETURN_FIELDS[f]);
  });
});

describe("fieldFingerprints", () => {
  it("changes only for the field that changed, and holds no values", () => {
    const base = fieldFingerprints(view(), "hash-a");
    const changed = (mutate: (v: DraftView) => void, phone = "hash-a") => {
      const v = view();
      mutate(v);
      const next = fieldFingerprints(v, phone);
      return RETURN_FIELD_KEYS.filter((k) => next[k] !== base[k]);
    };
    expect(changed(() => {})).toEqual([]);
    expect(changed((v) => (v.details.descriptionAr = "وصف جديد"))).toEqual(["description"]);
    expect(changed((v) => (v.details.titleEn = "Nice flat"))).toEqual(["title"]);
    expect(changed((v) => (v.details.price = 99000))).toEqual(["price"]);
    expect(changed((v) => (v.images = [...v.images].reverse()))).toEqual(["photos"]);
    expect(changed((v) => (v.location.point = { lng: 35.91, lat: 31.95 }))).toEqual(["location"]);
    expect(changed((v) => (v.address = { ...v.address, street: "شارع مكة" }))).toEqual(["address"]);
    expect(changed((v) => (v.details.bedrooms = 4))).toEqual(["features"]);
    // Same amenities in another order: unchanged.
    expect(changed((v) => (v.details.amenities = ["air_conditioning", "balcony"]))).toEqual([]);
    expect(changed(() => {}, "hash-b")).toEqual(["phone"]);
    expect(JSON.stringify(base)).not.toMatch(/شقة|100000|زهران/);
  });
});

describe("contactFindings", () => {
  it("reports kinds and positions per field, never the text", () => {
    const out = contactFindings({ title_ar: "شقة", title_en: null, description_ar: "اتصل 0791234567", description_en: "mail me at a@b.com" });
    expect(out).toEqual({ description_ar: expect.stringMatching(/^phone@\d+-\d+$/), description_en: expect.stringMatching(/^email@\d+-\d+$/) });
    expect(JSON.stringify(out)).not.toMatch(/0791234567|a@b\.com/);
    expect(contactFindings({ title_ar: "شقة", title_en: "Flat", description_ar: null, description_en: null })).toEqual({});
  });
});

describe("decision input", () => {
  it("reject and return need a reason; return needs known fields (deduplicated)", () => {
    expect(rejectSchema.safeParse({ reason: "  " }).success).toBe(false);
    expect(rejectSchema.parse({ reason: " Duplicate " })).toEqual({ reason: "Duplicate", note: null });
    expect(returnSchema.safeParse({ reason: "x", fields: [] }).success).toBe(false);
    expect(returnSchema.safeParse({ reason: "x", fields: ["unknown"] }).success).toBe(false);
    // A single form value arrives as a string.
    expect(returnSchema.parse({ reason: "x", fields: "photos" }).fields).toEqual(["photos"]);
    expect(returnSchema.parse({ reason: "x", fields: ["photos", "photos", "title"] }).fields).toEqual(["photos", "title"]);
    expect(rejectSchema.safeParse({ reason: "x".repeat(1001) }).success).toBe(false);
  });

  it("approve confirmations come from checkboxes or JSON", () => {
    expect(approveSchema.parse({})).toEqual({ confirmLocation: false, confirmContactDetails: false, confirmLicenseRenewal: false, confirmDanger: false, dangerNote: null, note: null });
    expect(approveSchema.parse({ confirmLocation: "on", confirmContactDetails: true, confirmLicenseRenewal: "on", confirmDanger: "on", dangerNote: " checked ", note: "" })).toEqual({
      confirmLocation: true,
      confirmContactDetails: true,
      confirmLicenseRenewal: true,
      confirmDanger: true,
      dangerNote: "checked",
      note: null,
    });
  });
});
