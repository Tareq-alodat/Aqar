## Phone numbers from every country (2026-12-06)

- Registration, the listing's contact number on submit, office contact mobiles (agent registration) and supervisors' work mobiles accept a valid mobile number from **any country**, validated with libphonenumber-js (MIT) and stored as E.164. Jordan keeps its stricter rules on top (077/078/079 mobiles and 02/03/05/06 landlines). Letters and extensions are refused.
- A searchable **"رمز دولة الهاتف" / "Phone country"** selector next to each phone field (every country, the markets first), defaulting to the active market; forms and the API send `phoneCountry`. Shared Zod helpers `phoneCountrySchema` / `withPhone`.
- The phone country is separate from the markets: a user with a Kuwaiti, British or American phone can register and list in Jordan. Drafts and submissions in an inactive market are refused (`409 country_inactive`). A new supervisor's default workload cap comes from the market, no longer from the work phone's country.
- Masking shows the number's own dialling code (`+44 ••••••••56`). Encryption and the keyed hash work for every country; staging still accepts only `079 000 XXXX`.
- Contact details in listing text: the detector also catches the Gulf's 8-digit local mobiles (`9876 5432`); new fixtures for Gulf, UK and US formats. Migration `20261208000100_contact_patterns_intl` updates `aqar_strip_contacts` and rebuilds the listings' search columns (updated_at untouched).

### Known gaps
- Enquiry callers come with milestone 9 (§22.1; corrected from "milestone 8" in the spec update), the profile phone with milestone 8; both use the same helpers.
- A dashed 8-digit local number (`9876-5432`) is not detected without its country code (it reads like a price range).
