import { getCountries, getCountryCallingCode, isSupportedCountry, parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/mobile";
import { toWesternDigits } from "./digits";
import { demoPhonesOnlyActive, isDemoPhone } from "./phoneDemo";

/**
 * Phone numbers (SPEC §8, §13). A phone can be from any country: its "phone country" (the dialling code the
 * user picks, defaulting to the market) is separate from the markets (`countries.is_active`), so a buyer or
 * lister with a Kuwaiti, British or American mobile can register, enquire and list in Jordan.
 *
 * Validation: libphonenumber-js with its mobile metadata — a number is accepted when it is a valid mobile for
 * its country. Jordan keeps its stricter rules on top: mobiles 077/078/079 and landlines 02/03/05/06 only
 * (landlines are accepted for Jordan, as before). Everything is stored, hashed and compared as E.164.
 */

export type PhoneCountry = CountryCode;
/** ISO 3166 codes of every phone country (the "Phone country" selector). */
export const phoneCountries = (): readonly PhoneCountry[] => getCountries();

export const isPhoneCountry = (code: unknown): code is PhoneCountry => typeof code === "string" && isSupportedCountry(code);

/** The international dialling code of a phone country, e.g. `+962` (must equal `countries.phone_prefix` for the markets). */
export const callingCode = (country: PhoneCountry): `+${string}` => `+${getCountryCallingCode(country)}`;

const JO_PREFIX = "+962";
// Mobiles 077 / 078 / 079 (7[789] + 7 digits); landlines 02 / 03 / 05 / 06 ([2356] + 7 digits).
/** Jordan's local formats: 07[789]XXXXXXX, the same without the leading 0, or a landline 0[2356]XXXXXXX (leading 0 required). */
const JO_LOCAL = [/^0?(7[789]\d{7})$/, /^0([2356]\d{7})$/];
/** Every +962 number, however it was typed, must be one of these. */
const JO_NATIONAL = [/^7[789]\d{7}$/, /^[2356]\d{7}$/];

/** Canonical stored/hashed form: `+` and 8–15 digits, no leading zero. */
export const E164 = /^\+[1-9]\d{7,14}$/;

/** Spaces, dashes, brackets, dots and the bidi marks that come with pasted Arabic text. */
const SEPARATORS = /[\s\-().‎‏‪-‮⁦-⁩]/g;

const invalid = () => new Error("Invalid phone number");

/**
 * Normalizes a phone number typed with the phone country `phoneCountry` to E.164. A number typed with `+` or
 * `00` is international and may be from any country, whatever was picked. Local formats follow the phone
 * country (a trunk `0` typed after a country code, `+962 0791234567`, is dropped). Arabic-Indic and Persian
 * digits are converted; letters and extensions are refused. Throws without echoing the input, so the number
 * never ends up in logs.
 */
export function normalizePhone(input: string, phoneCountry: string): string {
  const country = phoneCountry.toUpperCase();
  if (!isPhoneCountry(country)) throw new Error(`No phone rules for country "${phoneCountry}"`);

  let phone = toWesternDigits(input).replace(SEPARATORS, "");
  if (phone.startsWith("00")) phone = `+${phone.slice(2)}`;
  if (!/^\+?\d+$/.test(phone)) throw invalid();

  if (!phone.startsWith("+") && country === "JO") {
    const national = JO_LOCAL.map((p) => p.exec(phone)?.[1]).find(Boolean);
    if (!national) throw invalid();
    phone = JO_PREFIX + national;
  }

  const parsed = parsePhoneNumberFromString(phone, country);
  if (!parsed) throw invalid();
  const e164 = parsed.number;
  if (!E164.test(e164)) throw invalid();
  if (e164.startsWith(JO_PREFIX)) {
    // Jordan: our own rules (mobiles 077/078/079 and landlines), stricter than a plain "valid mobile".
    if (!JO_NATIONAL.some((p) => p.test(e164.slice(JO_PREFIX.length)))) throw invalid();
  } else if (!parsed.isValid()) {
    throw invalid();
  }
  // Staging: no real number is ever stored or shown (docs/deploy/staging.md).
  if (demoPhonesOnlyActive() && !isDemoPhone(e164)) throw invalid();
  return e164;
}

/** `normalizePhone` as a check (forms and schemas): true when the number is accepted. */
export function isValidPhone(input: string, phoneCountry: string): boolean {
  try {
    normalizePhone(input, phoneCountry);
    return true;
  } catch {
    return false;
  }
}

/** The phone country of a stored E.164 number (to preselect it when editing), or undefined. */
export const phoneCountryOf = (e164: string): PhoneCountry | undefined => parsePhoneNumberFromString(e164)?.country;

/**
 * Masked form of an E.164 number for showing a lister their own phone without sending it to the page
 * (CLAUDE.md rule 1; milestone 6 decision): the dialling code and the last two digits, e.g. "+962 •••••••67"
 * or "+44 ••••••••23".
 */
export function maskPhone(e164: string): string {
  const code = parsePhoneNumberFromString(e164)?.countryCallingCode;
  const prefix = code ? `+${code}` : "+";
  const national = e164.slice(code ? prefix.length : 1);
  return `${prefix} ${"•".repeat(Math.max(0, national.length - 2))}${national.slice(-2)}`;
}
