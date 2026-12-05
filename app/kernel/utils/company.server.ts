import type { PartialCompanyLegal } from "~/kernel/shared";
import { companyLegalFromEnv } from "../../../server/kernel";

/** The company's legal details for pages (root loader): footer, terms and invoices. */
export function loadCompanyLegal(): PartialCompanyLegal {
  return companyLegalFromEnv();
}
