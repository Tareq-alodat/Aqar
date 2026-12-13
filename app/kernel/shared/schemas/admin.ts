import { z } from "zod";
import { SITE_COUNTRIES } from "../countries";
import { LEGAL_EXTRA_KEYS } from "../companyLegal";
import { emptyToNull, idParamSchema, reasonSchema } from "./backoffice";

/**
 * Administration schemas (SPEC §2.1, §9; milestone 7g): the countries screen (activation, legal settings), the
 * audit-log browser's filters. Every change carries a required reason (`reasonSchema`).
 */

/** A supported country code in upper case ("JO"), from a route param ("jo") or a form. */
export const countryCodeParamSchema = z
  .string({ error: "invalid_input" })
  .trim()
  .toLowerCase()
  .pipe(z.enum(SITE_COUNTRIES, { error: "invalid_input" }))
  .transform((s) => s.toUpperCase());

export const countryActivationSchema = z.object({
  active: z.enum(["true", "false"], { error: "invalid_input" }).transform((v) => v === "true"),
  reason: reasonSchema,
});

/** Empty, blank or absent → null (query strings and forms leave fields out). */
const blankToNull = (v: unknown) => (v === undefined ? null : emptyToNull(v));

const optionalText = (max: number, pattern?: RegExp) =>
  z.preprocess(
    blankToNull,
    (pattern ? z.string().trim().min(1).max(max).regex(pattern, { error: "invalid_format" }) : z.string().trim().min(2, { error: "invalid_input" }).max(max, { error: "invalid_input" })).nullable(),
  );

/** Same formats the COMPANY_* variables had (server/kernel/env.ts before 7g). */
const REGISTRY_NUMBER = /^[0-9A-Za-z/-]{1,40}$/;
const TAX_NUMBER = /^[0-9]{5,20}$/;

/**
 * The legal record form. Every field may be empty (an inactive country fills it in over time); the service refuses an
 * incomplete record for an active country.
 */
export const legalSettingsFormSchema = z.object({
  nameAr: optionalText(200),
  nameEn: optionalText(200),
  commercialRegistrationNumber: optionalText(40, REGISTRY_NUMBER),
  taxNumber: optionalText(20, TAX_NUMBER),
  salesTaxRegistered: z.preprocess(blankToNull, z.enum(["true", "false"], { error: "invalid_input" }).nullable()),
  dlsLicenseNumber: optionalText(40, REGISTRY_NUMBER),
  reason: reasonSchema,
});
export type LegalSettingsForm = z.infer<typeof legalSettingsFormSchema>;

/** The country's general sales-tax rate (SPEC §19.6, `countries.sales_tax_rate`), entered in percent (16 = 16 %). */
export const salesTaxRateFormSchema = z.object({
  salesTaxRatePct: z.coerce.number({ error: "invalid_input" }).min(0, { error: "invalid_input" }).max(99.99, { error: "invalid_input" }),
  reason: reasonSchema,
});

/** `extra.<key>` form fields of a country's own required items (keys from `LEGAL_EXTRA_KEYS`). */
export function legalExtraFromForm(code: string, form: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of LEGAL_EXTRA_KEYS[code] ?? []) {
    const v = form[`extra.${key}`];
    if (typeof v === "string" && v.trim()) out[key] = v.trim().slice(0, 100);
  }
  return out;
}

const dateSchema = z.preprocess(blankToNull, z.iso.date({ error: "invalid_input" }).nullable());

/** The audit browser's filters (query string). Actions and entity types are checked against the kernel's lists. */
export const auditFiltersSchema = z.object({
  action: z.preprocess(blankToNull, z.string().regex(/^[a-z_]{1,60}$/, { error: "invalid_input" }).nullable()),
  entityType: z.preprocess(blankToNull, z.string().regex(/^[a-z_]{1,40}$/, { error: "invalid_input" }).nullable()),
  entityId: z.preprocess(blankToNull, idParamSchema.nullable()),
  actorId: z.preprocess(blankToNull, idParamSchema.nullable()),
  from: dateSchema,
  to: dateSchema,
  page: z.preprocess(blankToNull, z.coerce.number().int().min(1).max(10_000).nullable()),
});
export type AuditFiltersInput = z.infer<typeof auditFiltersSchema>;
