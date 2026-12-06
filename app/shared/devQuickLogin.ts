import { ROLES, type Role } from "../kernel/shared";
import type { LicenseStatus } from "../modules/organizations/license";

/**
 * Dev quick login (development only, SPEC §20): what the login page's "DEVELOPMENT ONLY"
 * panel shows. Types only: the panel and its endpoint path are stripped from production
 * client builds (checked by `npm run check:client`).
 */

/** Only seeded development accounts can be used. */
export const DEV_ACCOUNT_DOMAIN = "@aqar.test";

/** One line of facts about a seeded user, rendered with i18n on the page. */
export type QuickLoginFact =
  | { kind: "all_areas" }
  | { kind: "title"; ar: string | null; en: string | null }
  | { kind: "scope"; ar: string[]; en: string[] }
  | { kind: "on_leave"; until: string; backup: string | null }
  | { kind: "company"; ar: string; en: string | null }
  | { kind: "licence"; status: LicenseStatus }
  | { kind: "listings"; published: number; pending: number; returned: number; rejected: number }
  | { kind: "agent_application"; status: "submitted" | "under_review" | "info_requested" | "approved" | "rejected" }
  | { kind: "registered_as_agent" }
  | { kind: "must_change_password" };

export interface QuickLoginUser {
  id: number;
  name: string;
  email: string;
  role: Role;
  facts: QuickLoginFact[];
}

/** Display order of the roles in the panel: the order of ROLES, so a new role appears without changes here. */
export const roleRank = (role: Role): number => {
  const i = (ROLES as readonly string[]).indexOf(role);
  return i === -1 ? ROLES.length : i;
};

/** Path of the endpoint under /api/v1. The production client build must not contain it (check:client). */
export const DEV_QUICK_LOGIN_PATH = "/dev/quick-login";
