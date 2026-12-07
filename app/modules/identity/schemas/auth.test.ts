import { describe, expect, it } from "vitest";
import { issueCodes } from "~/kernel/shared";
import { changePasswordSchema, fieldErrors, loginSchema, registerSchema } from "./auth";

const register = registerSchema("JO");

describe("auth schemas", () => {
  it("normalizes the email and treats an empty phone as absent", () => {
    const r = register.parse({ name: "  Sami  ", email: " Sami@Example.COM ", password: "12345678", phone: "  " });
    expect(r).toEqual({ name: "Sami", email: "sami@example.com", password: "12345678", phone: undefined, phoneCountry: "JO", asAgent: false });
    expect(register.parse({ name: "Sami", email: "s@e.com", password: "12345678", asAgent: "on" }).asAgent).toBe(true);
  });

  it("accepts Jordanian phone formats", () => {
    for (const phone of ["0791234567", "79 123 4567", "06 512 3456", "+962 77 123 4567"]) {
      expect(register.safeParse({ name: "Sami", email: "s@e.com", password: "12345678", phone }).success).toBe(true);
    }
  });

  it("accepts a mobile from any country and stores it as E.164", () => {
    const cases: Array<[string, string, string]> = [
      ["KW", "5123 4567", "+96551234567"],
      ["SA", "051 234 5678", "+966512345678"],
      ["AE", "050 123 4567", "+971501234567"],
      ["GB", "07911 123456", "+447911123456"],
      ["US", "(415) 555-2671", "+14155552671"],
      ["JO", "+44 7911 123456", "+447911123456"], // typed internationally: the picked country doesn't matter
    ];
    for (const [phoneCountry, phone, e164] of cases) {
      expect(register.parse({ name: "Sami", email: "s@e.com", password: "12345678", phone, phoneCountry }).phone).toBe(e164);
    }
  });

  it("refuses an invalid number or an unknown phone country", () => {
    for (const [phoneCountry, phone] of [["KW", "2200 1234"], ["GB", "07700 900123"], ["US", "555 0100"], ["XX", "0791234567"]]) {
      const r = register.safeParse({ name: "Sami", email: "s@e.com", password: "12345678", phone, phoneCountry });
      expect(r.success).toBe(false);
      if (!r.success) expect(Object.values(fieldErrors(r.error))).toEqual(["phone_invalid"]);
    }
  });

  it("reports one code per field", () => {
    const r = register.safeParse({ name: "S", email: "nope", password: "short", phone: "0761234567" });
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(fieldErrors(r.error)).toEqual({
        name: "name_invalid",
        email: "email_invalid",
        password: "password_too_short",
        phone: "phone_invalid",
      });
    }
  });

  it("handles missing form fields (null from FormData)", () => {
    const r = loginSchema.safeParse({ email: null, password: null });
    expect(r.success).toBe(false);
    if (!r.success) expect(fieldErrors(r.error)).toEqual({ email: "email_invalid", password: "password_required" });
  });

  it("caps password length", () => {
    const r = register.safeParse({ name: "Sami", email: "s@e.com", password: "x".repeat(129) });
    expect(r.success).toBe(false);
    if (!r.success) expect(fieldErrors(r.error).password).toBe("password_too_long");
  });

  it("change password: confirmation must match and the new one must differ", () => {
    const mismatch = changePasswordSchema.safeParse({ currentPassword: "old-pass", newPassword: "new-password", confirmPassword: "other" });
    expect(!mismatch.success && issueCodes(mismatch.error)).toEqual({ confirmPassword: "password_mismatch" });
    const same = changePasswordSchema.safeParse({ currentPassword: "same-password", newPassword: "same-password", confirmPassword: "same-password" });
    expect(!same.success && issueCodes(same.error)).toEqual({ newPassword: "password_unchanged" });
    const short = changePasswordSchema.safeParse({ currentPassword: "x", newPassword: "short", confirmPassword: "short" });
    expect(!short.success && issueCodes(short.error).newPassword).toBe("password_too_short");
    expect(changePasswordSchema.safeParse({ currentPassword: "x", newPassword: "long-enough", confirmPassword: "long-enough" }).success).toBe(true);
  });
});
