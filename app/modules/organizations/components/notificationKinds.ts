import type { NotificationKindDef } from "~/kernel";

/**
 * The agents & licences module's notification kinds (app/kernel/notifications/registry.ts): registrations,
 * licence renewals and licence reminders. Texts: `notifications.kinds.<kind>`; field labels `agents.fields.*`.
 */
const fieldLabelKey = (f: string) => `agents.fields.${f}`;

/** Staff: the application's review page. */
const review: NotificationKindDef["link"] = (_n, { locale, t, id }) => ({ to: `/${locale}/backoffice/agents/${id}`, label: t("notifications.reviewApplication") });
/** The applicant: their registration page (status, renewal). */
const mine =
  (label: string): NotificationKindDef["link"] =>
  (_n, { locale, t }) => ({ to: `/${locale}/account/agent-application`, label: t(label) });

export const agentsNotificationKinds: Record<string, NotificationKindDef> = {
  agent_application_assigned: { link: review, fieldLabelKey },
  agent_application_answered: { link: review, fieldLabelKey },
  agent_application_approved: { link: mine("notifications.viewApplication"), fieldLabelKey },
  agent_application_rejected: { link: mine("notifications.viewApplication"), fieldLabelKey },
  agent_application_info_requested: { link: mine("notifications.viewApplication"), fieldLabelKey },
  license_renewal_approved: { link: mine("notifications.viewApplication"), fieldLabelKey },
  license_renewal_rejected: { link: mine("notifications.viewApplication"), fieldLabelKey },
  license_renewal_info_requested: { link: mine("notifications.viewApplication"), fieldLabelKey },
  license_expiring: { link: mine("notifications.renewLicense"), fieldLabelKey },
  license_grace: { link: mine("notifications.renewLicense"), fieldLabelKey },
  // Organization members (milestone 7h): added by staff → the organization page; removed → no link (no access any more).
  org_member_added: { link: (_n, { locale, t }) => ({ to: `/${locale}/account/organization`, label: t("notifications.viewOrganization") }) },
  org_member_removed: {},
};
