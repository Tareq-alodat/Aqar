import { z } from "zod";
import {
  AMENITY_TAGS,
  FURNISHED_OPTIONS,
  LISTING_TYPES,
  OFFERS_VISIBILITIES,
  RENT_PERIODS,
  SERVICE_CHARGE_PERIODS,
  TENURE_KINDS,
  type AmenityTag,
  type Furnished,
  type ListingStatus,
  type ListingType,
  type OffersVisibility,
  type RentPeriod,
  type ServiceChargePeriod,
  type TenureKind,
  SITE_COUNTRIES,
} from "../../../kernel/shared";
import { PROPERTY_TYPES, type PropertyType } from "~/modules/listings/propertyTypes";
import {
  APARTMENT_STYLES,
  allowedRentPeriods,
  hasField,
  hasServiceCharge,
  hasTenure,
  LAND_ZONINGS,
  photosRequired,
  possibleRentPeriods,
  typeConfig,
  type ApartmentStyle,
  type DetailField,
  type LandZoning,
} from "../propertyTypes";
import { INTAKE_STEPS, intakeStepIssues, intakeStepSchema, type IntakeView } from "./intake";

/**
 * Submit wizard (SPEC §7): one schema per step, shared by the page and
 * /api/v1/my/listings. Drafts may be incomplete; `missingForSubmit` lists what
 * is still needed before a draft can be submitted.
 */

export const WIZARD_STEPS = ["type", "location", "details", "ownership", "payment", "finishes", "photos", "review"] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];
export const wizardStepSchema = z.enum(WIZARD_STEPS);

/**
 * The steps the wizard shows: the intake steps (ownership & price, payment plan, finishes; SPEC §7) only while
 * the listing-intake flag is on. With it off the price stays on the details step, as before.
 */
export function wizardSteps(intake: boolean): readonly WizardStep[] {
  return intake ? WIZARD_STEPS : WIZARD_STEPS.filter((s) => !(INTAKE_STEPS as readonly string[]).includes(s));
}

const count = (max: number) => z.number().int().min(0).max(max);
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

/** Step 1 — also the body that creates a draft. */
export const typeStepSchema = z
  .object({
    propertyType: z.enum(PROPERTY_TYPES),
    listingType: z.enum(LISTING_TYPES),
    rentPeriod: z.enum(RENT_PERIODS).nullable(),
  })
  .strict()
  .refine((v) => (v.listingType === "rent") === (v.rentPeriod !== null), { path: ["rentPeriod"], message: "rent_period" })
  // The type's rules (SPEC §4.1, app/modules/listings/propertyTypes.ts): e.g. rooms are rent only; daily/weekly rent only for
  // chalets, farms, hotel apartments and furnished apartments (furnishing is checked again on submit).
  .refine((v) => typeConfig(v.propertyType).listingTypes.includes(v.listingType), { path: ["listingType"], message: "listing_type" })
  .refine((v) => v.rentPeriod === null || possibleRentPeriods(v.propertyType).includes(v.rentPeriod), { path: ["rentPeriod"], message: "rent_period" });
export type TypeStep = z.infer<typeof typeStepSchema>;

export const lngLatSchema = z.object({ lng: z.number().min(-180).max(180), lat: z.number().min(-90).max(90) }).strict();
export type LngLat = z.infer<typeof lngLatSchema>;

/** A multi-part identifier as typed (`{ partKey: value }`) or a single-part one. */
export const identifierInputSchema = z.union([z.string().max(100), z.record(z.string().max(40), z.string().max(100))]);

/** Step 2. Address keys and identifier schemes are checked against the country's settings on the server. */
export const locationStepSchema = z
  .object({
    /** The individual's country (SPEC §7, first field; a draft only, never an office's listing): checked on the server. */
    country: z.enum(SITE_COUNTRIES).optional(),
    point: lngLatSchema.nullable().optional(),
    address: z.record(z.string().max(64), z.string().max(200)).optional(),
    identifiers: z.record(z.string().max(64), identifierInputSchema).optional(),
  })
  .strict();
export type LocationStep = z.infer<typeof locationStepSchema>;

