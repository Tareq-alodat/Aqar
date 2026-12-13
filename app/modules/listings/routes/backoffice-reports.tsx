import { Flag } from "lucide-react";
import { useState } from "react";
import { data, Link, useLoaderData, useRevalidator } from "react-router";
import { Badge, Button, chipClasses, inputClasses, TextButton, useLocale, useT } from "~/kernel";
import { BACKOFFICE_HEADERS, requireStaff } from "~/kernel/index.server";
import { langParamsSchema } from "~/kernel/shared";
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
  if (!lang.success || !listingReportsEnabled()) throw data(null, { status: 404, headers: BACKOFFICE_HEADERS });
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
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          <Flag aria-hidden="true" className="size-6 text-primary-text" strokeWidth={1.75} />
          {t("reports.heading")}
        </h1>
        <p className="mt-1 text-sm text-muted">{t("reports.intro")}</p>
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
        <ul className="flex flex-col gap-2">
          {items.map((r) => (
            <ReportRow key={r.id} report={r} />
          ))}
        </ul>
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

  return (
    <li className="flex flex-col gap-2 rounded-aq-lg border border-border bg-card p-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <Link to={`/${locale}/backoffice/listings/${r.listingId}`} className="truncate font-semibold text-primary-text hover:underline">
            {r.listingTitle || t("moderation.review.untitled")}
          </Link>
          <span className="text-xs text-muted">
            {t("detail.reference")} <bdi className="tabular-nums">{r.listingId}</bdi> · {t(`detail.status.${r.listingStatus}`)}
          </span>
        </div>
        <Badge tone={r.status === "open" ? "warning" : r.status === "handled" ? "success" : "neutral"}>{t(`reports.reasons.${r.reason}`)}</Badge>
      </div>
      {r.note && <p className="whitespace-pre-line">{r.note}</p>}
      <p className="text-xs text-muted">
        {t(`reports.reporter.${r.reporterKind}`)} · {when(r.createdAt)}
      </p>
      {r.status !== "open" && (
        <p className="text-xs text-muted">
          {t(`reports.statuses.${r.status}`)}
          {r.handledAt && ` · ${when(r.handledAt)}`}
          {r.handledNote && ` · ${r.handledNote}`}
        </p>
      )}
      {r.status === "open" &&
        (open ? (
          <div className="flex flex-col gap-2">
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
        ) : (
          <TextButton onClick={() => setOpen(true)} className="self-start">
            {t("reports.resolve")}
          </TextButton>
        ))}
      {failed && (
        <p role="alert" className="text-error-text">
          {t("reports.failed")}
        </p>
      )}
    </li>
  );
}
