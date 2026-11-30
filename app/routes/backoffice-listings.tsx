import { ImageOff } from "lucide-react";
import { data, Form, Link, useLoaderData } from "react-router";
import { Flag, Waiting } from "~/components/backoffice/moderation";
import { SelectField } from "~/components/backoffice/parts";
import { useLocale, useT } from "~/i18n/useT";
import { queueQuerySchema } from "~/shared/schemas/backoffice";
import { formatPrice } from "~/utils/format";
import { BACKOFFICE_HEADERS, requireStaff } from "~/utils/backoffice.server";
import { listQueue, queueCounts } from "~/utils/backofficeServices.server";
import type { Queue } from "~/utils/backofficeServices.server";
import type { Route } from "./+types/backoffice-listings";

export function headers() {
  return BACKOFFICE_HEADERS;
}

/**
 * Moderation queues (SPEC §9): pending listings assigned to me; the super_admin also sees
 * all pending listings, the unassigned queue and a filter by supervisor. Oldest first.
 */
export async function loader({ request, context }: Route.LoaderArgs) {
  const staff = await requireStaff(context, request);
  const { db } = context.services.backoffice;
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const q = queueQuerySchema.safeParse(params);
  if (!q.success) throw data(null, { status: 400, headers: BACKOFFICE_HEADERS });
  if (q.data.queue === "unassigned" && staff.role !== "super_admin") throw data(null, { status: 403, headers: BACKOFFICE_HEADERS });
  const supervisorId = staff.role === "super_admin" ? (q.data.supervisor ?? null) : null;
  const [result, counts, supervisors] = await Promise.all([
    listQueue(db, staff, { queue: q.data.queue, supervisorId, page: q.data.page }),
    queueCounts(db, staff),
    staff.role === "super_admin"
      ? (db("users as u").join("supervisor_profiles as sp", "sp.user_id", "u.id").orderBy("u.name").select("u.id", "u.name") as Promise<Array<{ id: number; name: string }>>)
      : Promise.resolve([]),
  ]);
  return data({ role: staff.role, result, counts, supervisors, supervisorId }, { headers: BACKOFFICE_HEADERS });
}

