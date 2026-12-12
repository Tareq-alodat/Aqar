## SPEC §40 Intelligence Engine (OR) and a tested reference implementation (2026-12-12)

- **SPEC:** new §40 (architecture and the AI boundary, general rules and provenance tiers, MatchScore and the best-fit default sort, behavioural learning, valuation and rent, opportunity and risk, financial engine, market index / demand / advertiser pricing / price–time curve, exchange engine, where to live, optimization, backtesting, data gates, public wording, official statistics). §5.4 names the best-fit default (from OR-1; "newest" stays until then). §18 has the new build order (OR-0a … OR-8, AI-1 … AI-3, data gates).
- **Formula sheet:** `docs/intelligence/formulas-v7.md`, with the change table (6 errors fixed, 16 improvements, 8 new sets) and a list of points to confirm.
- **Reference code:** `server/modules/intelligence/reference/` — pure TypeScript for every formula, with 103 tests that show their hand arithmetic. Nothing is exported from the module index and nothing imports it: no production behaviour, no migration, no flag.
- `check:architecture`: the ten test files are in the intelligence module's list; `violations.json` is untouched.

### Known gaps
- The v6.1 / v6.4 sheets are not in the repository, so the "why" column of the change table is a reading of the v7 rules, to be checked by the owner.
- BPR normalisation contracts weights toward uniform (formulas-v7.md §11.1); implemented as specified.