/** Step 3. Price decimals are checked against the country's currency on the server. */
export const detailsStepSchema = z
  .object({
    price: z.number().min(0).max(100_000_000_000).nullable().optional(),
    areaSqm: z.number().positive().max(100_000_000).nullable().optional(),
    /** Types built on their own plot (SPEC §4.1): the plot's area. Land listings use `areaSqm`. */
    landAreaSqm: z.number().positive().max(100_000_000).nullable().optional(),
    landZoning: z.enum(LAND_ZONINGS).nullable().optional(),
    apartmentStyle: z.enum(APARTMENT_STYLES).nullable().optional(),
    bedrooms: count(50).nullable().optional(),
    bathrooms: count(50).nullable().optional(),
    floors: count(200).nullable().optional(),
    floorNumber: z.number().int().min(-5).max(200).nullable().optional(),
    ageYears: count(300).nullable().optional(),
    parking: z.boolean().optional(),
    garden: z.boolean().optional(),
    pool: z.boolean().optional(),
    elevator: z.boolean().optional(),
    furnished: z.enum(FURNISHED_OPTIONS).nullable().optional(),
    amenities: z.array(z.enum(AMENITY_TAGS)).max(AMENITY_TAGS.length).optional(),
    /** Tenure (SPEC §4.1, 7g): optional; the values the country offers are checked on the server. */
    tenure: z.enum(TENURE_KINDS).nullable().optional(),
    /** Only for leasehold / usufruct; cleared with any other tenure. */
    leaseYearsRemaining: z.number().int().min(1).max(999).nullable().optional(),
    /** Service charge (SPEC §4.1): a cost description in the country's currency, never part of the price. */
    serviceCharge: z.number().min(0).max(100_000_000).nullable().optional(),
    serviceChargePeriod: z.enum(SERVICE_CHARGE_PERIODS).nullable().optional(),
    titleAr: optionalText(120),
    titleEn: optionalText(120),
    descriptionAr: optionalText(5000),
    descriptionEn: optionalText(5000),
  })
  .strict();
export type DetailsStep = z.infer<typeof detailsStepSchema>;

/** Step 5 settings saved with the draft (the phone and the terms are only sent with the submit). */
export const reviewStepSchema = z.object({ offersVisibility: z.enum(OFFERS_VISIBILITIES).optional() }).strict();

/** A value the listing assistant filled, as the field holds it. */
export const assistantValueSchema = z.union([z.string().max(200), z.number().finite(), z.boolean()]);
/** PATCH step `assistant` (see `saveStepSchema`). At most one entry per catalog field. */
export const assistantStepSchema = z
  .object({ filled: z.record(z.string().max(64), assistantValueSchema).refine((r) => Object.keys(r).length <= 60, { message: "too_many" }) })
  .strict();
export type AssistantStepInput = z.infer<typeof assistantStepSchema>;

/** PATCH /api/v1/my/listings/:id */
export const saveStepSchema = z.discriminatedUnion("step", [
  z.object({ step: z.literal("type"), data: typeStepSchema }).strict(),
  z.object({ step: z.literal("location"), data: locationStepSchema }).strict(),
  z.object({ step: z.literal("details"), data: detailsStepSchema }).strict(),
  /** Listing intake facts (SPEC §7, phase 1): saved only while the listing-intake flag is on. */
  z.object({ step: z.literal("intake"), data: intakeStepSchema }).strict(),
  /**
   * The fields the lister confirmed from the listing assistant (SPEC §37.3, intake phase 2), with the confirmed
   * value: the whole map each time. Saved only while the assistant is on; keys outside its catalog
   * (`schemas/assistant.ts`) are dropped by the server.
   */
  z.object({ step: z.literal("assistant"), data: assistantStepSchema }).strict(),
  z.object({ step: z.literal("review"), data: reviewStepSchema }).strict(),
]);
export type SaveStep = z.infer<typeof saveStepSchema>;

/**
 * PATCH /api/v1/backoffice/listings/:id — a staff edit (SPEC §9, milestone 7d): the wizard's steps (not the
 * review step) saved together, from the listing version the editor started from.
 */
