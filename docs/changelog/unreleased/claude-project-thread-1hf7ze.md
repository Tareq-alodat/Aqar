## Milestone 12a — reference deals from partner offices (2026-12-13)

Staff-only intake of completed deals reported by partner real-estate offices (SPEC §28.9). Nothing here is public; indicators come in 12b.

- **Tables** (intelligence module): `partner_offices` (linked to a 7c `companies` row by `company_id`; `organization_id` follows 7h), `market_transaction_batches`, `market_transactions` with the §28.9 columns, plus `parcel_hash` (keyed HMAC for duplicate checks; the parcel itself is encrypted), `scan_content_type`, `created_by`, `reminded_at`. No buyer or seller names, phones or IDs are stored; notes with contact details are refused. View `market_transactions_approved` (approved deals of approved / partially approved batches, not rolled back) is what 12b reads.
- **Printable Word form** (`docx`, MIT): office cover page with period, data-sharing terms, signature and stamp; one page per deal with every option as a checkbox; a printed form number `TX-FORM-000045` from a sequence used up at download (entry accepts only issued, unused numbers). Arabic, with an English version.
- **Entry** on `/:lang/backoffice/reference-deals`: pick or create the office, enter deals one by one, upload the signed scan (encrypted private file, audited views, PDFs as downloads), or import the office's Excel file (template download with drop-downs; the existing `official/xlsx.ts` reader, no new Excel library). Per-row errors and an unmatched-areas report; unmatched rows are not imported.
- **Area matching** moved to the geo module (`areaMatchService.ts`): Arabic/English names, governorate aliases, the seed's spelling aliases (the seed script now imports them).
- **Flags, never deletions:** possible duplicate (same parcel, or same area/type/size with price within 2 % and date within 30 days) and price-per-m² outliers outside 1.5×IQR per area and type.
- **Two-step approval:** the creator submits; the super_admin approves all, or approves some and rejects others with a reason each, or returns with a note. A batch entered by the super_admin is decided by a supervisor in scope. No self-approval (also a DB check). Whole-batch rollback by the super_admin with a reason. Status history, audit, notifications and a 48-hour reminder (own 15-minute job under an advisory lock).
- **Scope:** supervisors see only offices in their areas (out of scope = 404); every response `private, no-store`.
- **Flag:** env `REFERENCE_DEALS` (on in development when unset, off elsewhere); off, the API answers 404 and the back-office entry is hidden.

### Known gaps
- The data-sharing terms printed on the form are a draft for legal review.
- No link from a reference deal to a platform listing (needs OR-0a).
