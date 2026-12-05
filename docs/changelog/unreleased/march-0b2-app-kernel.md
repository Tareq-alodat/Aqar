## M-arch 0b-2 — app kernel (2026-12-05)

`docs/architecture/modules.md` §1.1, §3.3. No behaviour change: the before/after snapshot is identical (18/18), and all existing notifications render exactly as before (114 snapshot renderings, ar/en).

- **Moved (git mv + codemod), 51 files** → `app/kernel/`:
  - i18n (`app/kernel/i18n/ar.json`, `en.json`);
  - the UI kit (inputs, layout, back-office parts, company legal details, the map kit);
  - hooks; isomorphic helpers (`app/kernel/shared/`);
  - loader helpers (auth, back office, notifications, theme, company legal details);
  - the kernel's routes (theme, notifications, not found).
  - 371 import specifiers were rewritten.
- **Entries:**
  - `~/kernel` (UI);
  - `~/kernel/shared` (isomorphic; the server may import the app only from here and modules' `shared.ts`);
  - `~/kernel/index.server` (loaders);
  - `~/kernel/map` (MapLibre, still in the lazy map chunk).

  280 imports were pointed at them. Client JS total 2.069 MB (was 2.078 MB).
- **The app kernel imports no module** (code changes):
  - `RootData` / `useRootData()` replace `typeof rootLoader` in the kernel's hooks and layout; `ClientUser` is the kernel's.
  - `LISTING_TYPES` / `RENT_PERIODS` are kernel enums (the taxonomy re-exports them), and the kernel no longer re-exports the taxonomy.
  - `backofficeErrorText` asks i18n instead of moderation's code list (same output for every code: test); `PHONE_COUNTRIES` is the kernel's.
  - Supervisor leave (`leaveAction`) moves to moderation's `app/utils/availability.server.ts`; `joinList` to the kernel's format helpers.
- **Notification-kind registry:**
  - Moderation and agents & licences register their own kinds (links, field labels) through `app/notificationKinds.ts`; the kernel keeps the generic rendering.
  - The server kernel's kind is an open string, so a new module never edits the kernel.
  - A snapshot of all 19 kinds × 3 variants × ar/en, recorded from the old logic first, is unchanged.
- **Architecture counts (main → this PR):** kernel-imports-module 14 → **0**; deep-import 360 → 93; server-imports-app 85 → 42.
