import type { TFunction } from "../i18n";
import type { Locale } from "../shared/locales";
import { formatDay, joinList } from "../utils/format";

/** What a notification shows (app/kernel/routes/account-notifications.tsx renders it). */
export interface NotificationDescription {
  heading: string;
  link: { to: string; label: string } | null;
  /** `data.reason`, shown after "Reason:". */
  reason: string | null;
  /** The requested fields as one translated list, or null. */
  fields: string | null;
}

/** The display payload of a notification (server/kernel/services/notificationService.ts `NotificationView`). */
export interface NotificationLike {
  kind: string;
  entityId: number | null;
  data: {
    listingId?: number;
    titleAr?: string | null;
    titleEn?: string | null;
    reason?: string;
    fields?: string[];
    applicationId?: number;
    companyNameAr?: string | null;
    companyNameEn?: string | null;
    expiresOn?: string;
    graceUntil?: string;
  };
}

/** Heading, link, reason and fields of one notification, in the reader's language. */
export function describeNotification(n: NotificationLike, t: TFunction, locale: Locale): NotificationDescription {
  const office = (locale === "ar" ? n.data.companyNameAr || n.data.companyNameEn : n.data.companyNameEn || n.data.companyNameAr) ?? "";
  const title = office || (locale === "ar" ? n.data.titleAr || n.data.titleEn : n.data.titleEn || n.data.titleAr) || t("moderation.review.untitled");
  const id = n.data.listingId ?? n.data.applicationId ?? n.entityId;
  const dates: Record<string, string> = n.data.expiresOn ? { expiresOn: formatDay(n.data.expiresOn, locale), graceUntil: n.data.graceUntil ? formatDay(n.data.graceUntil, locale) : "" } : {};
  const link =
    n.kind === "agent_application_assigned" || n.kind === "agent_application_answered"
      ? { to: `/${locale}/backoffice/agents/${id}`, label: t("notifications.reviewApplication") }
      : n.kind.startsWith("agent_application_") || n.kind.startsWith("license_")
        ? { to: `/${locale}/account/agent-application`, label: t(n.kind.startsWith("license_") && !n.kind.startsWith("license_renewal") ? "notifications.renewLicense" : "notifications.viewApplication") }
        : n.kind === "price_proposal" && n.entityId != null
          ? { to: `/${locale}/account/price-proposals/${n.entityId}`, label: t("notifications.viewProposal") }
        : id == null
      ? null
      : n.kind === "review_overdue" || n.kind === "review_reassigned" || n.kind === "price_proposal_accepted" || n.kind === "price_proposal_declined"
        ? { to: `/${locale}/backoffice/listings/${id}`, label: t("notifications.reviewListing") }
        : n.kind === "listing_published" || n.kind === "listing_edited_by_staff"
        ? { to: `/${locale}/property/${id}`, label: t("notifications.viewListing") }
        : n.kind === "listing_returned"
          ? { to: `/${locale}/listings/${id}/edit?step=review`, label: t("notifications.editListing") }
          : null;
  return {
    heading: t(`notifications.kinds.${n.kind}`, { title, ...dates }),
    link,
    reason: n.data.reason ? n.data.reason : null,
    fields:
      n.data.fields && n.data.fields.length > 0
        ? t("notifications.fields", {
            fields: joinList(n.data.fields.map((f) => t(n.kind.includes("agent_application") || n.kind.startsWith("license_") ? `agents.fields.${f}` : `moderation.fields.${f}`)), locale),
          })
        : null,
  };
}
