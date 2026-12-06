import { z } from "zod";
import { isPhoneCountry, isValidPhone, normalizePhone, type PhoneCountry } from "../phone";

/**
 * The "phone country" field of a form (the dialling-code selector, labelled "Phone country", never "country"):
 * any country, case-insensitive; empty or missing → `fallback` (the market). Separate from the markets
 * (`countries.is_active`): it only decides how a number typed without `+` is read.
 */
export const phoneCountrySchema = (fallback: PhoneCountry) =>
  z.preprocess(
    (v) => (v === undefined || v === null || (typeof v === "string" && v.trim() === "") ? fallback : typeof v === "string" ? v.trim().toUpperCase() : v),
    z.string({ error: "phone_invalid" }).refine(isPhoneCountry, { error: "phone_invalid" }),
  ) as unknown as z.ZodType<PhoneCountry, unknown>;

/**
 * Checks the phone field `phoneKey` with the phone country `countryKey` and outputs it as E.164. The error is
 * reported on the phone field even when other fields fail too (one code per field in a form).
 */
export function withPhone<T extends Record<string, unknown>>(schema: z.ZodType<T>, phoneKey: keyof T & string, countryKey: keyof T & string, error = "phone_invalid") {
  return schema
    .refine((v) => typeof v[phoneKey] !== "string" || isValidPhone(v[phoneKey] as string, String(v[countryKey])), {
      path: [phoneKey],
      error,
      when: (payload) => !payload.issues.some((i) => i.path?.[0] === phoneKey || i.path?.[0] === countryKey),
    })
    .transform((v): T => (typeof v[phoneKey] === "string" ? { ...v, [phoneKey]: normalizePhone(v[phoneKey] as string, String(v[countryKey])) } : v));
}
