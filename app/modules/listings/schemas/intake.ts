import { z } from "zod";
import { typeConfig, type PropertyType } from "../propertyTypes";
import type { ListingType } from "../../../kernel/shared";

/**
 * Listing intake, phase 1 (SPEC §7 "Intake facts", §37.3a): what the lister states about ownership, the basis of
 * each area, construction, the asking-price state, a payment plan, the registration fee and the fit-out. Manual
 * entry only (free-text extraction is phase 2). One schema for the autosave body (`intakeStepSchema`, partial),
 * and one Zod check per wizard step (`intakeStepIssues`) that runs before the lister moves on and again at submit.
 *
 * None of these fields carries a price weight yet (SPEC §37.3a), and `listerType` is operational only: it never
 * reaches ranking or any price computation (SPEC §40 neutrality, `server/modules/search/neutrality.test.ts`).
 */

export const OWNERSHIP_STATUSES = ["full", "shared"] as const;
export type OwnershipStatus = (typeof OWNERSHIP_STATUSES)[number];
/** Which measurement an area value is: the one on the registered title deed, or an estimate (measured / computed). */
export const AREA_BASES = ["registered_title", "computed_estimate"] as const;
export type AreaBasis = (typeof AREA_BASES)[number];
export const CONSTRUCTION_STATUSES = ["ready", "under_construction"] as const;
export type ConstructionStatus = (typeof CONSTRUCTION_STATUSES)[number];
/** `reduced` is read against the listing's own `price_history` (SPEC §28.2), never a stored "old price". */
export const PRICE_STATES = ["fixed", "negotiable", "slightly_negotiable", "reduced"] as const;
export type PriceState = (typeof PRICE_STATES)[number];
/** Operational only (who is listing); never a ranking or pricing input. */
export const LISTER_TYPES = ["developer", "owner", "broker"] as const;
export type ListerType = (typeof LISTER_TYPES)[number];
export const MIXER_ORIGINS = ["local", "imported"] as const;
export type MixerOrigin = (typeof MIXER_ORIGINS)[number];
export const SECURITY_DOOR_TYPES = ["standard", "reinforced_turkish", "other"] as const;
export type SecurityDoorType = (typeof SECURITY_DOOR_TYPES)[number];

/** The intake wizard steps (after the details step), in order. */
export const INTAKE_STEPS = ["ownership", "payment", "finishes"] as const;
export type IntakeStep = (typeof INTAKE_STEPS)[number];

const MONEY_MAX = 100_000_000_000;
const money = z.number().min(0).max(MONEY_MAX);
const shortText = (max: number) => z.string().trim().max(max).nullable().optional();

export const paymentPlanInputSchema = z
  .object({
    downPayment: money.nullable().optional(),
    monthlyInstallment: money.nullable().optional(),
    installmentMonths: z.number().int().min(1).max(600).nullable().optional(),
    /** Share of the price due at delivery (off-plan), 0–100 %. */
    deliveryLinkedBalancePct: z.number().min(0).max(100).nullable().optional(),
  })
  .strict();
export type PaymentPlanInput = z.infer<typeof paymentPlanInputSchema>;

export const finishesInputSchema = z
  .object({
    fixtureBrand: shortText(80),
    mixerOrigin: z.enum(MIXER_ORIGINS).nullable().optional(),
    securityDoorType: z.enum(SECURITY_DOOR_TYPES).nullable().optional(),
    furnitureBrand: shortText(80),
    furnitureHasWarranty: z.boolean().nullable().optional(),
    homeSystemsQualityIndex: z.number().int().min(1).max(5).nullable().optional(),
    finishesNotes: shortText(2000),
  })
  .strict();
export type FinishesInput = z.infer<typeof finishesInputSchema>;

/** PATCH step `intake`: any subset; `null` clears a value (`paymentPlan: null` / `finishes: null` remove the block). */
export const intakeStepSchema = z
  .object({
    ownershipStatus: z.enum(OWNERSHIP_STATUSES).nullable().optional(),
    sharedFractionNumerator: z.number().int().min(1).max(99_999).nullable().optional(),
    sharedFractionDenominator: z.number().int().min(2).max(100_000).nullable().optional(),
    sharedCoOwnersCount: z.number().int().min(2).max(1000).nullable().optional(),
    areaBasis: z.enum(AREA_BASES).nullable().optional(),
    landAreaBasis: z.enum(AREA_BASES).nullable().optional(),
    constructionStatus: z.enum(CONSTRUCTION_STATUSES).nullable().optional(),
    expectedDeliveryDate: z.iso.date().nullable().optional(),
    priceState: z.enum(PRICE_STATES).nullable().optional(),
    registrationFeeExempt: z.boolean().optional(),
    listerType: z.enum(LISTER_TYPES).nullable().optional(),
    paymentPlan: paymentPlanInputSchema.nullable().optional(),
    finishes: finishesInputSchema.nullable().optional(),
  })
  .strict();
