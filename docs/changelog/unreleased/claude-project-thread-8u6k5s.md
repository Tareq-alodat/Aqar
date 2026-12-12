## Official statistics: DoS and CBJ fetchers (2026-12-12)

- Four more scheduled fetchers (SPEC §40.15), all behind `OFFICIAL_STATS_INGEST` (off by default), each running only when its URL is set and its source is `active`. Every row they write is `pending` T3, each file is all-or-nothing with its own reconciliation checks, and every parser was built from real downloads (fixtures in `server/modules/intelligence/official/fixtures/`):
  - **DOS_CPI_RENT**: DoS PxWeb API table `15/CPI_T1`, rents item: index (2018=100) monthly from 2018 and the derived YoY change. Checks: 2018 averages 100, months consecutive, no jump over 25 %. February 2026 YoY comes out at 3.9 %, the figure the seed carried from a secondary source.
  - **DOS_PERMITS**: tables `19/BUILD_T1` and `19/BUILD_T3`, quarterly (the DoS publishes no monthly table): licences by kind, licensed area, new-building licences by governorate. Check: BUILD_T1's new licences equal BUILD_T3's governorate total in every quarter; unpublished quarters (all zeros) are dropped.
  - **CBJ_RATES**: the weighted average rate on **all loans and advances** from the monthly bulletin (the CBJ publishes no housing-loan rate; never labelled as one). Check: each year row equals its December.
  - **CBJ_RPI** (new source): the CBJ residential property price index (2023=100), apartments in Amman, Irbid, Zarqa and other governorates, houses in Amman and other governorates, with group and overall indices, monthly and yearly. Checks: base year 100, years are the mean of their months, weights add up, groups sit by their members' weighted mean.
- A dependency-free `.xlsx` reader (`official/xlsx.ts`) and a JSON-stat reader for the PxWeb API (its `json-stat2` output is broken on the DoS server, so JSON-stat 1.0 is used). The ingest HTTP client can POST (same timeout and size cap).
- Importer: an approved row whose figures are unchanged but whose provenance (file date, URL, note, publisher) differs is now left as it is, so a monthly workbook that repeats the whole history doesn't get refused after the first approval.
- New env: `OFFICIAL_DOS_PXWEB_URL`, `OFFICIAL_CBJ_BULLETIN_URL`, `OFFICIAL_CBJ_RPI_URL` (https, checked at startup). Registry: CBJ_RATES and the new CBJ_RPI are active, DOS_PERMITS is quarterly, DLS_REPI is `to_build`.

### Known gaps
- **DLS_REPI (opendata.gov.jo CKAN governorate index)** has no fetcher: the site timed out from every network tried on 2026-12-12. It needs a real `package_show` answer and its resource file to be built.
- A revised figure on an already approved row still skips its whole file until a super_admin retires that row (SPEC §40.15 behaviour). The CBJ index is marked preliminary, so this may come up.
