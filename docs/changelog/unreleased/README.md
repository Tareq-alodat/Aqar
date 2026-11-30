# Unreleased changelog entries

Each PR adds its changelog entry here as **one file named after its branch**,
`docs/changelog/unreleased/<branch-name>.md`, instead of editing `docs/CHANGELOG.md`.
Parallel PRs then never conflict on the changelog.

The file is a normal changelog entry and must start with a dated `##` heading:

```markdown
## Fix — map pins and list from the same search (2026-12-01)

- What changed, in short bullets.

### Known gaps
- …
```

When a release is cut, `npm run changelog:collect` appends every file here to
`docs/CHANGELOG.md` (oldest date first, then by file name) and deletes them;
`npm run changelog:collect -- --dry-run` only lists them. Commit the result.
This README is never collected.