export type IntakeStepInput = z.infer<typeof intakeStepSchema>;

/** The saved intake facts as the wizard (owner) and staff see them. Private: never in a public serializer. */
export interface IntakeView {
  ownershipStatus: OwnershipStatus | null;
  sharedFractionNumerator: number | null;
  sharedFractionDenominator: number | null;
  sharedCoOwnersCount: number | null;
  areaBasis: AreaBasis | null;
  landAreaBasis: AreaBasis | null;
  constructionStatus: ConstructionStatus | null;
  expectedDeliveryDate: string | null;
  priceState: PriceState | null;
  registrationFeeExempt: boolean;
  listerType: ListerType | null;
  paymentPlan: { downPayment: number | null; monthlyInstallment: number | null; installmentMonths: number | null; deliveryLinkedBalancePct: number | null } | null;
  finishes: {
    fixtureBrand: string | null;
    mixerOrigin: MixerOrigin | null;
    securityDoorType: SecurityDoorType | null;
    furnitureBrand: string | null;
    furnitureHasWarranty: boolean | null;
    homeSystemsQualityIndex: number | null;
    finishesNotes: string | null;
  } | null;
  /** The highest earlier asking price in the listing's `price_history` (SPEC §28.2); `reduced` needs the price below it. */
  previousAskingPrice: number | null;
}

export const EMPTY_INTAKE: IntakeView = {
  ownershipStatus: null,
  sharedFractionNumerator: null,
  sharedFractionDenominator: null,
  sharedCoOwnersCount: null,
  areaBasis: null,
  landAreaBasis: null,
  constructionStatus: null,
  expectedDeliveryDate: null,
  priceState: null,
  registrationFeeExempt: false,
  listerType: null,
  paymentPlan: null,
  finishes: null,
  previousAskingPrice: null,
};

// ── Which facts a listing can have ──────────────────────────────────────────

/** Construction status and fit-out: everything but bare land. */
export const hasBuilding = (type: PropertyType): boolean => type !== "land";
/** A payment plan (instalments) only on a sale. */
export const hasPaymentPlan = (listingType: ListingType): boolean => listingType === "sale";
/** The plot's own area (and its basis) only for types on their own plot (SPEC §4.1). */
export const hasLandArea = (type: PropertyType): boolean => typeConfig(type).ownPlot;

/** `reduced` is allowed only when the current asking price is below an earlier one in the price history. */
export function canMarkReduced(price: number | null, previousAskingPrice: number | null): boolean {
  return price !== null && previousAskingPrice !== null && price < previousAskingPrice;
}

/** What `listerType` defaults to when the lister leaves it empty (set at submit). */
export const defaultListerType = (role: string): ListerType => (role === "agent" ? "broker" : "owner");

// ── Step checks (Zod), before moving on and at submit ───────────────────────

/** The values one step's check reads: the draft's type, price and area plus its intake facts. */
export interface IntakeCheckInput {
  propertyType: PropertyType;
  listingType: ListingType;
  price: number | null;
  areaSqm: number | null;
  landAreaSqm: number | null;
  intake: IntakeView;
}

const decimalsOk = (v: number, decimals: number) => Math.abs(v * 10 ** decimals - Math.round(v * 10 ** decimals)) < 1e-6;

/** Field → issue code (`required`, `invalid`, `fraction`, `decimals`, `reduced_needs_history`, `over_price`, `not_applicable`). */
export type IntakeIssues = Record<string, string>;

function issuesOf(schema: z.ZodType, value: unknown): IntakeIssues {
  const parsed = schema.safeParse(value);
  if (parsed.success) return {};
  const out: IntakeIssues = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path.map(String).join(".");
    // The step's own rules carry a code as their message; a value out of its shape is `invalid`.
    out[key] ??= issue.code === "custom" ? issue.message : "invalid";
  }
  return out;
}

/** The details step's intake part: each area's basis, construction status and delivery date. */
function detailsSchema() {
  return z
    .object({
      propertyType: z.string(),
      areaSqm: z.number().nullable(),
      landAreaSqm: z.number().nullable(),
      intake: z.object({
        areaBasis: z.enum(AREA_BASES).nullable(),
        landAreaBasis: z.enum(AREA_BASES).nullable(),
        constructionStatus: z.enum(CONSTRUCTION_STATUSES).nullable(),
        expectedDeliveryDate: z.iso.date().nullable(),
      }),
    })
    .superRefine((v, ctx) => {
      const type = v.propertyType as PropertyType;
      // A basis tags an area the lister gave; it means nothing on its own.
      if (v.intake.areaBasis && v.areaSqm === null) ctx.addIssue({ code: "custom", path: ["areaBasis"], message: "area_missing" });
      if (v.intake.landAreaBasis && (v.landAreaSqm === null || !hasLandArea(type))) ctx.addIssue({ code: "custom", path: ["landAreaBasis"], message: "area_missing" });
      if (v.intake.constructionStatus && !hasBuilding(type)) ctx.addIssue({ code: "custom", path: ["constructionStatus"], message: "not_applicable" });
      if (v.intake.expectedDeliveryDate && v.intake.constructionStatus !== "under_construction") {
        ctx.addIssue({ code: "custom", path: ["expectedDeliveryDate"], message: "not_applicable" });
      }
    });
}