export const staffSaveSchema = z
  .object({
    expectedUpdatedAt: z.iso.datetime({ offset: true }),
    steps: z
      .array(
        z.discriminatedUnion("step", [
          z.object({ step: z.literal("type"), data: typeStepSchema }).strict(),
          z.object({ step: z.literal("location"), data: locationStepSchema }).strict(),
          z.object({ step: z.literal("details"), data: detailsStepSchema }).strict(),
        ]),
      )
      .min(1)
      .max(3),
  })
  .strict();
export type StaffSaveBody = z.infer<typeof staffSaveSchema>;

/**
 * POST /api/v1/my/listings/:id/submit. `phone` only when the lister types a different number than their profile's;
 * it may be from any country, read with `phoneCountry` (the listing's market when omitted).
 */
export const submitSchema = z
  .object({
    acceptTerms: z.literal(true),
    termsVersion: z.string().min(1).max(40),
    phone: z.string().trim().min(1).max(40).optional(),
    phoneCountry: z.string().trim().length(2).toUpperCase().optional(),
    /** The supervisor the lister chose (SPEC §4.2); omitted → automatic assignment (or, on a resubmit, the same supervisor). */
    supervisorId: z.number().int().positive().max(2_147_483_647).optional(),
  })
  .strict();
export type SubmitInput = z.infer<typeof submitSchema>;

/** PUT /api/v1/my/listings/:id/images/order */
export const reorderSchema = z.object({ ids: z.array(z.number().int().positive()).min(1).max(20) }).strict();

/** The draft as its owner sees it in the wizard (private, no-store). Includes the true pin (CLAUDE.md rule 2 exception). */
export interface DraftView {
  id: number;
  status: ListingStatus;
  countryCode: string;
  propertyType: PropertyType;
  listingType: ListingType;
  rentPeriod: RentPeriod | null;
  location: {
    point: LngLat | null;
    /** What the public sees: an approximate area around this point (stored when the pin moves). */
    displayPoint: LngLat | null;
    areaPath: Array<{ id: number; level: string; nameAr: string; nameEn: string }>;
  };
  address: Record<string, string>;
  /** Saved identifiers, split back into their parts for multi-part schemes. */
  identifiers: Record<string, string | Record<string, string>>;
  /** Identifier schemes saved before the DLS format (names only): the DLS numbers must be entered (SPEC §2.4). */
  identifiersNeedingDls: string[];
  details: {
    price: number | null;
    areaSqm: number | null;
    landAreaSqm: number | null;
    landZoning: LandZoning | null;
    apartmentStyle: ApartmentStyle | null;
    bedrooms: number | null;
    bathrooms: number | null;
    floors: number | null;
    floorNumber: number | null;
    ageYears: number | null;
    parking: boolean;
    garden: boolean;
    pool: boolean;
    elevator: boolean;
    furnished: Furnished | null;
    amenities: AmenityTag[];
    tenure: TenureKind | null;
    leaseYearsRemaining: number | null;
    serviceCharge: number | null;
    serviceChargePeriod: ServiceChargePeriod | null;
    titleAr: string | null;
    titleEn: string | null;
    descriptionAr: string | null;
    descriptionEn: string | null;
  };
  /** Listing intake facts (SPEC §7): ownership, area bases, construction, price state, payment plan, finishes. */
  intake: IntakeView;
  /**
   * Fields the lister confirmed from the listing assistant (SPEC §37.3) that still hold the confirmed value: the
   * review step marks them "assistant filled" (SPEC §7). Empty when the assistant was not used.
   */
  assistantFilled: Record<string, string | number | boolean>;
  offersVisibility: OffersVisibility;
  images: Array<{ id: number; url: string; thumbnailUrl: string; width: number; height: number }>;
  /** Floor plans (SPEC §4.4): optional, at most 3, never the cover and not counted in the photo limit. */
  floorPlans: Array<{ id: number; url: string; thumbnailUrl: string; width: number; height: number }>;
  slug: string | null;
  updatedAt: string;
}

export interface MissingField {
  step: WizardStep;
  field: string;
}

/** What the country requires (from its address settings). */
export interface SubmitRequirements {
  requiredAddress: string[];
  requiredIdentifiers: string[];
}

