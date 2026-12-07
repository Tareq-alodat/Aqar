## M-arch 8: public content module (2026-12-07)

Internal; files move only, no behaviour change.

- **Moved** the public pages into `app/modules/content/`: `routes/home.tsx`, `lang-home.tsx`, `terms-commission.tsx`, `components/LegalDocument.tsx`, `legal/commissionTerms.ts`, `legal/markdown.ts` and its test. There is no server side and no entry: nothing outside the module imports it. `CompanyLegalDetails` stays in the kernel.
- `app/routes.ts` points the home, language-home and `terms/commission` routes at `modules/content/routes/…`; the module map, `docs/architecture/modules.md` and `CLAUDE.md` are updated.
- `check:architecture`: no count changed (nothing in this module was a violation).
