import type { AppLoadContext } from "react-router";
import type { QuickLoginUser } from "~/shared/devQuickLogin";
import { listQuickLoginUsers } from "../../server/services/devQuickLoginService";

/** The seeded accounts for the login page's dev panel, or null when the dev quick login is off (always in production). */
export async function quickLoginUsers(context: AppLoadContext): Promise<QuickLoginUser[] | null> {
  if (!context.services.devQuickLogin) return null;
  return listQuickLoginUsers(context.services.db);
}
