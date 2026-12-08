## UI-1d-ii: the listing wizard and account pages on the primitives (2026-12-08)

- All five wizard steps (type, location, details, photos, review/submit), the draft list, the price-proposal page and the notifications pagination use `Button`, `IconButton`, `TextButton`, chip styles and the input classes. Same handlers, validation messages, error codes and draft saving; field ids and radio/checkbox names are unchanged.
- New: `optionCardClasses` (the type step's radio cards: selected = tint + check + border), a textarea input size, `TextButton` tone `danger`.
- Visible changes: selected type cards and amenity/language chips are a tint with a check instead of a solid fill; inputs/selects share the 46 px / 12 px radius look; the "Fix — step" and "Delete" actions are 44 px on mobile.
- Lint: `aqar/no-raw-button` (error) now covers the whole listings module, identity, the organizations components and account routes, the moderation account routes and the account notifications page; four documented exceptions.
- Tests: `wizardControls.test.ts`, extended `primitives.test.ts`, new e2e `08-wizard-draft` (type cards, field error, autosave and resume, Back/Next, delete). The submit journey with a photo (03) is unchanged and green.
