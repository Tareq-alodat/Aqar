## Docs — admin control over hard-coding (2026-12-15)

- New standing rule, SPEC §0.1 and a row in the §0 key decisions: features, settings, thresholds, limits, user-facing texts and commercial values are controlled by the super_admin in the back office (reason, audit, versions) rather than fixed in code, whenever practical.
- One home per kind of value: feature flags (§32), entitlements (§38), commission rules (§19.2), `countries` settings, `intelligence_params` (§40), DB copy over the i18n files (which stay the fallback), versioned legal documents.
- Security, privacy, neutrality and legal/data invariants stay in code and are never admin-switchable.
- CLAUDE.md conventions gain the same rule; §32.3 points to it.
- Docs only; no code change.
- Review fixes: §28.2 factors and indicator thresholds move to `intelligence_params` from OR-0e (code constant as fallback); §26 overdue thresholds become per-country settings with the 48 h / 24 h defaults; free periods and promotions have a home (zero-price or complimentary packages with dates, zero-commission rules with `valid_until`); privacy minimums are floors (raise only); admin-edited texts are validated; CLAUDE.md rule 6 points to the database overrides.