function ownershipSchema(decimals: number) {
  return z
    .object({
      price: z.number().nullable(),
      intake: z.object({
        ownershipStatus: z.enum(OWNERSHIP_STATUSES).nullable(),
        sharedFractionNumerator: z.number().int().nullable(),
        sharedFractionDenominator: z.number().int().nullable(),
        sharedCoOwnersCount: z.number().int().nullable(),
        priceState: z.enum(PRICE_STATES).nullable(),
        previousAskingPrice: z.number().nullable(),
      }),
    })
    .superRefine((v, ctx) => {
      const i = v.intake;
      if (v.price !== null && !decimalsOk(v.price, decimals)) ctx.addIssue({ code: "custom", path: ["price"], message: "decimals" });
      if (i.ownershipStatus === "shared") {
        const num = i.sharedFractionNumerator;
        const den = i.sharedFractionDenominator;
        if (num === null || den === null) ctx.addIssue({ code: "custom", path: ["sharedFraction"], message: "required" });
        else if (num < 1 || num >= den) ctx.addIssue({ code: "custom", path: ["sharedFraction"], message: "fraction" });
        if (i.sharedCoOwnersCount === null) ctx.addIssue({ code: "custom", path: ["sharedCoOwnersCount"], message: "required" });
        else if (i.sharedCoOwnersCount < 2) ctx.addIssue({ code: "custom", path: ["sharedCoOwnersCount"], message: "invalid" });
      }
      if (i.priceState === "reduced" && !canMarkReduced(v.price, i.previousAskingPrice)) {
        ctx.addIssue({ code: "custom", path: ["priceState"], message: "reduced_needs_history" });
      }
    });
}

function paymentSchema(decimals: number) {
  return z
    .object({
      listingType: z.string(),
      price: z.number().nullable(),
      intake: z.object({
        paymentPlan: z
          .object({
            downPayment: z.number().nullable(),
            monthlyInstallment: z.number().nullable(),
            installmentMonths: z.number().int().nullable(),
            deliveryLinkedBalancePct: z.number().nullable(),
          })
          .nullable(),
      }),
    })
    .superRefine((v, ctx) => {
      const plan = v.intake.paymentPlan;
      if (!plan) return;
      if (!hasPaymentPlan(v.listingType as ListingType)) return void ctx.addIssue({ code: "custom", path: ["paymentPlan"], message: "not_applicable" });
      for (const key of ["downPayment", "monthlyInstallment", "installmentMonths"] as const) {
        if (plan[key] === null) ctx.addIssue({ code: "custom", path: [`paymentPlan.${key}`], message: "required" });
      }
      for (const key of ["downPayment", "monthlyInstallment"] as const) {
        const value = plan[key];
        if (value !== null && !decimalsOk(value, decimals)) ctx.addIssue({ code: "custom", path: [`paymentPlan.${key}`], message: "decimals" });
      }
      if (plan.downPayment !== null && v.price !== null && plan.downPayment > v.price) {
        ctx.addIssue({ code: "custom", path: ["paymentPlan.downPayment"], message: "over_price" });
      }
    });
}

function finishesSchema() {
  return z
    .object({ propertyType: z.string(), intake: z.object({ finishes: finishesInputSchema.nullable() }) })
    .superRefine((v, ctx) => {
      if (v.intake.finishes && !hasBuilding(v.propertyType as PropertyType)) ctx.addIssue({ code: "custom", path: ["finishes"], message: "not_applicable" });
    });
}

/**
 * The Zod check of one step's intake facts (`details` covers the area bases and construction). Empty when the
 * lister may move on. Problems are keyed by field, so the step can show each one next to its control.
 */
export function intakeStepIssues(step: "details" | IntakeStep, input: IntakeCheckInput, decimals: number): IntakeIssues {
  let raw: IntakeIssues;
  if (step === "details") raw = issuesOf(detailsSchema(), input);
  else if (step === "ownership") raw = issuesOf(ownershipSchema(decimals), input);
  else if (step === "payment") raw = issuesOf(paymentSchema(decimals), input);
  else raw = issuesOf(finishesSchema(), input);
  // Shape errors from the base schema carry the "intake." prefix; the step's own rules use the bare field name.
  return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k.replace(/^intake\.(finishes\.)?/, ""), v]));
}
