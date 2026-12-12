## SPEC §40 Intelligence Engine (OR) and a tested reference implementation (2026-12-12)

- **SPEC:** new §40 (architecture and the AI boundary, general rules and provenance tiers, MatchScore and the best-fit default sort, behavioural learning, valuation and rent, opportunity and risk, financial engine, market index / demand / advertiser pricing / price–time curve, exchange engine, where to live, optimization, backtesting, data gates, public wording, official statistics). §5.4 names the best-fit default (from OR-1; "newest" stays until then). §18 has the new build order (OR-0a … OR-8, AI-1 … AI-3, data gates).
- **Formula sheet:** `docs/intelligence/formulas-v7.md`, with the change table (6 errors fixed, 16 improvements, 8 new sets) and a list of points to confirm.
- **Reference code:** `server/modules/intelligence/reference/` — pure TypeScript for every formula, with 110 tests that show their hand arithmetic. Nothing is exported from the module index and nothing imports it: no production behaviour, no migration, no flag.
- `check:architecture`: the ten test files are in the intelligence module's list; `violations.json` is untouched.

### Known gaps
- The v6.1 / v6.4 sheets are not in the repository, so the "why" column of the change table is a reading of the v7 rules, to be checked by the owner.

### Review fixes (Opus review, 2026-12-12)
- IRR: the bracket is searched outward from 0 (−0.5 … +1); a non-finite NPV is "no bracket" (a 20-year negative-carry deal used to come back at ~100 %/month).
- BPR learning: the raw weights are the stored state and the floor/normalisation is a projection applied at use that leaves a valid vector unchanged, so purpose priors survive repeated updates.
- ψ uses the 1-based position of p+.
- Asking prices are compared with `V·e^−ĝ` (public label, value score, pre-gate price ranges); T5 comparables get ĝ.
- OpportunityScore: a missing part scores 0.5, never renormalised.
- Promotion also needs 80 % coverage within ± 0.03; management can be a share of rent; inputs that gave NaN now refuse; competitiveness without competitors is NULL; §5.4 best-fit note is its own bullet; §18 no longer lists the merged UI-1d-iii; §40.5 says "high" reliability is unreachable before calibration by design.
