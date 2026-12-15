## Docs — design proposals merged into the spec (2026-12-15)

- **Free periods and promotions** (SPEC §38.7, §0): an admin option with required dates for packages, paid features and service fees; snapshotted on the invoice; commission stays per listing (a commission-free period is a zero rule with dates, §19.2). The 6-month launch plan with only the conversational AI.
- **AI packages** (§38.1–38.2): new keys `ai_decision`, `ai_investor`, `ai_pro`, `report_credits`, `monitored_properties`; tiers and add-ons seeded as draft packages; the **AI usage ledger** (§38.8).
- **Conversational AI before launch** (§37.0): AI-1 and AI-2 (the agent chat, §41.14) move before launch; the other LLM features stay after it.
- **Commission rules per organization** (§19.2): negotiated agreements as the most specific match.
- **Ranking** (§40.3, §40.11): the default order uses the stated search only; learned weights only in labelled surfaces; adaptive, pagination-stable MMR inside the opt-in. Confirmed by the owner on 2026-12-15.
- **New OR parts:** listing quality score for listers (§40.16, never in ranking), decision workspace and shareable reports (§40.17), data coverage dashboard (§40.18).
- **OR v7.1** (`formulas-v7.md` §13, §40): missing = min(0.5, candidate median); conformal calibration on scaled residuals; first asking price, deduplication and a gap per days-on-market bucket; consented demand; swap match; HiGHS WASM and exact DP instead of a Python service; a worker process for batch work. The reference code still implements v7 on these points until OR-1 / 12b.
- **§41 Visitor behaviour signals and next-best-action**, merged into OR-0d, OR-0e, OR-3, OR-6 and AI-2 inside the intelligence module: event catalog, consent per purpose with separate switches, 60-day retention, rule-based actions, message templates per country and dialect, staff signals, investor interest by residence country, the agent chat contract.
- **Other fixes:** saved "where to live" places amend §35.1; matching uses `display_point` and public distance bands; `residence_country` replaces `residence ENUM` and nationality is never collected (§22.1); listing attributes v2, rent terms and photo room tags with finishing and condition required for residential (§4.1, §4.4, §28.2); `intelligence_params` gains namespaces; new flags (§32.4); lawyer items 26–33 (§29.6); §39 adopted and rejected items.
- CLAUDE.md: rules 2 and 6 and three conventions updated to match.
- Docs only; no code change.
