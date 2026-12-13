import { z } from "zod";
import { FURNISHED_OPTIONS, toWesternDigits, type ListingType } from "../../../kernel/shared";
import { APARTMENT_STYLES, LAND_ZONINGS, type PropertyType } from "../propertyTypes";
import {
  AREA_BASES,
  CONSTRUCTION_STATUSES,
  finishesInputSchema,
  hasBuilding,
  hasLandArea,
  hasPaymentPlan,
  intakeStepSchema,
  LISTER_TYPES,
  MIXER_ORIGINS,
  OWNERSHIP_STATUSES,
  paymentPlanInputSchema,
  PRICE_STATES,
  SECURITY_DOOR_TYPES,
} from "./intake";
import { detailApplies, detailsStepSchema, type DraftView, type WizardStep } from "./listingForm";

/**
 * Listing assistant, phase 2 of the listing intake (SPEC §37.3, §37.3a): the lister pastes an informal ad and the
 * assistant reads what it states into the wizard's fields. This file is the one catalog of the fields it may
 * fill, shared by the server (prompt, checks) and the wizard (suggestions, "assistant filled" marks).
 *
 * The assistant only copies stated facts into fields (SPEC §40.1 AI boundary): no field here is a judgement, a
 * score or a computed value. That is why `homeSystemsQualityIndex` (a 1–5 score) and `finishesNotes` (a free
 * summary) are not in the catalog, and the title and description are never written by it. Every value it
 * proposes is checked with the same Zod schema as the manual-entry path before the lister sees it, and again
 * when the confirmed value is saved.
 */

type Kind = "money" | "decimal" | "integer" | "boolean" | "date" | "text" | { enum: readonly string[] };

interface FieldDef {
  kind: Kind;
  /** Where the value is saved: a details-step key, an intake fact, or a part of the payment plan / fit-out block. */
  group: "details" | "intake" | "paymentPlan" | "finishes";
  /** The wizard step that shows the field (with the intake steps on). */
  step: WizardStep;
}

const enumOf = (values: readonly string[]): Kind => ({ enum: values });

export const ASSISTANT_FIELD_DEFS = {
  price: { kind: "money", group: "details", step: "ownership" },
  areaSqm: { kind: "decimal", group: "details", step: "details" },
  landAreaSqm: { kind: "decimal", group: "details", step: "details" },
  landZoning: { kind: enumOf(LAND_ZONINGS), group: "details", step: "details" },
  apartmentStyle: { kind: enumOf(APARTMENT_STYLES), group: "details", step: "details" },
  bedrooms: { kind: "integer", group: "details", step: "details" },
  bathrooms: { kind: "integer", group: "details", step: "details" },
  floors: { kind: "integer", group: "details", step: "details" },
  floorNumber: { kind: "integer", group: "details", step: "details" },
  ageYears: { kind: "integer", group: "details", step: "details" },
  parking: { kind: "boolean", group: "details", step: "details" },
  garden: { kind: "boolean", group: "details", step: "details" },
  pool: { kind: "boolean", group: "details", step: "details" },
  elevator: { kind: "boolean", group: "details", step: "details" },
  furnished: { kind: enumOf(FURNISHED_OPTIONS), group: "details", step: "finishes" },
  areaBasis: { kind: enumOf(AREA_BASES), group: "intake", step: "details" },
  landAreaBasis: { kind: enumOf(AREA_BASES), group: "intake", step: "details" },
  constructionStatus: { kind: enumOf(CONSTRUCTION_STATUSES), group: "intake", step: "details" },
  expectedDeliveryDate: { kind: "date", group: "intake", step: "details" },
  ownershipStatus: { kind: enumOf(OWNERSHIP_STATUSES), group: "intake", step: "ownership" },
  sharedFractionNumerator: { kind: "integer", group: "intake", step: "ownership" },
  sharedFractionDenominator: { kind: "integer", group: "intake", step: "ownership" },
  sharedCoOwnersCount: { kind: "integer", group: "intake", step: "ownership" },
  priceState: { kind: enumOf(PRICE_STATES), group: "intake", step: "ownership" },
  registrationFeeExempt: { kind: "boolean", group: "intake", step: "ownership" },
  listerType: { kind: enumOf(LISTER_TYPES), group: "intake", step: "ownership" },
  "paymentPlan.downPayment": { kind: "money", group: "paymentPlan", step: "payment" },
  "paymentPlan.monthlyInstallment": { kind: "money", group: "paymentPlan", step: "payment" },
  "paymentPlan.installmentMonths": { kind: "integer", group: "paymentPlan", step: "payment" },
  "paymentPlan.deliveryLinkedBalancePct": { kind: "decimal", group: "paymentPlan", step: "payment" },
  "finishes.fixtureBrand": { kind: "text", group: "finishes", step: "finishes" },
  "finishes.mixerOrigin": { kind: enumOf(MIXER_ORIGINS), group: "finishes", step: "finishes" },
  "finishes.securityDoorType": { kind: enumOf(SECURITY_DOOR_TYPES), group: "finishes", step: "finishes" },
  "finishes.furnitureBrand": { kind: "text", group: "finishes", step: "finishes" },
  "finishes.furnitureHasWarranty": { kind: "boolean", group: "finishes", step: "finishes" },
} as const satisfies Record<string, FieldDef>;

