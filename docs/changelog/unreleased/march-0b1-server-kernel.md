## M-arch 0b-1 — server kernel and composition root (2026-12-05)

`docs/architecture/modules.md` §1.1, §3.3, §7. No behaviour change: the before/after snapshot is identical (18/18).

- **Moved (git mv + the new codemod `scripts/architecture/move.ts`), 79 files:**
  - the server kernel → `server/kernel/`: services (auth/sessions, audit, scope, settings, countries, notifications, files and crypto, rate limits, Access, upload quota, health, and `imageService` from listings), middleware, `env`, `appEnv`, launch checks, `db/knex`, `devTruncate` and **all migrations** (`server/kernel/db/migrations`, same file names, so `knex_migrations` is unaffected);
  - the composition root → `server/app/` (`createServer.ts`, `loadContext.ts`, `api.ts`);
  - `server/index.ts` stays the process entry (the deploy units, npm scripts and dev tools start it).
  - 265 import specifiers were rewritten, and the paths in comments and docs updated.
- **Kernel entry** `server/kernel/index.ts`: other modules, the composition root and tooling import the kernel only from it (129 imports pointed at it).
- **The server kernel imports no module** (separate commit, code changes):
  - the launch checks take `termsIsDraft` from the composition root;
  - `authService`, `countryService` and `settingsService` have their own types. TypeScript checks them against the modules' schemas where those call the kernel; the settings form's keys are checked to match exactly.
- **Architecture counts:** deep-import 471 → 360, kernel-imports-module 18 → 14 (the rest are app-side, 0b-2), server-imports-app 89 → 85; table ownership unchanged (178).
