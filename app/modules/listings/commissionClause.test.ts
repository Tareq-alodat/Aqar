import { describe, expect, it } from "vitest";
import { getT } from "~/kernel/i18n";
import { LISTING_TYPES } from "~/kernel/shared";
import { commissionClauseKey } from "./commissionClause";

describe("commission clause per listing type (ar and en)", () => {
  for (const lang of ["ar", "en"] as const) {
    const t = getT(lang);
    const text = (type: (typeof LISTING_TYPES)[number]) => t(commissionClauseKey(type), { rate: "1%" });
    it(`${lang}: a sale names only the sale price`, () => {
      const s = text("sale");
      expect(s).toContain("1%");
      expect(s).not.toMatch(lang === "ar" ? /الإيجار|التأجير/ : /rent/i);
    });
    it(`${lang}: a rental names only the annual rent`, () => {
      const s = text("rent");
      expect(s).toContain("1%");
      expect(s).not.toMatch(lang === "ar" ? /بيع العقار|سعر البيع/ : /sold|sale price/i);
    });
    it(`${lang}: an exchange carries no rate`, () => {
      expect(text("exchange")).not.toContain("1%");
    });
    it(`${lang}: every listing type has a clause`, () => {
      for (const type of LISTING_TYPES) expect(text(type)).not.toMatch(/^wizard\./);
    });
  }
});
