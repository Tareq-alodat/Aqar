import type { NotificationKindDef } from "~/kernel";

/**
 * The listings module's notification kinds (app/kernel/notifications/registry.ts). `listing_report`: a visitor or
 * user reported a problem with a listing assigned to the reader (SPEC §10); it leads to the report queue. Texts:
 * `notifications.kinds.<kind>` in app/kernel/i18n.
 */
export const listingsNotificationKinds: Record<string, NotificationKindDef> = {
  listing_report: {
    link: (_n, { locale, t }) => ({ to: `/${locale}/backoffice/reports`, label: t("notifications.openReports") }),
  },
};
