import { Flag } from "lucide-react";
import { useState } from "react";
import { data, Link, useLoaderData, useRevalidator } from "react-router";
import {
  BO_ROW,
  BO_TABLE,
  BO_TABLE_FRAME,
  BO_TH,
  boCellClasses,
  Button,
  chipClasses,
  DensityToggle,
  inputClasses,
  LISTING_STATUS_TONE,
  StatusDot,
  TextButton,
  useBackofficeDensity,
  useLocale,
  useT,
} from "~/kernel";
import { BACKOFFICE_HEADERS, requireStaff } from "~/kernel/index.server";
import { langParamsSchema, LISTING_STATUSES } from "~/kernel/shared";
import { listingReportsEnabled, listReports } from "~/modules/listings/index.server";
import { REPORT_NOTE_MAX, REPORT_PAGE_SIZE, REPORT_STATUSES, reportQueueQuerySchema, type ReportQueueItem } from "~/modules/listings/schemas/reports";
import type { Route } from "./+types/backoffice-reports";

/**
 * Listing reports (SPEC §9, §10, flag `listing_reports`): "Report a problem with this listing" reports on listings
 * in the staff member's scope, oldest open first. A report never changes the listing: staff fix it through the
 * review or staff edit, then mark the report handled, or dismiss it (both with an optional note, audited). The
 * reporter is never named: only "signed-in user" or "visitor". With the flag off the page does not exist.
 */

export function headers() {
  return BACKOFFICE_HEADERS;
}

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const lang = langParamsSchema.safeParse(params);
  if (!lang.success || !listingReportsEnabled({ user: context.session?.user })) throw data(null, { status: 404, headers: BACKOFFICE_HEADERS });
  const staff = await requireStaff(context, request);
  const q = reportQueueQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!q.success) throw data(null, { status: 400, headers: BACKOFFICE_HEADERS });
  const list = await listReports(context.services.backoffice.db, { id: staff.id, role: staff.role }, q.data, lang.data.lang);
  return data({ status: q.data.status, page: q.data.page, ...list }, { headers: BACKOFFICE_HEADERS });
}

