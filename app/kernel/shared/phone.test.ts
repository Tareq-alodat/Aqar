import { describe, expect, it } from "vitest";
import { callingCode, isPhoneCountry, maskPhone, normalizePhone, phoneCountries } from "./phone";

describe("normalizePhone", () => {
  it.each([
    // Jordan mobile: 07[789]XXXXXXX, with or without the leading 0
    ["JO", "0791234567", "+962791234567"],
    ["JO", "0771234567", "+962771234567"],
    ["JO", "0781234567", "+962781234567"],
    ["JO", "791234567", "+962791234567"],
    ["JO", "79 123 4567", "+962791234567"],
    ["JO", "079 123 4567", "+962791234567"],
    ["JO", "٠٧٩١٢٣٤٥٦٧", "+962791234567"],
    ["JO", "+962 79 123 4567", "+962791234567"],
    ["JO", "00962791234567", "+962791234567"],
    ["JO", "+962 0791234567", "+962791234567"],
    ["JO", "+962-(79)-123.4567", "+962791234567"],
    // Jordan landline: 0[2356]XXXXXXX
    ["JO", "065123456", "+96265123456"],
    ["JO", "06 512 3456", "+96265123456"],
    ["JO", "027123456", "+96227123456"],
    ["JO", "032123456", "+96232123456"],
    ["JO", "053123456", "+96253123456"],
    ["JO", "+962 6 512 3456", "+96265123456"],
    ["JO", "00962 6 5123456", "+96265123456"],
    ["JO", "+962 065123456", "+96265123456"],
    // Kuwait: 8 digits, no trunk prefix
    ["KW", "51234567", "+96551234567"],
    ["KW", "5123 4567", "+96551234567"],
    ["KW", "+965 5123 4567", "+96551234567"],
    ["KW", "0096551234567", "+96551234567"],
    // Saudi Arabia: 05XXXXXXXX or 5XXXXXXXX
    ["SA", "0512345678", "+966512345678"],
    ["SA", "512345678", "+966512345678"],
    ["SA", "+966 51 234 5678", "+966512345678"],
    ["SA", "00966512345678", "+966512345678"],
    ["SA", "+9660512345678", "+966512345678"],
    // UAE: 05XXXXXXXX or 5XXXXXXXX
    ["AE", "0501234567", "+971501234567"],
    ["AE", "501234567", "+971501234567"],
    ["AE", "+971 50 123 4567", "+971501234567"],
    ["AE", "00971501234567", "+971501234567"],
    ["AE", "‎+971 50 123 4567‏", "+971501234567"],
    // Any other country: a valid mobile, typed locally for its phone country or internationally.
    ["GB", "07911 123456", "+447911123456"],
    ["GB", "+44 7911 123456", "+447911123456"],
    ["US", "(415) 555-2671", "+14155552671"],
    ["US", "+1 415-555-2671", "+14155552671"],
    ["QA", "3312 3456", "+97433123456"],
    ["EG", "0100 123 4567", "+201001234567"],
    ["jo", "0791234567", "+962791234567"], // the code is read case-insensitively
  ])("%s %j → %s", (country, input, expected) => {
    expect(normalizePhone(input, country)).toBe(expected);
  });

  it("accepts international numbers from another country as they are", () => {
    expect(normalizePhone("+966 51 234 5678", "JO")).toBe("+966512345678");
    expect(normalizePhone("00447911123456", "KW")).toBe("+447911123456");
    expect(normalizePhone("+1 415 555 2671", "JO")).toBe("+14155552671");
  });

  it("keeps Jordan's stricter rules whichever phone country was picked", () => {
    expect(() => normalizePhone("+962761234567", "GB")).toThrow("Invalid phone number");
    expect(normalizePhone("+962 6 512 3456", "US")).toBe("+96265123456"); // a Jordanian landline stays accepted
  });

  it.each([
    ["JO", "0761234567"], // 076 is not a Jordanian mobile range
    ["JO", "761234567"],
    ["JO", "+962761234567"], // same rule when typed internationally
    ["JO", "00962751234567"],
    ["JO", "65123456"], // landline without the leading 0
    ["JO", "0412345678"], // 04 is not an area code
    ["JO", "045123456"],
    ["JO", "07912345678"], // too long
    ["JO", "079123456"], // too short
    ["JO", "+9626512345"], // landline too short
    ["KW", "0512345678"],
    ["KW", "22001234"], // a Kuwaiti landline: outside Jordan only mobiles are accepted
    ["GB", "02079460000"], // a London landline
    ["GB", "07700 900123"], // not an allocated mobile range
    ["US", "415 555 CALL"], // letters are not digits
    ["US", "+1 415 555 2671 x12"], // no extensions
    ["KW", "5123456"],
    ["SA", "0412345678"],
    ["SA", "41234567"],
    ["AE", "0412345678"],
    ["JO", "+12"],
    ["JO", "+962abc"],
    ["JO", ""],
  ])("rejects %s %j", (country, input) => {
    expect(() => normalizePhone(input, country)).toThrow("Invalid phone number");
  });

  it("does not echo the input in errors", () => {
    expect(() => normalizePhone("0612345678", "JO")).toThrow(/^Invalid phone number$/);
  });

  it("rejects a country without phone rules", () => {
    expect(() => normalizePhone("0791234567", "XX")).toThrow("No phone rules");
  });
});

describe("phone countries", () => {
  it("covers every country, with the dialling codes of the markets", () => {
    expect(phoneCountries().length).toBeGreaterThan(200);
    expect(isPhoneCountry("GB")).toBe(true);
    expect(isPhoneCountry("XX")).toBe(false);
    expect([callingCode("JO"), callingCode("SA"), callingCode("KW"), callingCode("AE")]).toEqual(["+962", "+966", "+965", "+971"]);
  });
});

describe("maskPhone", () => {
  it("shows the dialling code and the last two digits only", () => {
    expect(maskPhone("+962791234567")).toBe("+962 •••••••67");
    expect(maskPhone("+96265000001")).toBe("+962 ••••••01");
    expect(maskPhone("+96550001234")).toBe("+965 ••••••34");
    expect(maskPhone("+447911123456")).toBe("+44 ••••••••56");
    expect(maskPhone("+14155552671")).toBe("+1 ••••••••71");
    expect(maskPhone("+962791234567")).not.toContain("79123");
  });
});
