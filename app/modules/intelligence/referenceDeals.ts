import { z } from "zod";
import { hasContactDetails, hasField, isLand, LAND_ZONINGS, PROPERTY_TYPES, type PropertyType } from "~/modules/listings/shared";
import { toWesternDigits } from "~/kernel/shared";

/**
 * Reference deals from partner real-estate offices (SPEC §28.9, milestone 12a): the option lists, the deal fields and
 * their checks. One definition for the printable Word form, the Excel template and its import, manual entry and the
 * API, so the paper form never drifts from the data entry. Staff only: nothing here is ever public.
 */

export const DEAL_TYPES = ["sale", "annual_lease", "investment_lease"] as const;
export type DealType = (typeof DEAL_TYPES)[number];
/** The same values as the listings' `finishing` (SPEC §4.1, from 12b). */
export const FINISHINGS = ["super_deluxe", "deluxe", "standard", "unfinished"] as const;
export const FURNISHED = ["yes", "no", "partial"] as const;
export const PAYMENT_METHODS = ["cash", "bank_finance", "owner_instalments", "mixed", "unknown"] as const;
export const BUYER_CATEGORIES = ["jordanian_resident", "jordanian_abroad", "gulf", "other_nationality", "company", "unknown"] as const;
export const EVIDENCE_TYPES = ["sale_contract_or_title_deed", "lease_contract", "commission_invoice", "office_records_only"] as const;
export const VERIFICATION_STATUSES = ["unverified", "evidence_seen", "dls_matched", "rejected"] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];
/** What the person entering a deal may record; `dls_matched` is the reviewer's, `rejected` comes with a rejection. */
export const ENTRY_VERIFICATION = ["unverified", "evidence_seen"] as const;
export const REVIEW_VERIFICATION = ["unverified", "evidence_seen", "dls_matched"] as const;
export const APPROVAL_STATUSES = ["pending", "approved", "rejected"] as const;
export const BATCH_SOURCES = ["form", "excel"] as const;
export type BatchSource = (typeof BATCH_SOURCES)[number];
export const BATCH_STATUSES = ["draft", "awaiting_approval", "returned", "approved", "partially_approved", "rolled_back"] as const;
export type BatchStatus = (typeof BATCH_STATUSES)[number];
/** A batch can be edited (deals, scan, import) only in these. */
export const EDITABLE_BATCH_STATUSES: readonly BatchStatus[] = ["draft", "returned"];

/** The printed reference number on a form (`TX-FORM-000045`). */
export const FORM_NUMBER = /^TX-FORM-\d{6,}$/;
export const formatFormNumber = (n: number): string => `TX-FORM-${String(n).padStart(6, "0")}`;

/** The version of the data-sharing terms printed on the form's cover page (text: i18n `referenceDeals.form.terms`). */
export const SHARING_TERMS_VERSION = "2026-12";
/** Deal pages in one printed form. */
export const FORM_MAX_DEALS = 50;
/** Deals in one batch (manual entry and Excel together). */
export const BATCH_MAX_DEALS = 500;
export const NOTE_MAX = 500;
export const REASON_MAX = 500;

/** Duplicate check (SPEC §28.9): price within 2 %, date within 30 days. */
export const DUPLICATE_PRICE_TOLERANCE = 0.02;
export const DUPLICATE_DAYS = 30;
/** Outliers: outside 1.5 × IQR of price per m² for the area, type and deal type, once there are this many deals. */
export const OUTLIER_IQR_FACTOR = 1.5;
export const OUTLIER_MIN_DEALS = 4;

/** Public use (from 12b): aggregates only, at least 5 deals from at least 2 offices. Nothing reads it publicly yet. */
export const PUBLIC_MIN_DEALS = 5;
export const PUBLIC_MIN_OFFICES = 2;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s: string) => DATE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
export const isoDateSchema = z.string().trim().refine(validDate, "invalid");