export default function ListingsQueue() {
  const t = useT();
  const locale = useLocale();
  const { role, result, counts, supervisors, supervisorId } = useLoaderData<typeof loader>();
  const base = `/${locale}/backoffice/listings`;
  const tabs: Array<{ queue: Queue; label: string; count: number | null }> =
    role === "super_admin"
      ? [
          { queue: "all", label: t("moderation.queue.tabs.all"), count: counts.all },
          { queue: "unassigned", label: t("moderation.queue.tabs.unassigned"), count: counts.unassigned },
          { queue: "mine", label: t("moderation.queue.tabs.mine"), count: counts.mine },
        ]
      : [
          { queue: "mine", label: t("moderation.queue.tabs.mine"), count: counts.mine },
          { queue: "all", label: t("moderation.queue.tabs.scope"), count: counts.all },
        ];
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const pageLink = (page: number) => {
    const sp = new URLSearchParams({ queue: result.queue, page: String(page) });
    if (supervisorId) sp.set("supervisor", String(supervisorId));
    return `${base}?${sp}`;
  };

  return (
    <section className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold">{t("moderation.queue.heading")}</h1>
        <p className="mt-1 text-sm text-muted">{t("moderation.queue.intro")}</p>
      </div>

      <nav aria-label={t("moderation.queue.tabsLabel")} className="flex flex-wrap gap-2">
        {tabs.map((tab) => {
          const active = tab.queue === result.queue;
          return (
            <Link
              key={tab.queue}
              to={`${base}?queue=${tab.queue}`}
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

      {role === "super_admin" && result.queue === "all" && (
        <Form method="get" className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="queue" value="all" />
          <div className="min-w-52">
            <SelectField label={t("moderation.queue.filterSupervisor")} name="supervisor" defaultValue={supervisorId ?? ""}>
              <option value="">{t("moderation.queue.anySupervisor")}</option>
              {supervisors.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </SelectField>
          </div>
          <button type="submit" className="rounded-lg border border-muted px-3 py-2 text-sm font-medium hover:bg-surface">
            {t("moderation.queue.apply")}
          </button>
        </Form>
      )}

      {result.items.length === 0 ? (
        <p className="rounded-2xl border border-border bg-card p-6 text-center text-muted">{t("moderation.queue.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {result.items.map((item) => {
            const title = (locale === "ar" ? item.titleAr || item.titleEn : item.titleEn || item.titleAr) || t("moderation.review.untitled");
            const area = locale === "ar" ? item.areaAr : item.areaEn;
            return (
              <li key={item.id}>
                <Link
                  to={`${base}/${item.id}`}
                  className="flex gap-3 rounded-2xl border border-border bg-card p-3 transition-colors duration-150 hover:border-primary-text sm:p-4"
                >
                  <div className="size-20 shrink-0 overflow-hidden rounded-lg bg-surface sm:size-24">
                    {item.thumbnailUrl ? (
                      <img src={item.thumbnailUrl} alt="" loading="lazy" className="size-full object-cover" />
                    ) : (
                      <span className="flex size-full items-center justify-center text-muted">
                        <ImageOff aria-hidden="true" className="size-6" />
                      </span>
                    )}
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                      <h2 className="min-w-0 font-semibold">{title}</h2>
                      <span className="font-semibold tabular-nums text-primary-text">
                        {item.price === null ? t("listing.types.exchange") : <bdi>{formatPrice(item.price, item.currency, item.currencyDecimals, locale)}</bdi>}
                      </span>
                    </div>
                    <p className="text-sm text-muted">
                      {t(`propertyTypes.${item.propertyType}`)} · {t(`listing.types.${item.listingType}`)}
                      {area ? ` · ${area}` : ""}
                    </p>
                    <p className="text-sm">
                      {t("moderation.queue.submitter", { name: item.submitter.name, role: t(`moderation.roles.${item.submitter.role}`) })}
                      {role === "super_admin" && (
                        <span className="text-muted"> · {item.assignee ? t("moderation.queue.assignee", { name: item.assignee.name }) : t("moderation.queue.unassigned")}</span>
                      )}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="text-muted">
                        {t("moderation.queue.submittedAt", { date: new Date(item.submittedAt).toLocaleDateString(locale === "ar" ? "ar-u-nu-latn" : "en") })} ·{" "}
                        <Waiting hours={item.waitingHours} />
                      </span>
                      {item.overdue && <Flag icon="overdue">{t("moderation.queue.overdue")}</Flag>}
                      {item.resubmitted && (
                        <Flag icon="resubmitted" tone="info">
                          {t("moderation.queue.resubmitted")}
                        </Flag>
                      )}
                      {item.needsLocationReview && <Flag icon="location">{t("moderation.queue.locationFlag")}</Flag>}
                      {item.contactDetails && <Flag icon="contact">{t("moderation.queue.contactFlag")}</Flag>}
                      {item.needsTypeReview && <Flag icon="type">{t("moderation.flags.typeReview")}</Flag>}
                      {item.licenseState && <Flag icon="license">{t(`agents.license.queueFlag.${item.licenseState}`)}</Flag>}
                    </div>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {pages > 1 && (
        <nav aria-label={t("moderation.queue.pagination")} className="flex items-center justify-between gap-3 text-sm">
          {result.page > 1 ? (
            <Link to={pageLink(result.page - 1)} className="rounded-lg border border-muted px-3 py-1.5 hover:bg-surface">
              {t("moderation.queue.prev")}
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted">{t("moderation.queue.pageOf", { page: result.page, pages })}</span>
          {result.page < pages ? (
            <Link to={pageLink(result.page + 1)} className="rounded-lg border border-muted px-3 py-1.5 hover:bg-surface">
              {t("moderation.queue.next")}
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </section>
  );
}
