## UI-1d-i: public screens on the primitives (2026-12-08)

- The filter panel, search bar, "Near me", map controls (area path, tools menu, jump-to, area chip, draw/search-as-I-move buttons), results list (retry, remove-filter, paging), building card and the listing page (save, share, call, WhatsApp, gallery arrows and close) use `Button`, `Chip`, `IconButton`, `TextButton` and the compact field classes. Same handlers, same URL state, same filter results.
- New primitives: `IconButton`, `TextButton`, `Button` `pill` and `success` (WhatsApp) variants, `selectClasses`, compact `inputClasses` sizes.
- Lint: new `aqar/no-raw-button` rule, an error in the public-screen folders only.
- Visible changes: selected filter chips show a check (also in the mobile type row); controls are 44 px on mobile and 36 px from md.
