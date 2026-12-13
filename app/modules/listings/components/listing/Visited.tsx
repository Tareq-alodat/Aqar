import { BadgeCheck, Check } from "lucide-react";
import { useLocale, useT } from "~/kernel";

/** What a completed visit confirmed (SPEC §22.4 checklist); only the items that matched are listed. */
export const VISIT_CHECKS = ["location", "photos", "specs", "condition"] as const;
export type VisitCheck = (typeof VISIT_CHECKS)[number];

/** A completed, unexpired visit with the result "matches" (listing visits, milestone 9). Public parts only. */
export interface ListingVisit {
  /** The visit day, YYYY-MM-DD. */
  visitedAt: string;
  checks: VisitCheck[];
}

const visitDate = (day: string, locale: string) =>
  new Intl.DateTimeFormat(locale === "ar" ? "ar-u-nu-latn" : "en", { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));

/**
 * "زارها مندوب Aqarest / Visited by an Aqarest supervisor" (SPEC §22.4): the same badge for every visited listing
 * (§14.4: it never reads as a paid upgrade), with the visit date for assistive tech and on hover.
 */
export function VisitedBadge({ visit }: { visit: ListingVisit }) {
  const t = useT();
  const locale = useLocale();
  const on = t("detail.visited.on", { date: visitDate(visit.visitedAt, locale) });
  return (
    <span title={on} className="inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-aq-sm bg-primary-tint px-2 text-xs font-semibold text-primary-text">
      <BadgeCheck aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
      <span>{t("detail.visited.badge")}</span>
      <span className="sr-only">{` — ${on}`}</span>
    </span>
  );
}

/**
 * The visit section of the listing page (SPEC §22.4): the date, what matched, and the wording that it confirms the
 * visible information on the visit date only — not ownership, and not freedom from mortgage or seizure (§29.6).
 * No supervisor name and nothing from the private visit photos or the captured location.
 */
export function VisitedSection({ visit }: { visit: ListingVisit }) {
  const t = useT();
  const locale = useLocale();
  return (
    <section aria-labelledby="visited-title" className="flex items-start gap-4 rounded-aq-lg border border-border bg-card p-5 md:p-6">
      <span aria-hidden="true" className="flex size-14 shrink-0 items-center justify-center rounded-full bg-primary-tint text-primary-text">
        <BadgeCheck className="size-7" strokeWidth={1.75} />
      </span>
      <div className="flex min-w-0 flex-col gap-2">
        <h2 id="visited-title" className="text-xl font-semibold">
          {t("detail.visited.badge")}
        </h2>
        <p className="text-sm text-muted">{t("detail.visited.on", { date: visitDate(visit.visitedAt, locale) })}</p>
        {visit.checks.length > 0 && (
          <ul className="flex flex-col gap-1">
            {visit.checks.map((c) => (
              <li key={c} className="flex items-start gap-2">
                <Check aria-hidden="true" className="mt-1 size-4 shrink-0 text-primary-text" strokeWidth={1.75} />
                <span>{t(`detail.visited.checks.${c}`)}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-sm text-muted">{t("detail.visited.wording")}</p>
      </div>
    </section>
  );
}