export default function BackofficeReports() {
  const t = useT();
  const locale = useLocale();
  const { status, page, items, total, counts } = useLoaderData<typeof loader>();
  const base = `/${locale}/backoffice/reports`;
  const pages = Math.max(1, Math.ceil(total / REPORT_PAGE_SIZE));

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold">
            <Flag aria-hidden="true" className="size-6 text-primary-text" strokeWidth={1.75} />
            {t("reports.heading")}
          </h1>
          <p className="mt-1 text-sm text-muted">{t("reports.intro")}</p>
        </div>
        <DensityToggle />
      </div>

      <nav aria-label={t("reports.tabsLabel")} className="flex flex-wrap gap-2">
        {REPORT_STATUSES.map((s) => (
          <Link key={s} to={`${base}?status=${s}`} aria-current={s === status ? "page" : undefined} className={chipClasses(s === status)}>
            {t(`reports.statuses.${s}`)} <span className="tabular-nums">{counts[s]}</span>
          </Link>
        ))}
      </nav>

      {items.length === 0 ? (
        <p className="rounded-aq-lg border border-border bg-card p-6 text-center text-muted">{t(`reports.empty.${status}`)}</p>
      ) : (
        <div className={BO_TABLE_FRAME}>
          <table className={BO_TABLE}>
            <caption className="sr-only">{t(`reports.statuses.${status}`)}</caption>
            <thead>
              <tr>
                <th scope="col" className={BO_TH}>
                  {t("reports.columns.listing")}
                </th>
                <th scope="col" className={BO_TH}>
                  {t("reports.columns.listingStatus")}
                </th>
                <th scope="col" className={BO_TH}>
                  {t("reports.columns.reason")}
                </th>
                <th scope="col" className={BO_TH}>
                  {t("reports.columns.note")}
                </th>
                <th scope="col" className={BO_TH}>
                  {t("reports.columns.reporter")}
                </th>
                <th scope="col" className={BO_TH}>
                  {t("reports.columns.reported")}
                </th>
                <th scope="col" className={BO_TH}>
                  {status === "open" ? <span className="sr-only">{t("reports.columns.action")}</span> : t(`reports.columns.outcome.${status}`)}
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((r) => (
                <ReportRow key={r.id} report={r} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pages > 1 && (
        <nav aria-label={t("reports.pagesLabel")} className="flex items-center justify-center gap-3 text-sm">
          {page > 1 && <Link to={`${base}?status=${status}&page=${page - 1}`}>{t("reports.previous")}</Link>}
          <span className="tabular-nums text-muted">
            <bdi>
              {page} / {pages}
            </bdi>
          </span>
          {page < pages && <Link to={`${base}?status=${status}&page=${page + 1}`}>{t("reports.next")}</Link>}
        </nav>
      )}
    </section>
  );
}

function ReportRow({ report: r }: { report: ReportQueueItem }) {
  const t = useT();
  const locale = useLocale();
  const revalidator = useRevalidator();
  const { density } = useBackofficeDensity();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const when = (iso: string) => new Intl.DateTimeFormat(locale === "ar" ? "ar-u-nu-latn" : "en", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

  async function resolve(outcome: "handled" | "dismissed") {
    setBusy(true);
    setFailed(false);
    try {
      const res = await fetch(`/api/v1/backoffice/reports/${r.id}/resolve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ outcome, note: note.trim() || undefined }),
      });
      if (!res.ok) throw new Error(String(res.status));
      await revalidator.revalidate();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const cell = (className?: string) => boCellClasses(density, className);
  const listingStatus = LISTING_STATUSES.find((v) => v === r.listingStatus);
  const formId = `report-${r.id}-resolve`;

  return (
    <>
      <tr className={BO_ROW}>
        <td className={cell()}>
          <Link to={`/${locale}/backoffice/listings/${r.listingId}`} className="flex max-w-72 items-baseline gap-2 font-semibold text-foreground hover:text-primary-text hover:underline">
            <span className="min-w-0 truncate" title={r.listingTitle || undefined}>
              {r.listingTitle || t("moderation.review.untitled")}
            </span>
            <span className="shrink-0 text-xs font-normal text-muted">
              <span className="sr-only">{t("detail.reference")} </span>
              <bdi className="tabular-nums">#{r.listingId}</bdi>
            </span>
          </Link>
        </td>
        <td className={cell()}>
          {listingStatus ? (
            <StatusDot pill tone={LISTING_STATUS_TONE[listingStatus]}>
              {t(`moderation.statuses.${listingStatus}`)}
            </StatusDot>
          ) : (
            <span className="text-muted">—</span>
          )}
        </td>
        <td className={cell()}>{t(`reports.reasons.${r.reason}`)}</td>
        <td className={cell("max-w-64 truncate text-muted")} title={r.note ?? undefined}>
          {r.note ? <bdi>{r.note}</bdi> : "—"}
        </td>
        <td className={cell("text-muted")}>{t(`reports.reporter.${r.reporterKind}`)}</td>
        <td className={cell("tabular-nums text-muted")}>{when(r.createdAt)}</td>
        <td className={cell(r.status === "open" ? undefined : "max-w-64 truncate text-muted")} title={r.status !== "open" ? (r.handledNote ?? undefined) : undefined}>
          {r.status === "open" ? (
            <TextButton onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls={formId}>
              {t("reports.resolve")}
            </TextButton>
          ) : (
            <>
              <span className="tabular-nums">{r.handledAt ? when(r.handledAt) : "—"}</span>
              {r.handledNote && (
                <>
                  {" · "}
                  <bdi>{r.handledNote}</bdi>
                </>
              )}
            </>
          )}
        </td>
      </tr>
      {r.status === "open" && (open || failed) && (
        <tr id={formId}>
          <td colSpan={7} className="border-b border-border bg-surface px-3 py-3">
            {open && (
              <div className="flex max-w-xl flex-col gap-2">
                {r.note && (
                  <p dir="auto" className="whitespace-pre-line text-start">
                    {r.note}
                  </p>
                )}
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-semibold">{t("reports.noteLabel")}</span>
                  <textarea rows={2} maxLength={REPORT_NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} className={inputClasses(false, "py-2", "area")} />
                </label>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={busy} onClick={() => void resolve("handled")}>
                    {t("reports.markHandled")}
                  </Button>
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => void resolve("dismissed")}>
                    {t("reports.dismiss")}
                  </Button>
                  <TextButton tone="muted" onClick={() => setOpen(false)}>
                    {t("reports.cancel")}
                  </TextButton>
                </div>
              </div>
            )}
            {failed && (
              <p role="alert" className="mt-2 text-sm text-error-text">
                {t("reports.failed")}
              </p>
            )}
          </td>
        </tr>
      )}
    </>
  );
}
