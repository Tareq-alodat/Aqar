import type { ListingType } from "~/kernel/shared";

/**
 * The commission sentence shown before submitting (SPEC §19): only the clause of the listing's own type — a sale
 * quotes the final price, a rental the annual rent, an exchange has no commission at this stage.
 */
export function commissionClauseKey(listingType: ListingType): "wizard.review.commissionRateSale" | "wizard.review.commissionRateRent" | "wizard.review.commissionRateExchange" {
  switch (listingType) {
    case "sale":
      return "wizard.review.commissionRateSale";
    case "rent":
      return "wizard.review.commissionRateRent";
    case "exchange":
      return "wizard.review.commissionRateExchange";
  }
}
