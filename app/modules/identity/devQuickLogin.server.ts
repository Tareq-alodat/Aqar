import type { AppLoadContext } from "react-router";
import type { QuickLoginUser } from "~/modules/identity/devQuickLogin";
import { listQuickLoginUsers, stagingCaller } from "../../../server/modules/identity/services/devQuickLoginService";

/**
 * The seeded accounts for the login page's quick-login panel, or null when it is off (always in production).
 * Development: every account (localhost only). Staging: only on the staging host for an Access-verified
 * tester, and the super_admin only for STAGING_ADMIN_EMAILS (with STAGING_REQUIRE_ACCESS=false: every account, for anyone on the host).
 */
export async function quickLoginUsers(context: AppLoadContext): Promise<QuickLoginUser[] | null> {
  const staging = context.services.quickLoginStaging;
  if (staging) {
    const caller = stagingCaller(staging, context.hostname, context.access);
    return caller ? listQuickLoginUsers(context.services.db, caller) : null;
  }
  if (!context.services.devQuickLogin) return null;
  return listQuickLoginUsers(context.services.db);
}