export type AssistantField = keyof typeof ASSISTANT_FIELD_DEFS;
export const ASSISTANT_FIELDS = Object.keys(ASSISTANT_FIELD_DEFS) as AssistantField[];
export const assistantFieldSchema = z.enum(ASSISTANT_FIELDS as [AssistantField, ...AssistantField[]]);

/** A value as the wizard's fields hold it. */
export type AssistantValue = string | number | boolean;

/** One field the assistant read from the text, already checked; filled only once the lister confirms it. */
export interface AssistantProposal {
  field: AssistantField;
  step: WizardStep;
  value: AssistantValue;
  /** The words of the pasted text the value was read from (contact details masked). */
  quote: string;
}

/** Pasted text: at most the description's length. */
export const ASSISTANT_TEXT_MAX = 5000;
export const ASSISTANT_TEXT_MIN = 10;

/** POST /api/v1/my/listings/:id/assistant/extract */
export const assistantExtractSchema = z.object({ text: z.string().trim().min(ASSISTANT_TEXT_MIN).max(ASSISTANT_TEXT_MAX) }).strict();


// ── Which fields apply ──────────────────────────────────────────────────────

/** Whether the field exists for the listing's property and listing type (the same rules as the manual steps). */
export function assistantFieldApplies(field: AssistantField, type: PropertyType, listingType: ListingType): boolean {
  const def = ASSISTANT_FIELD_DEFS[field];
  if (def.group === "details") return detailApplies(type, field as Parameters<typeof detailApplies>[1]);
  if (def.group === "paymentPlan") return hasPaymentPlan(listingType);
  if (def.group === "finishes") return hasBuilding(type);
  if (field === "landAreaBasis") return hasLandArea(type);
  if (field === "constructionStatus" || field === "expectedDeliveryDate") return hasBuilding(type);
  return true;
}

// ── Reading and checking a value ────────────────────────────────────────────


/** A number as written ("85,000", "٨٥٠٠٠", "1.5"); null when it is not one plain number. */
export function readNumber(raw: string): number | null {
  const s = toWesternDigits(raw)
    .trim()
    .replace(/[٬,\s]/g, "")
    .replace("٫", ".");
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** The Zod schema that checks a field on the manual-entry path (details step, intake step, plan, fit-out). */
function fieldSchema(field: AssistantField): z.ZodType {
  const def = ASSISTANT_FIELD_DEFS[field];
  const shape = (s: { shape: Record<string, z.ZodType> }, key: string) => s.shape[key]!;
  if (def.group === "details") return shape(detailsStepSchema, field);
  if (def.group === "intake") return shape(intakeStepSchema, field);
  const key = field.split(".")[1]!;
  return def.group === "paymentPlan" ? shape(paymentPlanInputSchema, key) : shape(finishesInputSchema, key);
}

const decimalsOk = (v: number, decimals: number) => Math.abs(v * 10 ** decimals - Math.round(v * 10 ** decimals)) < 1e-6;

/**
 * The assistant's raw value (always text) as the field's value, checked with the field's manual-entry Zod schema
 * and the currency's decimals. Null when it is not a valid value for the field: such a value is dropped, never
 * guessed into shape.
 */
export function parseAssistantValue(field: AssistantField, raw: string, currencyDecimals: number): AssistantValue | null {
  const def = ASSISTANT_FIELD_DEFS[field];
  const kind: Kind = def.kind;
  const text = raw.trim();
  if (!text) return null;
  let value: AssistantValue | null;
  if (kind === "money" || kind === "decimal" || kind === "integer") {
    value = readNumber(text);
    if (value === null) return null;
    if (kind === "integer" && !Number.isInteger(value)) return null;
    if (kind === "money" && !decimalsOk(value, currencyDecimals)) return null;
  } else if (kind === "boolean") {
    value = text === "true" ? true : text === "false" ? false : null;
  } else if (kind === "date") {
    value = /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
  } else if (kind === "text") {
    value = text;
  } else {
    value = kind.enum.includes(text) ? text : null;
  }
  if (value === null) return null;
  return fieldSchema(field).safeParse(value).success ? value : null;
}

// ── The draft's current value (marks) ───────────────────────────────────────

/** What the draft holds now for a field (null when empty). */
export function assistantCurrentValue(draft: Pick<DraftView, "details" | "intake">, field: AssistantField): AssistantValue | null {
  const def = ASSISTANT_FIELD_DEFS[field];
  if (def.group === "details") return (draft.details[field as keyof DraftView["details"]] as AssistantValue | null) ?? null;
  if (def.group === "intake") return (draft.intake[field as keyof DraftView["intake"]] as AssistantValue | null) ?? null;
  const key = field.split(".")[1]!;
  const block = def.group === "paymentPlan" ? draft.intake.paymentPlan : draft.intake.finishes;
  return block ? ((block as Record<string, AssistantValue | null>)[key] ?? null) : null;
}

/** The confirmed fields that still hold the value the lister confirmed: those carry the "assistant filled" mark. */
export function stillFilled(draft: Pick<DraftView, "details" | "intake">, stored: Record<string, unknown> | null | undefined): Partial<Record<AssistantField, AssistantValue>> {
  const out: Partial<Record<AssistantField, AssistantValue>> = {};
  for (const [key, value] of Object.entries(stored ?? {})) {
    const field = assistantFieldSchema.safeParse(key);
    if (!field.success) continue;
    if (assistantCurrentValue(draft, field.data) === value) out[field.data] = value as AssistantValue;
  }
  return out;
}
