## Dev quick login — development only (2026-12-05)

SPEC §20.1, §20.2, §18 (milestones 15 and 16).

- **Panel** on `/:lang/login`, labelled "DEVELOPMENT ONLY" (Arabic and English):
  - it lists every active seeded `@aqar.test` account by role, with a one-line description built from its data (scope, leave and backup, company and licence, listing counts, agent registration);
  - accounts seeded later appear by themselves;
  - one click signs in with the normal session cookies and session policy.
- **Enabled only when** `NODE_ENV` is not production **and** `DEV_QUICK_LOGIN=true` (`.env.example`: `false`, with a warning). It is not a feature flag.
- **Safety:**
  - The production launch guard refuses `DEV_QUICK_LOGIN=true`, and `createServer` refuses it in production too.
  - `POST /api/v1/dev/quick-login` is not registered unless enabled (404). It accepts only active `@aqar.test` accounts, is rate limited (20/min per IP) and audited (`dev_quick_login`).
  - The auth service only starts a password-less session when it was created for it.
- **Client build:** the panel renders under `import.meta.env.DEV` only. `npm run check:client` now fails on the panel marker, the endpoint path, `DEV_QUICK_LOGIN` or `DevQuickLogin` in `build/client`.
- **Seed:** two new accounts.
  - `sup.leave@aqar.test`: a Zarqa city supervisor on leave today, with the regions supervisor as backup, so no listings are assigned to them.
  - `agent.grace@aqar.test`: an agent of a second office whose licence expired 5 days ago (grace period).
- **Tests:**
  - Unit: the launch guard and the enable rule.
  - DB: 404 when disabled; normal session and audit; only active seeded accounts; rate limit; the required accounts and descriptions; the page shows the panel only when enabled; production refuses it.

### Known gaps
- The panel's i18n strings ship in the client bundle with every other translation; only the panel code and the endpoint are left out.