/** Today in Jordan as YYYY-MM-DD. */
export function todayInAmman(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Amman", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** A money amount as typed: Western or Arabic digits, optional thousands separators, up to 3 decimals. */
const money = z
  .union([z.string(), z.number()])
  .transform((v) => toWesternDigits(String(v)).replace(/[,\s٬]/g, "").replace("٫", "."))
  .refine((v) => /^\d{1,11}(\.\d{1,3})?$/.test(v) && Number(v) > 0, "invalid");

const blankToUndefined = (v: unknown) => (v === "" || v === null ? undefined : v);
const optionalMoney = z.preprocess(blankToUndefined, money.optional());
const optionalInt = (min: number, max: number) =>
  z.preprocess((v) => (typeof v === "string" ? (v.trim() === "" ? undefined : Number(toWesternDigits(v.trim()))) : v === null ? undefined : v), z.number().int().min(min).max(max).optional());
const optionalArea = z.preprocess(
  (v) => (typeof v === "string" ? (v.trim() === "" ? undefined : Number(toWesternDigits(v.trim()).replace(/,/g, ""))) : v === null ? undefined : v),
  z.number().positive().max(100_000_000).optional(),
);
const optionalEnum = <T extends readonly [string, ...string[]]>(values: T) => z.preprocess(blankToUndefined, z.enum(values).optional());
const parcelPart = z.preprocess(
  (v) => (typeof v === "string" ? toWesternDigits(v).trim() || undefined : v === null ? undefined : v),
  z.string().max(60).optional(),
);

/** One deal, as entered by hand or read from an Excel row (after area matching). */
export const dealInputSchema = z
  .object({
    dealType: z.enum(DEAL_TYPES),
    dealDate: isoDateSchema,
    propertyType: z.enum(PROPERTY_TYPES),
    adminAreaId: z.coerce.number().int().positive().max(2_147_483_647),
    finalPrice: money,
    askingPrice: optionalMoney,
    areaSqm: optionalArea,
    landAreaSqm: optionalArea,
    landZoning: optionalEnum(LAND_ZONINGS),
    bedrooms: optionalInt(0, 50),
    bathrooms: optionalInt(0, 50),
    floorNumber: optionalInt(-5, 200),
    buildingAgeYears: optionalInt(0, 300),
    finishing: optionalEnum(FINISHINGS),
    furnished: optionalEnum(FURNISHED),
    daysOnMarket: optionalInt(0, 3650),
    paymentMethod: z.preprocess(blankToUndefined, z.enum(PAYMENT_METHODS).default("unknown")),
    buyerCategory: z.preprocess(blankToUndefined, z.enum(BUYER_CATEGORIES).default("unknown")),
    evidenceType: z.enum(EVIDENCE_TYPES),
    verificationStatus: z.preprocess(blankToUndefined, z.enum(ENTRY_VERIFICATION).default("unverified")),
    parcelVillage: parcelPart,
    parcelBasin: parcelPart,
    parcelNumber: parcelPart,
    notes: z.preprocess((v) => (typeof v === "string" ? v.trim() || undefined : v === null ? undefined : v), z.string().max(NOTE_MAX).optional()),
  })
  .superRefine((d, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    const land = isLand(d.propertyType);
    if (land && d.landAreaSqm === undefined) issue("landAreaSqm", "required");
    if (!land && d.areaSqm === undefined) issue("areaSqm", "required");
    if (!land && d.landZoning !== undefined) issue("landZoning", "not_for_type");
    const fieldOf: Array<[keyof typeof d, Parameters<typeof hasField>[1]]> = [
      ["bedrooms", "bedrooms"],
      ["bathrooms", "bathrooms"],
      ["buildingAgeYears", "ageYears"],
      ["furnished", "furnished"],
    ];
    for (const [key, field] of fieldOf) if (d[key] !== undefined && !hasField(d.propertyType, field)) issue(key, "not_for_type");
    if (land && (d.floorNumber !== undefined || d.finishing !== undefined)) issue(d.floorNumber !== undefined ? "floorNumber" : "finishing", "not_for_type");
    if (d.dealDate < "2000-01-01" || d.dealDate > todayInAmman()) issue("dealDate", "out_of_range");
    // The evidence must fit the deal: a lease contract for a lease, a sale contract or title deed for a sale.
    if (d.evidenceType === "lease_contract" && d.dealType === "sale") issue("evidenceType", "not_for_deal");
    if (d.evidenceType === "sale_contract_or_title_deed" && d.dealType !== "sale") issue("evidenceType", "not_for_deal");
    // Village / basin / parcel: all three or none.
    const parts = [d.parcelVillage, d.parcelBasin, d.parcelNumber].filter((p) => p !== undefined).length;
    if (parts !== 0 && parts !== 3) issue("parcelNumber", "parcel_incomplete");
    // Never names, phones or IDs of buyers or sellers: notes with contact details are refused.
    if (d.notes && hasContactDetails(d.notes)) issue("notes", "contact_details");
  });
export type DealInput = z.output<typeof dealInputSchema>;
export type DealInputRaw = z.input<typeof dealInputSchema>;

/** The size a deal's price per m² is computed on: the land area for land, the built area otherwise. */
export const sizeOf = (d: { propertyType: PropertyType | string; areaSqm?: number | null; landAreaSqm?: number | null }): number | null =>
  (isLand(d.propertyType as PropertyType) ? d.landAreaSqm : d.areaSqm) ?? null;

/** `{ field: code }` from a failed parse (the first issue per field). */
export function dealIssueCodes(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of error.issues) {
    const key = String(i.path[0] ?? "_");
    if (out[key]) continue;
    out[key] = i.code === "custom" ? i.message : i.code === "invalid_value" || i.code === "invalid_type" ? (i.input === undefined ? "required" : "invalid") : i.code === "too_big" ? "too_long" : "invalid";
  }
  return out;
}

