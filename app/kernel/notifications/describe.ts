import type { TFunction } from "../i18n";
import type { Locale } from "../shared/locales";
import { formatDay, joinList } from "../utils/format";
import { notificationKind } from "./registry";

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
  // The kind's module decides where it leads and how its fields are labelled (registry.ts).
  const def = notificationKind(n.kind);
  const link = def?.link?.(n, { locale, t, id }) ?? null;
  const fieldLabel = (f: string) => t(def?.fieldLabelKey?.(f) ?? f);
  return {
    heading: t(`notifications.kinds.${n.kind}`, { title, ...dates }),
    link,
    reason: n.data.reason ? n.data.reason : null,
    fields:
      n.data.fields && n.data.fields.length > 0
        ? t("notifications.fields", {
            fields: joinList(n.data.fields.map(fieldLabel), locale),
          })
        : null,
  };
}
