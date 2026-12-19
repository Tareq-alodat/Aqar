import { describe, expect, it } from "vitest";
import { getT } from "../i18n";
import "~/notificationKinds"; // the modules' registrations, as app/root.tsx loads them
import { describeNotification, type NotificationLike } from "./describe";
import { registeredNotificationKinds } from "./registry";

/**
 * Every existing notification kind, rendered in Arabic and English (heading, link, reason, fields), recorded as a
 * snapshot from the page's original logic (M-arch 0b-2). Moving the kinds into the modules' registrations must
 * leave this snapshot unchanged.
 */
const KINDS = [
  "listing_published",
  "listing_rejected",
  "listing_returned",
  "listing_returned_for_match",
  "review_overdue",
  "review_reassigned",
  "agent_application_approved",
  "agent_application_rejected",
  "agent_application_info_requested",
  "license_renewal_approved",
  "license_renewal_rejected",
  "license_renewal_info_requested",
  "agent_application_assigned",
  "agent_application_answered",
  "license_expiring",
  "license_grace",
  "org_member_added",
  "org_member_removed",
  "listing_edited_by_staff",
  "price_proposal",
  "price_proposal_accepted",
  "price_proposal_declined",
  "official_stats_fetch_failed",
  "listing_report",
  "reference_batch_submitted",
  "reference_batch_decided",
  "reference_batch_returned",
  "reference_batch_overdue",
  "reference_batch_rolled_back",
];

const variants = (kind: string): Record<string, NotificationLike> => ({
  full: {
    kind,
    entityId: 77,
    data: {
      listingId: 12,
      titleAr: "شقة في عبدون",
      titleEn: "Apartment in Abdoun",
      reason: "السعر غير واضح",
      fields: kind.includes("agent_application") || kind.startsWith("license_") ? ["license_document", "company_name"] : ["price", "photos"],
      applicationId: 5,
      companyNameAr: kind.includes("agent") || kind.startsWith("license") || kind.startsWith("org_") ? "مكتب رنا للعقارات" : null,
      companyNameEn: kind.includes("agent") || kind.startsWith("license") || kind.startsWith("org_") ? "Rana Real Estate Office" : null,
      expiresOn: "2027-01-31",
      graceUntil: "2027-02-15",
    },
  },
  minimal: { kind, entityId: null, data: {} },
  entityOnly: { kind, entityId: 9, data: { titleEn: "Villa", fields: [] } },
});

describe("notification rendering (all kinds, ar and en)", () => {
  it("every existing kind is registered by its module", () => {
    expect(registeredNotificationKinds()).toEqual([...KINDS].sort());
  });

  for (const kind of KINDS) {
    it(kind, () => {
      const out: Record<string, unknown> = {};
      for (const locale of ["ar", "en"] as const) {
        for (const [name, n] of Object.entries(variants(kind))) out[`${locale}/${name}`] = describeNotification(n, getT(locale), locale);
      }
      expect(out).toMatchSnapshot();
    });
  }
});

/** Kinds sent to a lister (owner or agent): their links must be owner-reachable pages, never a staff-only route. */
describe("lister-facing notification links", () => {
  const LISTER_KINDS = ["listing_published", "listing_rejected", "listing_returned", "listing_returned_for_match", "listing_edited_by_staff", "price_proposal"];
  for (const lang of ["ar", "en"] as const) {
    for (const kind of LISTER_KINDS) {
      it(`${lang}/${kind} never leads to the back office`, () => {
        const d = describeNotification({ kind, entityId: 43, data: { listingId: 43, titleAr: "شقة للبيع في الصويفية", fields: ["price"] } }, getT(lang), lang);
        if (d.link) expect(d.link.to).not.toMatch(/\/backoffice(\/|$)/);
      });
    }
    for (const kind of ["listing_returned", "listing_returned_for_match"]) {
      it(`${lang}/${kind} opens the owner's edit wizard at the review step`, () => {
        const d = describeNotification({ kind, entityId: 43, data: { listingId: 43, titleAr: "شقة للبيع في الصويفية" } }, getT(lang), lang);
        expect(d.link?.to).toBe(`/${lang}/listings/43/edit?step=review`);
      });
    }
  }
});
