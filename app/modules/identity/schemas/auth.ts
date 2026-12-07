import { z } from "zod";
import { phoneCountrySchema, withPhone, type PhoneCountry } from "../../../kernel/shared";

/**
 * Auth input (SPEC §13). Error messages are codes; the UI translates them
 * with `auth.errors.<code>`.
 */

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

export const AUTH_ERROR_CODES = [
  "name_invalid",
  "email_invalid",
  "password_too_short",
  "password_too_long",
  "password_required",
  "phone_invalid",
  "email_taken",
  "invalid_credentials",
  "account_suspended",
  "rate_limited",
] as const;
export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[number];

/** HTTP status for each error (API responses and page actions). */
export const AUTH_ERROR_STATUS: Record<AuthErrorCode, number> = {
  name_invalid: 400,
  email_invalid: 400,
  password_too_short: 400,
  password_too_long: 400,
  password_required: 400,
  phone_invalid: 400,
  email_taken: 409,
  invalid_credentials: 401,
  account_suspended: 403,
  rate_limited: 429,
};

/** Form fields send "" when left empty. */
const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

export const emailSchema = z
  .string({ error: "email_invalid" })
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: "email_invalid" }).max(254, { error: "email_invalid" }));

export const loginSchema = z.object({
  email: emailSchema,
  password: z
    .string({ error: "password_required" })
    .min(1, { error: "password_required" })
    .max(PASSWORD_MAX, { error: "password_too_long" }),
});
export type LoginInput = z.infer<typeof loginSchema>;

/**
 * Registration from a market. The phone is optional and may be from any country: `phoneCountry` (the dialling
 * code picked in the form, defaulting to the market's) reads a number typed without `+`; the output is E.164.
 */
export function registerSchema(countryCode: string) {
  return withPhone(
    z.object({
      name: z.string({ error: "name_invalid" }).trim().min(2, { error: "name_invalid" }).max(80, { error: "name_invalid" }),
      email: emailSchema,
      password: z
        .string({ error: "password_too_short" })
        .min(PASSWORD_MIN, { error: "password_too_short" })
        .max(PASSWORD_MAX, { error: "password_too_long" }),
      phone: z.preprocess(emptyToUndefined, z.string({ error: "phone_invalid" }).max(32, { error: "phone_invalid" }).optional()),
      phoneCountry: phoneCountrySchema(countryCode as PhoneCountry),
      /** "I'm a real-estate agent / brokerage" (SPEC §3): the account starts as an owner, continues to the agent registration, and can't list until approved. */
      asAgent: z.preprocess((v) => v === true || v === "on" || v === "true", z.boolean()).default(false),
    }),
    "phone",
    "phoneCountry",
  );
}
export type RegisterInput = z.infer<ReturnType<typeof registerSchema>>;

/** First error code per field, from a failed parse of the schemas above. */
export function fieldErrors(error: z.ZodError): Record<string, AuthErrorCode> {
  const out: Record<string, AuthErrorCode> = {};
  for (const issue of error.issues) {
    const field = String(issue.path[0] ?? "form");
    const code = (AUTH_ERROR_CODES as readonly string[]).includes(issue.message) ? (issue.message as AuthErrorCode) : null;
    if (code && !out[field]) out[field] = code;
  }
  return out;
}

/** What pages may know about the signed-in user: the kernel's session type (app/kernel/shared/session.ts). */
export type { ClientUser } from "~/kernel/shared";

/** Changing the password on the account page and `POST /api/v1/auth/password` (SPEC §13). */
export const changePasswordSchema = z
  .object({
    currentPassword: z.string({ error: "password_required" }).min(1, { error: "password_required" }).max(PASSWORD_MAX, { error: "password_too_long" }),
    newPassword: z
      .string({ error: "password_too_short" })
      .min(PASSWORD_MIN, { error: "password_too_short" })
      .max(PASSWORD_MAX, { error: "password_too_long" }),
    confirmPassword: z.string({ error: "password_mismatch" }),
  })
  .superRefine((v, ctx) => {
    if (v.newPassword !== v.confirmPassword) ctx.addIssue({ code: "custom", path: ["confirmPassword"], message: "password_mismatch" });
    else if (v.newPassword === v.currentPassword) ctx.addIssue({ code: "custom", path: ["newPassword"], message: "password_unchanged" });
  });
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
