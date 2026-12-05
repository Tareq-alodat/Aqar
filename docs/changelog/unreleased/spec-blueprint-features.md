## Spec — approved blueprint features (2026-12-05)

Spec and docs only; no code. `docs/SPEC.md` and `CLAUDE.md`.

- **New sections:**
  - §31 listing risk flags (7e-risk);
  - §32 feature flags (7f-flags);
  - §33 saved searches, alerts and the notification channels, with WhatsApp prepared and off (8);
  - §34 payments through eFAWATEERcom (9b);
  - §35 nearby places (12c);
  - §36 natural-language search (4c);
  - §37 LLM features after launch (search layer 2, AI advisor, listing assistant).
- **New subsections:**
  - §6.1 market hub (area pages, calculators, guides);
  - §19.8 the remote-viewing service fee;
  - §20.1 pre-launch checklist;
  - §22.1–22.4 enquiries with buyer readiness and quality band, viewings with remote viewings and feedback, the introduction record, the visited badge;
  - §23.1–23.2 deal stages with checklists, lost reasons;
  - §28.7 indicator history, §28.8 published methodology, §28.9 reference deals from offices (12a), §28.10 heat maps (12d).
- **Merged into existing text:**
  - §28.2: confidence levels, the asking-price index and honest labels; the neutral classification replaces "in market ±10 %".
  - §19.6: the protection now starts at the introduction record; an enquiry is evidence only.
  - §0 / §19.2: "the client never pays a commission"; online payment in 9b instead of [P2]; three approved paid exceptions.
  - §8 and CLAUDE.md rule 1: the introduction-notice exception.
  - §4.1: the fixed finishing values, the primary language and the machine-translated flags.
  - `brokers` is now a country feature flag (the planned `countries.brokers_enabled` was never built).
  - §9: the 7d leftovers (users, audit-log browser, contact numbers, address fields, boundaries viewer, counts) moved to 7g.
  - §1 / §18: the Playwright core journeys moved to M-arch.
- **§18:** the new build order (M-arch → 7f-flags → 7e-risk → 12a → 7g → 8 → 9 → 9b → 10b → 10 → 11 → 11b → 12 → 12b → 12c → 4c → 12d → 13 → 13b → 14 → 15 → 16), the Done line (7d included), the asking-price snapshots as the next small step, and the milestone-end rule now points to changelog fragments.
- **§29.6:** nine lawyer items (13–21): ODbL, methodology wording, visited badge, remote-viewing fee and the terms wording, the introduction definition in the v2 terms, buyer scoring, office data-sharing terms, WhatsApp consent, buying guides.
- **CLAUDE.md:** the paid exceptions, the build order, rule 1 exception, rule 2 (derived location data), append-only tables, rule 10 (online payments), conventions for feature flags, intelligence wording and staff-only signals.

### Decisions after review
- **Terms v3** replaces `2026-12-v2` before 10b: in 5(5) the client never pays a commission, and optional services such as the remote-viewing fee are allowed; in 5(6) the protection starts at the first introduction. `COMMISSION_TERMS_VERSION` goes live with v3, never with v2 (§0, §4.1, §7, §18, §19, §19.4, §19.6, §29.6 item 17). The terms files are unchanged.
- **Paid exceptions** (WhatsApp, eFAWATEERcom fees, LLM), the **layered public minimums** (3 / 5 / 5 from 2 offices) and **provider-confirmed online payments** without the super_admin's confirmation are approved as written.
- **Remote-viewing fee refunds** are automatic only when AQAR cancelled or the call failed on AQAR's side. Each is audited and listed daily for the super_admin; every other refund needs approval (§0, §19.7, §19.8, CLAUDE.md rule 10).
- **Favorites stay unlimited:** the cap of 50 applies only to saved listings with price alerts on (§11, §33.1).
