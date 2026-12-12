import type { NotificationKindDef } from "~/kernel";

/**
 * The intelligence module's notification kinds (app/kernel/notifications/registry.ts): a failed official-statistics fetch,
 * sent to the super_admins. Text: `notifications.kinds.<kind>`.
 */
export const intelligenceNotificationKinds: Record<string, NotificationKindDef> = {
  official_stats_fetch_failed: {
    link: (_n, { locale, t }) => ({ to: `/${locale}/backoffice/official-stats`, label: t("notifications.openOfficialStats") }),
  },
};
