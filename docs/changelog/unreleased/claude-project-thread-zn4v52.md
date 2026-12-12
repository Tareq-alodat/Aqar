## Lint — hook rules, unused disables and raw buttons in all routes are errors (2026-12-12)

- `react-hooks/exhaustive-deps`, `react-hooks/incompatible-library` and `react-hooks/unsupported-syntax` (warnings in the preset) are errors in `app/`.
- An `eslint-disable` comment that suppresses nothing fails lint (`reportUnusedDisableDirectives: "error"`).
- `aqar/no-raw-button` covers every route module in `app/routes/` and `app/kernel/routes/` (before: the back-office routes and `account-*` only).
- No code changes were needed: main had no violations of any of them. The 160 `aqar/table-ownership` warnings stay warnings until the last M-arch move.
