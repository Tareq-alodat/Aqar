import { data, Link, useLoaderData } from "react-router";
import { Card, useLocale, useT } from "~/kernel";
import { AvailabilityBadge } from "~/modules/moderation/components/availability";
import { BACKOFFICE_HEADERS, requireStaff } from "~/kernel/index.server";
import { listingCounts, listSupervisors, supervisorStatus } from "~/modules/moderation/backofficeServices.server";
import type { Route } from "./+types/backoffice-analytics";

export function headers() {
  return BACKOFFICE_HEADERS;
}

/**
 * Basic counts (SPEC §9 "Analytics (basic in phase 1)", milestone 7g): listings by status, per-supervisor workload and
 * overdue reviews, the most viewed listings. Scope-filtered: a supervisor sees their scope and their own workload.
 * No price figures: those come only from verified final prices (§23), which need deals (milestone 11). Charts [P2].
 */
export async function loader({ request, context }: Route.LoaderArgs) {
  const staff = await requireStaff(context, request);
  const db = context.services.backoffice.db;
  const locale = new URL(request.url).pathname.startsWith("/en") ? "en" : "ar";
  const counts = await listingCounts(db, staff, locale);
  const workload =
    staff.role === "super_admin"
      ? (await listSupervisors(db, staff)).filter((s) => s.isActive).map((s) => ({ id: s.id, name: s.name, status: s.availability }))
      : [{ id: staff.id, name: staff.name, status: await supervisorStatus(db, staff.id) }];
  return data({ counts, workload, role: staff.role }, { headers: BACKOFFICE_HEADERS });
}

export default function AnalyticsPage() {
  const t = useT();
  const locale = useLocale();
  const { counts, workload, role } = useLoaderData<typeof loader>();
  const total = counts.byStatus.reduce((s, r) => s + r.count, 0);
  return (
    <section className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-bold">{t("admin.analytics.heading")}</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">{t(role === "super_admin" ? "admin.analytics.introAll" : "admin.analytics.introScope")}</p>
      </div>
      <Card title={t("admin.analytics.byStatus", { count: total })}>
        {counts.byStatus.length === 0 ? (
          <p className="text-sm text-muted">{t("admin.analytics.none")}</p>
        ) : (
          <dl className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {counts.byStatus.map((r) => (
              <div key={r.status} className="rounded-xl border border-border p-3">
                <dt className="text-sm text-muted">{t(`moderation.statuses.${r.status}`)}</dt>
                <dd className="mt-1 text-2xl font-bold tabular-nums">{r.count.toLocaleString("en")}</dd>
              </div>
            ))}
          </dl>
        )}
      </Card>
      <Card title={t("admin.analytics.workload")}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border text-xs text-muted">
              <tr>
                <th scope="col" className="px-3 py-2 text-start font-medium">{t("admin.analytics.supervisor")}</th>
                <th scope="col" className="px-3 py-2 text-end font-medium">{t("admin.analytics.open")}</th>
                <th scope="col" className="px-3 py-2 text-end font-medium">{t("admin.analytics.overdue")}</th>
                <th scope="col" className="px-3 py-2 text-start font-medium">{t("availability.column")}</th>
              </tr>
            </thead>
            <tbody>
              {workload.map((w) => (
                <tr key={w.id} className="border-b border-border last:border-0">
                  <td className="px-3 py-2">{w.name}</td>
                  <td className="px-3 py-2 text-end tabular-nums">
                    {w.status.openListings.toLocaleString("en")}
                    <span className="text-muted"> / {w.status.maxOpenListings.toLocaleString("en")}</span>
                  </td>
                  <td className={`px-3 py-2 text-end tabular-nums ${w.status.overdue > 0 ? "font-semibold text-error-text" : ""}`}>{w.status.overdue.toLocaleString("en")}</td>
                  <td className="px-3 py-2">
                    <AvailabilityBadge status={w.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title={t("admin.analytics.topViewed")}>
        {counts.topViewed.length === 0 ? (
          <p className="text-sm text-muted">{t("admin.analytics.none")}</p>
        ) : (
          <ol className="flex flex-col gap-1 text-sm">
            {counts.topViewed.map((l) => (
              <li key={l.id} className="flex justify-between gap-3">
                <Link to={`/${locale}/backoffice/listings/${l.id}`} className="text-primary-text hover:underline">
                  {l.title}
                </Link>
                <span className="tabular-nums text-muted">{t("admin.analytics.views", { count: l.viewCount })}</span>
              </li>
            ))}
          </ol>
        )}
      </Card>
      <p className="text-xs text-muted">{t("admin.analytics.noPrices")}</p>
    </section>
  );
}
