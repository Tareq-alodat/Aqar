import { COMMISSION_TERMS_BY_COUNTRY, isDraftTermsVersion } from "../../../../app/modules/deals/shared";
import type { ReadinessCheck } from "../../../kernel";

/**
 * The deals module's readiness checks for country activation (SPEC §2.1):
 * - item 3 (legal): the commission terms version that applies in the country exists and is not a draft;
 * - item 4 (commission rules): **unmet until milestone 10b** builds the commission rules (SPEC §18 "7g → 10b"), so
 *   no new country is activated before then. 10b replaces this check with a real one (an active rule for each deal
 *   nature).
 */
export const dealsReadinessChecks: ReadinessCheck[] = [
  {
    item: "legal",
    key: "deals.terms_version",
    async check(_db, code) {
      const version = COMMISSION_TERMS_BY_COUNTRY[code];
      if (!version) return { met: false, detail: "no_terms_version" };
      return isDraftTermsVersion(version) ? { met: false, detail: "terms_draft" } : { met: true };
    },
  },
  {
    item: "commission_rules",
    key: "deals.commission_rules",
    async check() {
      return { met: false, detail: "milestone_10b" };
    },
  },
];