/** Photos are required except for land (SPEC §4.4), per the type config. */
export { photosRequired };

/**
 * Detail fields saved for a type that the type does not have (SPEC §4.1): they are cleared when the type
 * changes and refused when saved. Maps the step's keys to the config's field names.
 */
export const DETAIL_FIELD_OF = {
  bedrooms: "bedrooms",
  bathrooms: "bathrooms",
  floors: "floors",
  floorNumber: "floorNumber",
  ageYears: "ageYears",
  furnished: "furnished",
  parking: "parking",
  garden: "garden",
  pool: "pool",
  elevator: "elevator",
  amenities: "amenities",
} as const satisfies Partial<Record<keyof DetailsStep, DetailField>>;

/** Whether a details-step key applies to the type (price, area, titles and descriptions always do). */
export function detailApplies(type: PropertyType, key: keyof DetailsStep): boolean {
  if (key === "landZoning") return type === "land";
  if (key === "apartmentStyle") return type === "apartment";
  if (key === "landAreaSqm") return typeConfig(type).ownPlot;
  if (key === "tenure" || key === "leaseYearsRemaining") return hasTenure(type);
  if (key === "serviceCharge" || key === "serviceChargePeriod") return hasServiceCharge(type);
  const field = (DETAIL_FIELD_OF as Partial<Record<keyof DetailsStep, DetailField>>)[key];
  return field ? hasField(type, field) : true;
}

/** Fields still needed before the draft can be submitted (the phone and the terms are checked at submit). */
export function missingForSubmit(d: DraftView, req: SubmitRequirements): MissingField[] {
  const missing: MissingField[] = [];
  if (!d.location.point) missing.push({ step: "location", field: "point" });
  for (const key of req.requiredAddress) if (!d.address[key]?.trim()) missing.push({ step: "location", field: `address.${key}` });
  for (const key of req.requiredIdentifiers) if (!d.identifiers[key]) missing.push({ step: "location", field: `identifiers.${key}` });
  if (d.listingType !== "exchange" && d.details.price === null) missing.push({ step: "details", field: "price" });
  if (!d.details.titleAr?.trim() && !d.details.titleEn?.trim()) missing.push({ step: "details", field: "title" });
  if (photosRequired(d.propertyType) && d.images.length === 0) missing.push({ step: "photos", field: "images" });
  // The type's rules (SPEC §4.1): land needs its zoning; the listing and rent types must suit the type
  // (short-term rent for apartments only when furnished).
  if (d.propertyType === "land" && !d.details.landZoning) missing.push({ step: "details", field: "landZoning" });
  if (!typeConfig(d.propertyType).listingTypes.includes(d.listingType)) missing.push({ step: "type", field: "listingType" });
  if (d.rentPeriod && !allowedRentPeriods(d.propertyType, d.details.furnished).includes(d.rentPeriod)) missing.push({ step: "type", field: "rentPeriod" });
  // Intake facts (SPEC §7): the same Zod checks the wizard runs before each step. Optional facts stay optional;
  // what is stated must be complete (a shared ownership's fraction and co-owners, a payment plan's parts) and
  // consistent (`reduced` needs a lower price than in the price history). Currency decimals are refused at save.
  const check = { propertyType: d.propertyType, listingType: d.listingType, price: d.details.price, areaSqm: d.details.areaSqm, landAreaSqm: d.details.landAreaSqm, intake: d.intake };
  // One line per fact: a payment plan's or the fit-out's parts are listed as the block.
  for (const step of ["details", ...INTAKE_STEPS] as const) {
    for (const key of Object.keys(intakeStepIssues(step, check, 6))) {
      const field = step === "finishes" ? "finishes" : key.split(".")[0]!;
      if (field !== "price" && !missing.some((m) => m.field === field)) missing.push({ step, field });
    }
  }
  return missing;
}

/** Whether `value` has at most `decimals` decimal places (the country's currency). */
export function hasAtMostDecimals(value: number, decimals: number): boolean {
  const scaled = value * 10 ** decimals;
  return Math.abs(scaled - Math.round(scaled)) < 1e-6;
}
