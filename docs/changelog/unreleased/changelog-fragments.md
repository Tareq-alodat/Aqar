## Changelog fragments — no more CHANGELOG conflicts (2026-11-30)

- Each PR writes its entry in `docs/changelog/unreleased/<branch-name>.md` (a dated `##` heading, then the usual bullets) instead of editing `docs/CHANGELOG.md`, so parallel PRs no longer conflict there. The rule is in `CLAUDE.md` and in the folder's README.
- `npm run changelog:collect` (when a release is cut) appends the fragments to `docs/CHANGELOG.md` — oldest date first, then by file name — and deletes them; `-- --dry-run` only lists them. It refuses a fragment without a dated `##` heading or one already in the changelog.
- Tests: `scripts/changelog.test.ts` (ordering, CRLF, validation, duplicates).
