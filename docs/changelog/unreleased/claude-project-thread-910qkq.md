## Feature flags, milestone 7f-flags (2026-12-16)

SPEC §32. On/off switches for features, set by the super_admin, read from memory, no external service.

- **Table:** `feature_flags` (migration `20261220000100_feature_flags`, up and down): one row per key, level and value
  (global / environment / country / user group `role:<role>` / user id), `enabled`, `kill_switch` (global row only),
  reason, who and when. The database refuses malformed rows (level and value mismatch, a kill switch below global, a
  row that says nothing).
- **Registry:** `app/kernel/shared/featureFlags.ts` (the app kernel's isomorphic part; the spec's `app/shared/` does not
  exist in the module layout). 30 flags: the 26 of §32.4, `ai.master_kill_switch`, and the three env switches built
  ahead of the order, now flags: `listing_intake` (was `LISTING_INTAKE`), `listing_assistant` (was
  `LISTING_ASSISTANT`, an AI flag) and `reference_deals` (was `REFERENCE_DEALS`). Every flag is off in production and
  staging except `bulk_approve` (built in 7d, on). `payments_live` and the master switch are off in development too.
- **Resolution:** kill switch → user → user group → country → environment → global → code default; an AI flag is
  also off while `ai.master_kill_switch` is on. An unknown key throws, is a type error, and a test checks every key
  named in the code is registered.
- **Reading:** `isFeatureEnabled(key, { user, country })` from memory; loaded before the server listens, refreshed
  every minute, and at once in the process that made a change. Routers check per request, so no restart is needed.
  The root loader sends only the flags marked `client` (none yet) and `useFeatureFlag` reads them.
- **Screen:** `/:lang/backoffice/flags` (super_admin; API `/api/v1/backoffice/flags` and `/flags/kill-switch`): each
  flag with its defaults, the values set (who, when, why), what it resolves to per environment, set or remove a value
  at any level, and the kill switch. Every change needs a reason and is audited (`feature_flag_changed`, entity
  `feature_flag`, before/after).
- **Wired:** `bulk_approve` (queue checkboxes, page action and API; off answers 404), `listing_reports`,
  `listing_intake`, `listing_assistant`, `reference_deals` (the reminder job now runs and skips while off).
  Flags for features not built yet are registered and marked "not built yet": setting them changes nothing until their
  milestone. The `NOT_YET` constants stay until those milestones.
- **Removed env variables:** `LISTING_INTAKE`, `LISTING_REPORTS`, `REFERENCE_DEALS`, `LISTING_ASSISTANT` (their
  defaults are unchanged: on in development, off elsewhere). `OFFICIAL_STATS_INGEST` stays env-only (startup checks).
- **Tests:** the resolution order, the kill switch and the AI master switch, unknown keys, the registry's defaults and
  texts, the change form; the service (super_admin only, reason, audit, refresh); and the platform through the dev
  server with every flag off.
