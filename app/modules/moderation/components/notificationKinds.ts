import type { NotificationKindDef } from "~/kernel";

/**
 * The moderation module's notification kinds (app/kernel/notifications/registry.ts): listing decisions, reviews
 * and price proposals. Texts: `notifications.kinds.<kind>` in app/kernel/i18n; field labels `moderation.fields.*`.
 */
const fieldLabelKey = (f: string) => `moderation.fields.${f}`;

/** A link to a page about the listing; none without a listing id. */
const toListing =
  (path: (id: number) => string, label: string): NotificationKindDef["link"] =>
  (_n, { locale, t, id }) =>
    id == null ? null : { to: `/${locale}${path(id)}`, label: t(label) };

const publicPage = toListing((id) => `/property/${id}`, "notifications.viewListing");
const reviewPage = toListing((id) => `/backoffice/listings/${id}`, "notifications.reviewListing");

export const moderationNotificationKinds: Record<string, NotificationKindDef> = {
  listing_published: { link: publicPage, fieldLabelKey },
  listing_edited_by_staff: { link: publicPage, fieldLabelKey },
  listing_rejected: { fieldLabelKey },
  listing_returned: { link: toListing((id) => `/listings/${id}/edit?step=review`, "notifications.editListing"), fieldLabelKey },
  // Returned as "same property" by the match check (SPEC §40.1a): a fixed neutral text, no reason, nothing about anyone else.
  listing_returned_for_match: { link: toListing((id) => `/listings/${id}/edit?step=review`, "notifications.editListing"), fieldLabelKey },
  review_overdue: { link: reviewPage, fieldLabelKey },
  review_reassigned: { link: reviewPage, fieldLabelKey },
  price_proposal_accepted: { link: reviewPage, fieldLabelKey },
  price_proposal_declined: { link: reviewPage, fieldLabelKey },
  // The lister answers the proposal on its own page (the entity is the proposal).
  price_proposal: {
    link: (n, { locale, t }) => (n.entityId != null ? { to: `/${locale}/account/price-proposals/${n.entityId}`, label: t("notifications.viewProposal") } : null),
    fieldLabelKey,
  },
};