// ── Offices and batches ──────────────────────────────────────────────────────

const optionalText = (max: number) => z.preprocess((v) => (typeof v === "string" ? v.trim() || undefined : v === null ? undefined : v), z.string().max(max).optional());

export const officeInputSchema = z.object({
  nameAr: z.string().trim().min(2).max(120),
  nameEn: optionalText(120),
  organizationId: z.preprocess(blankToUndefined, z.coerce.number().int().positive().max(2_147_483_647).optional()),
  officeAdminAreaId: z.coerce.number().int().positive().max(2_147_483_647),
  contactPhone: optionalText(30),
  phoneCountry: z.string().regex(/^[A-Z]{2}$/).default("JO"),
  /** The day the office signed the data-sharing terms (the version printed on the form is recorded with it). */
  sharingConsentOn: z.preprocess(blankToUndefined, isoDateSchema.optional()),
});
export type OfficeInput = z.output<typeof officeInputSchema>;

export const batchInputSchema = z
  .object({
    officeId: z.coerce.number().int().positive().max(2_147_483_647),
    formNumber: z.string().trim().toUpperCase().regex(FORM_NUMBER),
    source: z.enum(BATCH_SOURCES),
    periodFrom: isoDateSchema,
    periodTo: isoDateSchema,
    note: optionalText(NOTE_MAX),
  })
  .refine((b) => b.periodFrom <= b.periodTo, { path: ["periodTo"], message: "before_start" });
export type BatchInput = z.output<typeof batchInputSchema>;

export const batchListQuerySchema = z.object({
  status: z.enum([...BATCH_STATUSES, "all"] as const).default("all"),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
});

export const formDownloadQuerySchema = z.object({
  officeId: z.preprocess(blankToUndefined, z.coerce.number().int().positive().max(2_147_483_647).optional()),
  periodFrom: z.preprocess(blankToUndefined, isoDateSchema.optional()),
  periodTo: z.preprocess(blankToUndefined, isoDateSchema.optional()),
  deals: z.coerce.number().int().min(1).max(FORM_MAX_DEALS).default(10),
  lang: z.enum(["ar", "en"]).default("ar"),
});

const reason = z.string().trim().min(1).max(REASON_MAX);

/** The reviewer's decision: every pending deal approved or rejected (a reason each); at least one approved. */
export const batchDecisionSchema = z.object({
  decisions: z
    .array(
      z
        .object({
          id: z.coerce.number().int().positive(),
          outcome: z.enum(["approve", "reject"]),
          reason: optionalText(REASON_MAX),
          verification: z.preprocess(blankToUndefined, z.enum(REVIEW_VERIFICATION).optional()),
        })
        .refine((d) => d.outcome === "approve" || d.reason !== undefined, { path: ["reason"], message: "required" }),
    )
    .min(1)
    .max(BATCH_MAX_DEALS),
});
export const batchReturnSchema = z.object({ note: reason });
export const batchRollbackSchema = z.object({ reason });

