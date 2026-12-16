## Feature flags, milestone 7f-flags (2026-12-16)

SPEC §32. On/off switches for features, set by the super_admin, read from memory, no external service.

- **Table:** `feature_flags` (migration `20261220000100_feature_flags`, up and down): one row per key, level and value
  (global / environment / country / user group `role:<role>` / user id), `enabled`, `kill_switch` (global row only),
  reason, who and when. The database refuses malformed rows (level and value mismatch, a kill switch below global, a
  row that says nothing).
- **Registry:** `app/kernel/shared/featureFlags.ts` (the app kernel's isomorphic part; the spec's `app/shared/` does not
  exist in the module layout). 46 flags: the 26 of §32.4; `ai.master_kill_switch`; the three env switches built
  ahead of the order, now flags: `listing_intake` (was `LISTING_INTAKE`), `listing_assistant` (was
  `LISTING_ASSISTANT`, an AI flag) and `reference_deals` (was `REFERENCE_DEALS`); `price_indicator` and
  `visited_badge` (UI-3 parts); `nl_search` (4c) and `heat_maps` (12d); the OR engine features (`best_fit_sort`,
  `for_you`, `where_to_live`, `investment_analysis`, `advertiser_insights`, `or_reports`, `data_coverage`,
  `exchange_matching`, `viewing_tours`); the after-launch AI features (`nl_search_ai`, `listing_translation`,
  `ai_explanations`). All have rows in SPEC §32.4. Every flag is off in production and staging except `bulk_approve`
  (built in 7d, on). `payments_live` and the master switch are off in development too.
- **Not built = off:** a flag whose milestone is not built (`built: false`) resolves to off everywhere. The `NOT_YET`
  parts (save search, the closed-prices tab, Watch listing, the price indicator, the visited badge) now read their
  flags (`alerts`, `closed_prices`, `price_indicator`, `visited_badge`) through the root loader, so the two gates
  cannot drift.
- **Resolution:** kill switch → user → user group → country → environment → global → code default; an AI flag is
  also off while `ai.master_kill_switch` is on. An unknown key throws, is a type error, and a test checks every key
  named in the code is registered.
- **Reading:** `isFeatureEnabled(key, { user, country })` from memory; loaded before the server listens, refreshed
  every minute, and at once in the process that made a change. Routers check per request, so no restart is needed.
  The root loader sends only the flags marked `client` (`alerts`, `closed_prices`, `price_indicator`,
  `visited_badge`) and `useFeatureFlag` / `useRootData().flags` read them.
- **Screen:** `/:lang/backoffice/flags` (super_admin; API `/api/v1/backoffice/flags` and `/flags/kill-switch`): each
  flag with its defaults, the values set (who, when, why), what it resolves to per environment, set or remove a value
  at any level, and the kill switch. Every change needs a reason and is audited (`feature_flag_changed`, entity
  `feature_flag`, before/after).
- **Wired:** `bulk_approve` (queue checkboxes, page action and API; off answers 404), `listing_reports`,
  `listing_intake`, `listing_assistant`, `reference_deals` (the reminder job now runs and skips while off).
  Flags for features not built yet are registered and marked "not built yet": setting them changes nothing until their
  milestone.
- **Removed env variables:** `LISTING_INTAKE`, `LISTING_REPORTS`, `REFERENCE_DEALS`, `LISTING_ASSISTANT` (their
  defaults are unchanged: on in development, off elsewhere). `OFFICIAL_STATS_INGEST` stays env-only (startup checks).
- **Tests:** the resolution order, not built = off, the kill switch and the AI master switch, unknown keys, the
  registry's defaults and texts, the change form, no flag touching security code; the service (super_admin only,
  reason, audit, refresh); and the platform through the dev server with every flag off and with **each flag off on its
  own** (one test per flag).
- **Docs:** stale `app/shared/schemas` paths in CLAUDE.md rule 8 and SPEC §0 corrected too.
