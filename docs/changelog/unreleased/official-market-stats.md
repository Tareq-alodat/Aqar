## Official market statistics: tables, importer, approval screen, scheduled ingestion (2026-12-12)

- **Tables** (intelligence module, migration `…_official_market_stats`): `official_market_stats` (one row per number with its full origin, `pending → active | superseded | rejected`, unique key as specified), `official_sources` (the registry plus `last_checked_at`, `last_success_at`, `last_error`) and `official_source_files` (hash and private key of each downloaded original). Staff only; nothing public reads them and no engine uses them yet.
- **Precedence:** `official_pdf` = `official_api` > `official_site` > `secondary_press` > `aggregator` > `manual`. Approving a row supersedes lower-precedence active rows of the same metric and period; a lower row arriving or approved while a higher one is active is stored `superseded`.
- **Importer:** `npm run intelligence:import-official -- <csv>` (`--registry`, `--dry-run`): per-row validation with a report (inserted, updated, unchanged, superseded, invalid + reason), UTF-8 with or without a BOM, idempotent. Derived rows need a derivation note. `assertValuationInputTier` refuses T3 as a valuation observation.
- **Back office:** `/:lang/backoffice/official-stats` (super_admin): CSV upload (check only or import), pending rows with approve / reject (reason), audited, and the sources' health with a staleness warning. API `/api/v1/backoffice/official-stats`.
- **Scheduled ingestion** (`OFFICIAL_STATS_INGEST`, default `false`): a daily claim per active source, retries with backoff, every row validated before anything is written, original file kept encrypted with its hash. A failed fetch, an unparsable table or any invalid row records `last_error`, notifies the super_admins once per distinct error and writes nothing.
- Seed: the registry loads as is; of the 85 seed rows, 84 import as pending and the empty housing-loan placeholder is reported invalid.

### Known gaps
- **Only the DLS monthly fetcher exists, and its table layout is an assumption**: the report host could not be reached from the build environment, so it is tested on a synthetic text fixture. `dlsMonthly.real.test.ts` runs on `fixtures/6920.pdf` when that file is added. Keep `OFFICIAL_STATS_INGEST` off until it passes.
- The CKAN price-index, DoS (permits, CPI rent) and CBJ fetchers are not built: their formats are not available here. Those sources stay manual uploads until then.
- The production server needs `pdftotext` (poppler-utils) for the DLS fetcher.