export const REFERENCE_ERROR_STATUS = {
  not_found: 404,
  not_editable: 409,
  not_awaiting: 409,
  not_decided: 409,
  self_approval: 403,
  not_approver: 403,
  forbidden: 403,
  form_number_unknown: 400,
  form_number_used: 409,
  office_area_invalid: 400,
  organization_unknown: 400,
  organization_taken: 409,
  phone_invalid: 400,
  area_invalid: 400,
  out_of_period: 400,
  no_deals: 409,
  too_many_deals: 409,
  scan_required: 409,
  decisions_incomplete: 400,
  none_approved: 400,
  document_unsupported: 415,
  document_too_large: 413,
  document_invalid: 400,
  excel_invalid: 400,
  no_scan: 404,
} as const;
export type ReferenceErrorCode = keyof typeof REFERENCE_ERROR_STATUS;

// ── The columns of the form and the Excel file ───────────────────────────────

export type ColumnKind = "enum" | "date" | "money" | "number" | "text" | "area";
export interface DealColumn {
  /** The Excel header key and the i18n key (`referenceDeals.fields.<key>`). */
  key: string;
  /** The deal field it fills (the area columns are matched to `adminAreaId`). */
  field: keyof DealInputRaw | "governorate" | "city" | "area";
  kind: ColumnKind;
  /** For `enum`: the values and the i18n prefix of their labels. */
  values?: readonly string[];
  labelPrefix?: string;
  required?: boolean;
}

/** In form and Excel order. */
export const DEAL_COLUMNS: readonly DealColumn[] = [
  { key: "deal_type", field: "dealType", kind: "enum", values: DEAL_TYPES, labelPrefix: "referenceDeals.dealTypes", required: true },
  { key: "deal_date", field: "dealDate", kind: "date", required: true },
  { key: "property_type", field: "propertyType", kind: "enum", values: PROPERTY_TYPES, labelPrefix: "propertyTypes", required: true },
  { key: "governorate", field: "governorate", kind: "area", required: true },
  { key: "city", field: "city", kind: "area" },
  { key: "area", field: "area", kind: "area" },
  { key: "final_price", field: "finalPrice", kind: "money", required: true },
  { key: "asking_price", field: "askingPrice", kind: "money" },
  { key: "area_sqm", field: "areaSqm", kind: "number" },
  { key: "land_area_sqm", field: "landAreaSqm", kind: "number" },
  { key: "land_zoning", field: "landZoning", kind: "enum", values: LAND_ZONINGS, labelPrefix: "landZoning" },
  { key: "bedrooms", field: "bedrooms", kind: "number" },
  { key: "bathrooms", field: "bathrooms", kind: "number" },
  { key: "floor_number", field: "floorNumber", kind: "number" },
  { key: "building_age_years", field: "buildingAgeYears", kind: "number" },
  { key: "finishing", field: "finishing", kind: "enum", values: FINISHINGS, labelPrefix: "referenceDeals.finishing" },
  { key: "furnished", field: "furnished", kind: "enum", values: FURNISHED, labelPrefix: "referenceDeals.furnished" },
  { key: "days_on_market", field: "daysOnMarket", kind: "number" },
  { key: "payment_method", field: "paymentMethod", kind: "enum", values: PAYMENT_METHODS, labelPrefix: "referenceDeals.paymentMethods" },
  { key: "buyer_category", field: "buyerCategory", kind: "enum", values: BUYER_CATEGORIES, labelPrefix: "referenceDeals.buyerCategories" },
  { key: "evidence_type", field: "evidenceType", kind: "enum", values: EVIDENCE_TYPES, labelPrefix: "referenceDeals.evidenceTypes", required: true },
  { key: "parcel_village", field: "parcelVillage", kind: "text" },
  { key: "parcel_basin", field: "parcelBasin", kind: "text" },
  { key: "parcel_number", field: "parcelNumber", kind: "text" },
  { key: "notes", field: "notes", kind: "text" },
];
