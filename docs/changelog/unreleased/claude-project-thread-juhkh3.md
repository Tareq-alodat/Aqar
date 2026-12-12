## Listing intake wizard, phase 1 — schema and manual entry (2026-12-12)

Approved by Tariq on 2026-12-12 ahead of the §18 order (OR-0a..OR-0e and milestone 8 not reached yet). Manual entry only; free-text / AI extraction is phase 2.

- **Schema** (migration `20261213000100_listing_intake`): on `properties` — `ownership_status` (full / shared) with `shared_fraction_numerator/denominator` and `shared_co_owners_count`; `area_basis` (for `area_sqm`) and `land_area_basis` (for `land_area_sqm`), each `registered_title` / `computed_estimate`, so the areas stay separate numbers; `construction_status` (ready / under_construction) with `expected_delivery_date`; `price_state` (fixed / negotiable / slightly_negotiable / reduced); `registration_fee_exempt` (default false); `lister_type` (developer / owner / broker, operational only). New 1:1 tables `listing_payment_plans` (down payment and monthly instalment `numeric(14,3)`, months, optional balance due at delivery %) and `listing_finishes` (fixtures brand, mixer origin, security door type, furniture brand and warranty, one 1–5 home-systems score, notes). DB checks on every value list and shape. Furnishing reuses the existing `properties.furnished` (it drives the short-term rent rule), not a second column.
- **`reduced`** is read against the listing's own `price_history` (SPEC §28.2): allowed only when the asking price is below an earlier one; no stored old price.
- **Wizard** (`LISTING_INTAKE`, on in development, off in staging/production until 7f-flags): eight steps — type → location & parcel (7d parcel key auto-fill unchanged) → details (+ area bases, construction) → ownership & price → payment plan (sale only) → finishes → photos → review. Each step runs its Zod check (`app/modules/listings/schemas/intake.ts`) before Next; going back is always allowed. The same checks run at submit. The review summary and the supervisor's review page show the stated facts. With the flag off, the wizard is the earlier five steps and the `intake` save step answers 400 as if absent.
- Submit stores `lister_type` (the lister's choice, else broker for agents, owner for owners) and checks the fit-out text for contact details (audited like the title and description).
- `lister_type` is guarded out of search, the public listing service and the intelligence module (`neutrality.test.ts`).
- SPEC: §7 "Intake facts" and the new appendix §37.3a (fields exist with no price weight; each to be classified as a §40.5 hedonic regressor, an `intelligence_params` adjustment, or no weight once OR-0a onward ship; forward documentation only).
- i18n: every label and enum in `ar.json` and `en.json`.
- Tests: `intake.test.ts` (schema, step checks, submit rules, steps with the flag on/off), `intakeFlag.test.ts`, `intake.db.test.ts` (save, type rules, DB checks, price history, submit, flag off), e2e 03 and 08 walk the new steps (including the blocked Next).

### Known gaps
- Not on public pages or in public APIs yet; staff edits (back office) don't edit the intake facts yet (they see them on the review page).
- The step checks validate what is stated; none of the new facts is required to submit.
