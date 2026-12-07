## UI-1a: primitives, the UI kit page and the spacing lint (2026-12-07)

- **Primitives** (`app/kernel/components/ui/`, exported from `~/kernel`): `Button` (36 / 44 / 52, primary, secondary, ghost, danger and the amber `accent` for "Add listing" only, loading keeps the width), `Chip` and `Segmented` (selected = check + tint), `Badge` and `StatusDot` (icon + label, dot + text), `Skeleton` (1.4 s shimmer, reversed in RTL, off under reduced motion) and the restyled `TextField` (46 px, radius 12, 1.5 px `input-border`, `ring` border and a 3 px halo, error with icon and text). Theme tokens only, logical utilities only, nothing that can read as featured.
- New radius utilities `rounded-aq-xs/sm/md/lg/xl` (SPEC §14.2); existing `rounded-*` sizes are unchanged.
- **Login and register** use the shared `Button` (loading keeps its width) and the new radii. `TextField` is also used by the account password page, the agent forms, the wizard's details step and the back-office parts, so those inputs now have the new input look (46 px).
- **`/:lang/dev/ui`:** the UI kit in both themes and both directions, with the white-space rule notes (§14.11). Registered only outside production builds; `check:client` fails if it is in the production build.
- **Lint:** `aqar/spacing-scale` (warning) flags arbitrary pixel values in spacing classes; there are none today. It becomes an error after UI-1d.
- Tests: one unit test per primitive, the contrast test covers badge tints and status dots, a reduced-motion check on the skeleton, the spacing rule's own tests.
- SPEC §14.10 notes the UI-1a/b/c/d split.
