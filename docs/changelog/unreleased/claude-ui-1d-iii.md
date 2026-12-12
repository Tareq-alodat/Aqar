## UI-1d-iii: the back office on the primitives (2026-12-12)

- The back-office screens (queues, review, agent review, supervisors, availability, settings, staff edit) now use the UI primitives in the compact density: `Button` / `buttonClasses` (44 px on mobile, 36 px from md), `Chip` for the queue tabs and the decision tabs, `TextButton`, and the shared field classes. `PrimaryButton`, `SelectField` and `TextAreaField` in `app/kernel/components/backoffice/parts.tsx` wrap them.
- `TextField` has a `compact` option (full width, 44 px on mobile, 36 px from md).
- Lint: `aqar/no-raw-button` is an error in the back-office folders too; `aqar/spacing-scale` is an error (it had no violations).
- Queue prices are `text-foreground` (prices are never coloured).
