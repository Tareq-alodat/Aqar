import type { NotificationKindDef } from "~/kernel";

/**
 * The intelligence module's notification kinds (app/kernel/notifications/registry.ts): a failed official-statistics fetch,
 * sent to the super_admins, and the reference-deal batches' submissions, decisions, returns, reminders and rollbacks.
 * Text: `notifications.kinds.<kind>`.
 */
/** Reference-deal batches (SPEC §28.9): the batch page in the back office (staff only). */
const referenceBatch: NotificationKindDef["link"] = (_n, { locale, t, id }) => (id ? { to: `/${locale}/backoffice/reference-deals/${id}`, label: t("notifications.openReferenceBatch") } : null);

export const intelligenceNotificationKinds: Record<string, NotificationKindDef> = {
  reference_batch_submitted: { link: referenceBatch },
  reference_batch_decided: { link: referenceBatch },
  reference_batch_returned: { link: referenceBatch },
  reference_batch_overdue: { link: referenceBatch },
  reference_batch_rolled_back: { link: referenceBatch },
  official_stats_fetch_failed: {
    link: (_n, { locale, t }) => ({ to: `/${locale}/backoffice/official-stats`, label: t("notifications.openOfficialStats") }),
  },
};
