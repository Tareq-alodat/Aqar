## Back office: System status card for the super_admin (2026-12-17)

- The back-office home shows the super_admin (only) a read-only **System status** card: the deployed commit and deploy time, the latest migration applied (from `knex_migrations`) and the last parity / contract check with its counts, so each deploy can be checked from the browser without SSH (SPEC §9).
- `deploy.sh` writes `.deploy-info.json` (commit, switch time) into each release and links `.status` to `/var/lib/aqar/status`; `parity.sh` writes `status/parity.json` (result, time, counts) after every run, with its log lines and exit codes unchanged; the runtime role gets SELECT on `knex_migrations` (nothing on the lock table).
- Missing data shows "unknown" / "not reported yet"; no paths, environment values or secrets reach the page. No migration, no feature flag.
