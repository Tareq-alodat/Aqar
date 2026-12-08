## UI-1b: the shell (2026-12-08)

- Header, user menu, theme toggle, bottom nav, footer and staging banner restyled on the UI-1a primitives and tokens (restyle only; contents and links unchanged). Touch targets 44 px on mobile / 36 px from `md`; header 56/64 px; page gutters 16/24 px; lucide icons in the bottom nav and theme toggle.
- Fixed: the "on the map" check used a route id that never matched (`routes/map`), so the footer showed on the map page and the phone header kept Add/login there. New `useOnMap()` uses the real id; a test ties it to `app/routes.ts`.
- Tests: `layout.test.ts` (27) and `e2e/07-shell.spec.ts` (header/nav in /ar and /en, dir, phone no-overflow, map full height).
