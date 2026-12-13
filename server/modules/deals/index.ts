/**
 * Deals & commission module — server entry (SPEC §19, §23; docs/architecture/modules.md §1.11). A skeleton for now:
 * the commission calculation used when a listing is submitted. Offers, deals and the commission rules designer come
 * with milestones 10, 10b and 11. Other modules import this module only from here.
 */
export * from "./services/commissionService";
export { dealsReadinessChecks } from "./services/readiness";
