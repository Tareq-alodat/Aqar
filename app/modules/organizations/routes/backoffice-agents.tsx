import { BadgeCheck, Building2, User } from "lucide-react";
import { data, Link, useLoaderData } from "react-router";
import { LicenseBadge, LicenseDates } from "~/modules/organizations/components/AgentForms";
import { Flag, Waiting } from "~/components/backoffice/moderation";
import { useLocale, useT } from "~/kernel";
import { agentQueueQuerySchema } from "~/modules/organizations/schemas/agents";
import { agentQueueCounts, listAgentQueue, listCompanyLicenses, type AgentQueue } from "~/modules/organizations/agents.server";
import { BACKOFFICE_HEADERS, requireStaff } from "~/kernel/index.server";
import type { Route } from "./+types/backoffice-agents";

/**
 * Agent registrations and licence renewals (SPEC §3, §9): queues per scope (by the office area),
 * oldest first with the 48 h overdue badge; and the offices' licences (soonest expiry first).
 */

export function headers() {
  return BACKOFFICE_HEADERS;
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const staff = await requireStaff(context, request);
  const { db } = context.services.backoffice;
  const sp = new URL(request.url).searchParams;
  const counts = await agentQueueCounts(db, staff);
  if (sp.get("view") === "licenses") {
    const page = Math.min(10_000, Math.max(1, Number(sp.get("page")) || 1));
    return data({ role: staff.role, view: "licenses" as const, counts, licenses: await listCompanyLicenses(db, staff, { page }), queue: null }, { headers: BACKOFFICE_HEADERS });
  }
  const q = agentQueueQuerySchema.safeParse(Object.fromEntries(sp));
  if (!q.success) throw data(null, { status: 400, headers: BACKOFFICE_HEADERS });
  if (q.data.queue === "unassigned" && staff.role !== "super_admin") throw data(null, { status: 403, headers: BACKOFFICE_HEADERS });
  return data({ role: staff.role, view: "queue" as const, counts, licenses: null, queue: await listAgentQueue(db, staff, q.data) }, { headers: BACKOFFICE_HEADERS });
}

export default function AgentsQueue() {
  const t = useT();
  const locale = useLocale();
  const { role, view, counts, licenses, queue } = useLoaderData<typeof loader>();
  const base = `/${locale}/backoffice/agents`;
  const lang = (ar: string | null, en: string | null) => (locale === "ar" ? ar || en : en || ar) ?? "";
  const tabs: Array<{ key: AgentQueue | "licenses"; label: string; count: number | null }> = [
    ...(role === "super_admin"
      ? [
          { key: "all" as const, label: t("agents.queue.tabs.all"), count: counts.all },
          { key: "unassigned" as const, label: t("agents.queue.tabs.unassigned"), count: counts.unassigned },
          { key: "mine" as const, label: t("agents.queue.tabs.mine"), count: counts.mine },
        ]
      : [
          { key: "mine" as const, label: t("agents.queue.tabs.mine"), count: counts.mine },
          { key: "all" as const, label: t("agents.queue.tabs.scope"), count: counts.all },
        ]),
    { key: "licenses", label: t("agents.queue.tabs.licenses"), count: null },
  ];
  const activeKey = view === "licenses" ? "licenses" : queue!.queue;
  const date = (iso: string) => new Date(iso).toLocaleDateString(locale === "ar" ? "ar-u-nu-latn" : "en", { dateStyle: "medium" });

  return (
    <section className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold">{t("agents.queue.heading")}</h1>
        <p className="mt-1 text-sm text-muted">{t("agents.queue.intro")}</p>
      </div>

      <nav aria-label={t("agents.queue.tabsLabel")} className="flex flex-wrap gap-2">
        {tabs.map((tab) => {
          const active = tab.key === activeKey;
          return (
            <Link
              key={tab.key}
              to={tab.key === "licenses" ? `${base}?view=licenses` : `${base}?queue=${tab.key}`}
              aria-current={active ? "page" : undefined}
              className={`rounded-full border px-3 py-1.5 text-sm font-medium transition-colors duration-150 ${
                active ? "border-primary bg-primary text-on-primary" : "border-muted/60 bg-background hover:border-foreground"
              }`}
            >
              {tab.label}
              {tab.count !== null && <span className="ms-1.5 tabular-nums">({tab.count.toLocaleString("en")})</span>}
            </Link>
          );
        })}
      </nav>

      {queue &&
        (queue.items.length === 0 ? (
          <p className="rounded-2xl border border-border bg-card p-6 text-center text-muted">{t("agents.queue.empty")}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {queue.items.map((item) => (
              <li key={item.id}>
                <Link to={`${base}/${item.id}`} className="flex flex-col gap-1.5 rounded-2xl border border-border bg-card p-4 transition-colors duration-150 hover:border-primary-text">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h2 className="flex items-center gap-2 font-semibold">
                      {item.applicantType === "company" ? <Building2 aria-hidden="true" className="size-4 text-muted" /> : <User aria-hidden="true" className="size-4 text-muted" />}
                      {lang(item.companyNameAr, item.companyNameEn)}
                    </h2>
                    <span className="text-sm text-muted">{t(`agents.kinds.${item.kind}`)} · {t(`agents.statuses.${item.status}`)}</span>
                  </div>
                  <p className="text-sm text-muted">
                    {t("agents.queue.applicant", { name: item.applicant })} · {lang(item.areaAr, item.areaEn)}
                    {role === "super_admin" && ` · ${item.assignee ? t("moderation.queue.assignee", { name: item.assignee.name }) : t("moderation.queue.unassigned")}`}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="text-muted">
                      {t("agents.queue.since", { date: date(item.waitingSince) })} · <Waiting hours={item.waitingHours} />
                    </span>
                    {item.overdue && <Flag icon="overdue">{t("moderation.queue.overdue")}</Flag>}
                    {item.answered && (
                      <Flag icon="resubmitted" tone="info">
                        {t("agents.queue.answered")}
                      </Flag>
                    )}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        ))}

      {licenses &&
        (licenses.items.length === 0 ? (
          <p className="rounded-2xl border border-border bg-card p-6 text-center text-muted">{t("agents.queue.noOffices")}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {licenses.items.map((c) => (
              <li key={c.id} className="flex flex-col gap-1.5 rounded-2xl border border-border bg-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h2 className="flex items-center gap-2 font-semibold">
                    <BadgeCheck aria-hidden="true" className="size-4 text-primary-text" />
                    {lang(c.nameAr, c.nameEn)}
                  </h2>
                  <LicenseBadge status={c.license} />
                </div>
                <p className="text-sm text-muted">
                  {t(`agents.applicantTypes.${c.kind}`)} · {lang(c.areaAr, c.areaEn) || t("agents.queue.noArea")} · {t("agents.queue.agents", { count: c.agents })}
                </p>
                <p className="text-sm">
                  <LicenseDates status={c.license} />
                  {c.verifiedAt && <span className="text-muted"> · {t("agents.queue.verifiedAt", { date: date(c.verifiedAt) })}</span>}
                </p>
                {c.openRenewalId && (
                  <Link to={`${base}/${c.openRenewalId}`} className="self-start text-sm font-semibold text-primary-text hover:underline">
                    {t("agents.queue.openRenewal")}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        ))}
    </section>
  );
}
