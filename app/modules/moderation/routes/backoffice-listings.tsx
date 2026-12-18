import { Check, ImageOff } from "lucide-react";
import type { ReactNode } from "react";
import { data, Form, Link, useActionData, useLoaderData, useNavigation } from "react-router";
import { Flag, StatusBadge, Waiting } from "~/modules/moderation/components/moderation";
import {
  BO_ROW,
  BO_TABLE,
  BO_TABLE_FRAME,
  BO_TH,
  BO_THUMB,
  boCellClasses,
  Button,
  buttonClasses,
  chipClasses,
  DensityToggle,
  Notice,
  SelectField,
  useBackofficeDensity,
} from "~/kernel";
import { useLocale, useT } from "~/kernel";
import { bulkApproveSchema, queueQuerySchema } from "~/modules/moderation/schemas/backoffice";
import { formatPrice } from "~/kernel";
import { auditContext, BACKOFFICE_HEADERS, isFeatureEnabled, requireStaff } from "~/kernel/index.server";
import { bulkApprove, listQueue, queueCounts } from "~/modules/moderation/backofficeServices.server";
import type { Queue, QueueItem } from "~/modules/moderation/backofficeServices.server";
import type { FlagIcon } from "~/kernel";
import type { RiskFlagType } from "~/modules/risk/shared";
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
  // The detailed-review filter (SPEC §40.1a): only while the match check is on.
  const matchFilter = isFeatureEnabled("duplicate_match_check", { user: staff });
  const [result, counts, supervisors] = await Promise.all([
    listQueue(db, staff, { queue: q.data.queue, status: q.data.status, supervisorId, page: q.data.page, flag: matchFilter ? q.data.flag : undefined }),
    queueCounts(db, staff),
    staff.role === "super_admin"
      ? (db("users as u").join("supervisor_profiles as sp", "sp.user_id", "u.id").orderBy("u.name").select("u.id", "u.name") as Promise<Array<{ id: number; name: string }>>)
      : Promise.resolve([]),
  ]);
  // Bulk approve (flag `bulk_approve`, on by default): with it off there are no checkboxes and no button.
  const bulkApprove = isFeatureEnabled("bulk_approve", { user: staff });
  return data({ role: staff.role, result, counts, supervisors, supervisorId, bulkApprove, matchFilter, flag: matchFilter ? (q.data.flag ?? null) : null }, { headers: BACKOFFICE_HEADERS });
}

/**
 * Bulk approve (SPEC §9, milestone 7d): each checked listing is approved on its own; listings that need a
 * confirmation or show a warning are skipped and listed, to be decided on their review screens.
 */
export async function action({ request, context }: Route.ActionArgs) {
  const staff = await requireStaff(context, request);
  if (!isFeatureEnabled("bulk_approve", { user: staff })) throw data(null, { status: 404, headers: BACKOFFICE_HEADERS });
  const form = await request.formData();
  const input = bulkApproveSchema.safeParse({ ids: form.getAll("ids").map(Number) });
  if (!input.success) return data({ ok: false as const }, { status: 400, headers: BACKOFFICE_HEADERS });
  const result = await bulkApprove(context.services.backoffice.db, staff, input.data.ids, auditContext(context));
  return data({ ok: true as const, ...result }, { headers: BACKOFFICE_HEADERS });
}

