## M-arch 7: identity module (2026-12-07)

Internal; files move only, no behaviour change.

- **Moved** the account code into `server/modules/identity/` (`api/auth.ts`, `api/devQuickLogin.ts`, `services/devQuickLoginService.ts`, their DB tests) and `app/modules/identity/` (the login, register, logout and account-password routes, `AuthCard`, `DevQuickLoginPanel`, `schemas/auth.ts` and its test, `devQuickLogin.ts`, `devQuickLogin.server.ts`). Sessions, tokens, cookies, `authenticate` and `authService` stay in the kernel.
- **Entries:** `server/modules/identity/index.ts` (`authRouter`, `devQuickLoginRouter`, `stagingCaller`) and `app/modules/identity/shared.ts` (the auth schemas and the quick-login types). `app/routes.ts` points the four routes at `modules/identity/routes/…`.
- **Cycle:** `changePasswordSchema` moved from moderation's `schemas/backoffice.ts` into identity's `schemas/auth.ts` (with its test), so identity no longer imports moderation and leaves the module cycle; `listings ↔ moderation ↔ search` remains (documented in `modules.md`).
- `check:architecture`: deep-import 6 → 2, server-imports-app 3 → 0; table-ownership (160), module-cycle (1, now three modules) and kernel-imports-module (0) unchanged. `violations.json` lowered.
