import { Check, ImageOff } from "lucide-react";
import { data, Form, Link, useActionData, useLoaderData, useNavigation } from "react-router";
import { Flag, StatusBadge, Waiting } from "~/modules/moderation/components/moderation";
import { Button, buttonClasses, chipClasses, Notice, SelectField } from "~/kernel";
import { useLocale, useT } from "~/kernel";
import { bulkApproveSchema, queueQuerySchema } from "~/modules/moderation/schemas/backoffice";
import { formatPrice } from "~/kernel";
import { auditContext, BACKOFFICE_HEADERS, requireStaff } from "~/kernel/index.server";
import { bulkApprove, listQueue, queueCounts } from "~/modules/moderation/backofficeServices.server";
import type { Queue } from "~/modules/moderation/backofficeServices.server";
import type { Route } from "./+types/backoffice-listings";

export function headers() {
  return BACKOFFICE_HEADERS;
}

/**
 * Moderation queues (SPEC §9): pending listings assigned to me; the super_admin also sees
 * all pending listings, the unassigned queue and a filter by supervisor. Oldest first.
 * `?queue=mine&status=open`: every open listing assigned to me (my workload), newest-updated first.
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
    listQueue(db, staff, { queue: q.data.queue, status: q.data.status, supervisorId, page: q.data.page }),
    queueCounts(db, staff),
    staff.role === "super_admin"
      ? (db("users as u").join("supervisor_profiles as sp", "sp.user_id", "u.id").orderBy("u.name").select("u.id", "u.name") as Promise<Array<{ id: number; name: string }>>)
      : Promise.resolve([]),
  ]);
  return data({ role: staff.role, result, counts, supervisors, supervisorId }, { headers: BACKOFFICE_HEADERS });
}

/**
 * Bulk approve (SPEC §9, milestone 7d): each checked listing is approved on its own; listings that need a
 * confirmation or show a warning are skipped and listed, to be decided on their review screens.
 */
export async function action({ request, context }: Route.ActionArgs) {
  const staff = await requireStaff(context, request);
  const form = await request.formData();
  const input = bulkApproveSchema.safeParse({ ids: form.getAll("ids").map(Number) });
  if (!input.success) return data({ ok: false as const }, { status: 400, headers: BACKOFFICE_HEADERS });
  const result = await bulkApprove(context.services.backoffice.db, staff, input.data.ids, auditContext(context));
  return data({ ok: true as const, ...result }, { headers: BACKOFFICE_HEADERS });
}

export default function ListingsQueue() {
  const t = useT();
  const locale = useLocale();
  const { role, result, counts, supervisors, supervisorId } = useLoaderData<typeof loader>();
  const bulk = useActionData<typeof action>();
  const navigation = useNavigation();
  // My open listings: a workload view, not a queue to clear (no waiting time, review flags or bulk approve).
  const openView = result.status === "open";
  // Bulk approve where the actor decides: their own queue, or any queue for the super_admin.
  const canBulk = !openView && result.items.length > 0 && (role === "super_admin" || result.queue === "mine");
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
    if (openView) sp.set("status", "open");
    if (supervisorId) sp.set("supervisor", String(supervisorId));
    return `${base}?${sp}`;
  };

  return (
    <section className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold">{t(openView ? "moderation.queue.open.heading" : "moderation.queue.heading")}</h1>
        <p className="mt-1 text-sm text-muted">{t(openView ? "moderation.queue.open.intro" : "moderation.queue.intro")}</p>
      </div>

      <nav aria-label={t("moderation.queue.tabsLabel")} className="flex flex-wrap gap-2">
        {tabs.map((tab) => {
          const active = !openView && tab.queue === result.queue;
          return (
            <Link
              key={tab.queue}
              to={`${base}?queue=${tab.queue}`}
              aria-current={active ? "page" : undefined}
              className={chipClasses(active)}
            >
              {active && <Check aria-hidden="true" className="size-4" strokeWidth={1.75} />}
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
          <Button type="submit" variant="secondary" size="sm">
            {t("moderation.queue.apply")}
          </Button>
        </Form>
      )}

      {bulk?.ok && (
        <Notice tone={bulk.skipped.length ? "info" : "success"}>
          {t("bulk.result", { approved: bulk.approved.length, skipped: bulk.skipped.length })}
          {bulk.skipped.length > 0 && (
            <ul className="mt-1 list-inside list-disc text-sm">
              {bulk.skipped.map((s) => (
                <li key={s.id}>
                  <Link to={`${base}/${s.id}`} className="underline">
                    #{s.id}
                  </Link>{" "}
                  — {t(`bulk.skip.${s.reason}`)}
                </li>
              ))}
            </ul>
          )}
        </Notice>
      )}
      {bulk && !bulk.ok && <Notice tone="error">{t("bulk.none")}</Notice>}
      {canBulk && (
        <Form method="post" id="bulk-approve" className="flex flex-wrap items-center gap-3">
          <Button type="submit" size="sm" loading={navigation.state !== "idle"}>
            {t("bulk.approve")}
          </Button>
          <span className="text-xs text-muted">{t("bulk.hint")}</span>
        </Form>
      )}

      {result.items.length === 0 ? (
        <p className="rounded-2xl border border-border bg-card p-6 text-center text-muted">{t(openView ? "moderation.queue.open.empty" : "moderation.queue.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {result.items.map((item) => {
            const title = (locale === "ar" ? item.titleAr || item.titleEn : item.titleEn || item.titleAr) || t("moderation.review.untitled");
            const area = locale === "ar" ? item.areaAr : item.areaEn;
            return (
              <li key={item.id} className="flex items-start gap-2">
                {canBulk && (
                  <input
                    type="checkbox"
                    form="bulk-approve"
                    name="ids"
                    value={item.id}
                    aria-label={t("bulk.select", { title })}
                    className="mt-5 size-4 shrink-0 accent-primary"
                  />
                )}
                <Link
                  to={`${base}/${item.id}`}
                  className="flex min-w-0 flex-1 gap-3 rounded-2xl border border-border bg-card p-3 transition-colors duration-150 hover:border-primary-text sm:p-4"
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
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <h2 className="min-w-0 font-semibold">{title}</h2>
                        {openView && <StatusBadge status={item.status} />}
                      </div>
                      <span className="font-semibold tabular-nums text-foreground">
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
                    {openView ? (
                      <p className="text-xs text-muted">
                        {t("moderation.queue.open.updatedAt", { date: new Date(item.updatedAt).toLocaleDateString(locale === "ar" ? "ar-u-nu-latn" : "en") })}
                      </p>
                    ) : (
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
                        {item.duplicateIdentifier && <Flag icon="identifier">{t("moderation.flags.duplicateIdentifier")}</Flag>}
                        {item.dlsWarning && <Flag icon="identifier">{t("moderation.flags.dlsWarning")}</Flag>}
                        {item.needsDlsNumbers && (
                          <Flag icon="identifier" tone="info">
                            {t("moderation.flags.needsDlsNumbers")}
                          </Flag>
                        )}
                        {item.licenseState && <Flag icon="license">{t(`agents.license.queueFlag.${item.licenseState}`)}</Flag>}
                      </div>
                    )}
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
            <Link to={pageLink(result.page - 1)} className={buttonClasses({ variant: "secondary", size: "sm" })}>
              {t("moderation.queue.prev")}
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted">{t("moderation.queue.pageOf", { page: result.page, pages })}</span>
          {result.page < pages ? (
            <Link to={pageLink(result.page + 1)} className={buttonClasses({ variant: "secondary", size: "sm" })}>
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