export default function ListingsQueue() {
  const t = useT();
  const locale = useLocale();
  const { role, result, counts, supervisors, supervisorId, bulkApprove, matchFilter, flag } = useLoaderData<typeof loader>();
  const bulk = useActionData<typeof action>();
  const navigation = useNavigation();
  const { density } = useBackofficeDensity();
  const formatDate = (iso: string) => new Date(iso).toLocaleDateString(locale === "ar" ? "ar-u-nu-latn" : "en", { dateStyle: "medium" });
  // My open listings: a workload view, not a queue to clear (no waiting time, review flags or bulk approve).
  const openView = result.status === "open";
  // Bulk approve where the actor decides: their own queue, or any queue for the super_admin.
  const canBulk = bulkApprove && !openView && result.items.length > 0 && (role === "super_admin" || result.queue === "mine");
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
    if (flag) sp.set("flag", flag);
    return `${base}?${sp}`;
  };

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{t(openView ? "moderation.queue.open.heading" : "moderation.queue.heading")}</h1>
          <p className="mt-1 text-sm text-muted">{t(openView ? "moderation.queue.open.intro" : "moderation.queue.intro")}</p>
        </div>
        <DensityToggle />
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

      {matchFilter && !openView && (
        <div className="flex flex-wrap gap-2">
          <Link
            to={`${base}?queue=${result.queue}${flag ? "" : "&flag=duplicate_match"}${supervisorId ? `&supervisor=${supervisorId}` : ""}`}
            aria-current={flag ? "page" : undefined}
            className={chipClasses(Boolean(flag))}
          >
            {flag && <Check aria-hidden="true" className="size-4" strokeWidth={1.75} />}
            {t("moderation.queue.detailedReview")}
          </Link>
        </div>
      )}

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
        <p className="rounded-aq-lg border border-border bg-card p-6 text-center text-muted">{t(openView ? "moderation.queue.open.empty" : "moderation.queue.empty")}</p>
      ) : (
        <div className={BO_TABLE_FRAME}>
          <table className={BO_TABLE}>
            <caption className="sr-only">{t(openView ? "moderation.queue.open.heading" : "moderation.queue.heading")}</caption>
            <thead>
              <tr>
                {canBulk && (
                  <th scope="col" className={`${BO_TH} w-9`}>
                    <span className="sr-only">{t("moderation.queue.columns.select")}</span>
                  </th>
                )}
                <th scope="col" className={BO_TH}>
                  {t("moderation.queue.columns.ref")}
                </th>
                <th scope="col" className={BO_TH}>
                  {t("moderation.queue.columns.listing")}
                </th>
                <th scope="col" className={BO_TH}>
                  {t("moderation.queue.columns.type")}
                </th>
                <th scope="col" className={BO_TH}>
                  {t("moderation.queue.columns.area")}
                </th>
                <th scope="col" className={`${BO_TH} text-end`}>
                  {t("moderation.queue.columns.price")}
                </th>
                <th scope="col" className={BO_TH}>
                  {t("moderation.queue.columns.submitter")}
                </th>
                {role === "super_admin" && (
                  <th scope="col" className={BO_TH}>
                    {t("moderation.queue.columns.supervisor")}
                  </th>
                )}
                <th scope="col" className={BO_TH}>
                  {t(openView ? "moderation.queue.columns.updated" : "moderation.queue.columns.waiting")}
                </th>
                <th scope="col" className={BO_TH}>
                  {t(openView ? "moderation.queue.columns.status" : "moderation.queue.columns.flags")}
                </th>
              </tr>
            </thead>
            <tbody>
              {result.items.map((item) => {
                const title = (locale === "ar" ? item.titleAr || item.titleEn : item.titleEn || item.titleAr) || t("moderation.review.untitled");
                const area = locale === "ar" ? item.areaAr : item.areaEn;
                const cell = (className?: string) => boCellClasses(density, className);
                return (
                  <tr key={item.id} className={BO_ROW}>
                    {canBulk && (
                      <td className={cell("w-9")}>
                        <input
                          type="checkbox"
                          form="bulk-approve"
                          name="ids"
                          value={item.id}
                          aria-label={t("bulk.select", { title })}
                          className="size-4 accent-primary align-middle"
                        />
                      </td>
                    )}
                    <td className={cell("tabular-nums text-muted")}>
                      <bdi>{item.id}</bdi>
                    </td>
                    <td className={cell()}>
                      <Link to={`${base}/${item.id}`} className="flex max-w-48 items-center gap-2.5 font-semibold text-foreground hover:text-primary-text hover:underline">
                        <span className={`${BO_THUMB[density]} flex shrink-0 items-center justify-center overflow-hidden rounded-aq-xs bg-surface text-muted`}>
                          {item.thumbnailUrl ? <img src={item.thumbnailUrl} alt="" loading="lazy" className="size-full object-cover" /> : <ImageOff aria-hidden="true" className="size-4" />}
                        </span>
                        <span className="min-w-0 truncate" title={title}>
                          {title}
                        </span>
                      </Link>
                    </td>
                    <td className={cell("text-muted")}>
                      {t(`propertyTypes.${item.propertyType}`)} · {t(`listing.types.${item.listingType}`)}
                    </td>
                    <td className={cell("max-w-32 truncate text-muted")} title={area ?? undefined}>
                      {area ?? "—"}
                    </td>
                    <td className={cell("text-end font-semibold tabular-nums text-foreground")}>
                      {item.price === null ? t("listing.types.exchange") : <bdi>{formatPrice(item.price, item.currency, item.currencyDecimals, locale)}</bdi>}
                    </td>
                    <td className={cell()}>
                      {item.submitter.name} <span className="text-muted">({t(`moderation.roles.${item.submitter.role}`)})</span>
                    </td>
                    {role === "super_admin" && <td className={cell(item.assignee ? undefined : "text-muted")}>{item.assignee ? item.assignee.name : t("moderation.queue.unassignedShort")}</td>}
                    {openView ? (
                      <td className={cell("tabular-nums text-muted")}>{formatDate(item.updatedAt)}</td>
                    ) : (
                      <td className={cell()} title={t("moderation.queue.submittedAt", { date: formatDate(item.submittedAt) })}>
                        {/* Two tight lines that fit a 40 px row: the waiting time, then the submitted date (visible, not only the tooltip). */}
                        <span className="flex flex-col leading-tight">
                          <span>
                            <Waiting short hours={item.waitingHours} />
                          </span>
                          <span className="text-xs tabular-nums text-muted">{formatDate(item.submittedAt)}</span>
                        </span>
                      </td>
                    )}
                    <td className={cell()}>{openView ? <StatusBadge status={item.status} /> : <QueueFlags item={item} />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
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


const RISK_ICON: Record<RiskFlagType, FlagIcon> = {
  location_review: "location",
  type_review: "type",
  dls_area_mismatch: "identifier",
  dls_pin_distance: "identifier",
  duplicate_identifier: "identifier",
  same_building: "identifier",
  licence_grace: "license",
  price_below_admin_value: "price",
  duplicate_match: "identifier",
  staff_concern: "flag",
};

/**
 * The review flags of a queue row (UI-4): the first one with its text, the rest as icons (their text is the
 * tooltip and is read by screen readers), so a row keeps its height. Same flags, same order as before.
 */
function QueueFlags({ item }: { item: QueueItem }) {
  const t = useT();
  const flags: Array<{ icon: FlagIcon; tone?: "info"; text: ReactNode }> = [];
  if (item.overdue) flags.push({ icon: "overdue", text: t("moderation.queue.overdue") });
  if (item.resubmitted) flags.push({ icon: "resubmitted", tone: "info", text: t("moderation.queue.resubmitted") });
  if (item.contactDetails) flags.push({ icon: "contact", text: t("moderation.queue.contactFlag") });
  // Open risk flags (SPEC §31.3), most serious first: staff only.
  for (const f of item.riskFlags) flags.push({ icon: RISK_ICON[f.type], tone: f.level === "info" ? "info" : undefined, text: `${t(`risk.levels.${f.level}`)}: ${t(`risk.types.${f.type}`)}` });
  if (item.needsDlsNumbers) flags.push({ icon: "identifier", tone: "info", text: t("moderation.flags.needsDlsNumbers") });
  if (flags.length === 0) return <span className="text-muted">—</span>;
  return (
    <span className="flex items-center gap-1">
      {flags.map((f, i) => (
        <Flag key={i} icon={f.icon} tone={f.tone} iconOnly={i > 0} truncate>
          {f.text}
        </Flag>
      ))}
    </span>
  );
}
