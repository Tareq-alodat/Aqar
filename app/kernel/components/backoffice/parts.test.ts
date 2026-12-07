import { describe, expect, it } from "vitest";
import { getT } from "~/kernel/i18n";
import { BACKOFFICE_ERROR_CODES } from "~/modules/moderation/schemas/backoffice";
import { backofficeErrorText } from "./parts";

/**
 * The kernel's back-office error text asks i18n which codes have a text instead of importing moderation's code
 * list (M-arch 0b-2). Same result as before for every code, in both languages; unknown codes → the generic text.
 */
describe("backofficeErrorText", () => {
  for (const locale of ["ar", "en"] as const) {
    const t = getT(locale);
    it(`gives each known code its own text and others the generic one (${locale})`, () => {
      for (const code of BACKOFFICE_ERROR_CODES) expect(backofficeErrorText(t, code)).toBe(t(`backoffice.errors.${code}`));
      expect(backofficeErrorText(t, "no_such_code")).toBe(t("backoffice.errors.invalid_input"));
      expect(backofficeErrorText(t, undefined)).toBeUndefined();
    });
  }
});
