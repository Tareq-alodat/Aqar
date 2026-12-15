import { AlertTriangle } from "lucide-react";
import { useRef, useState } from "react";
import { data, Link, useLoaderData, useRevalidator } from "react-router";
import { z } from "zod";
import { Badge, Button, TextButton, TextField, useLocale, useT } from "~/kernel";
import { BACKOFFICE_HEADERS, requireStaff } from "~/kernel/index.server";
import { listSources, listStats, statusCounts } from "~/modules/intelligence/index.server";
import type { Route } from "./+types/backoffice-official-stats";

/**
 * Official market statistics (SPEC §40.15): the super_admin uploads a CSV, approves or rejects pending rows (with a
 * reason, audited), retires an active row that turned out wrong (with a reason, audited) and watches the sources' health. Staff only; nothing here is public. The writes go through
 * `/api/v1/backoffice/official-stats` (same validation as the CLI importer).
 */

export function headers() {
  return BACKOFFICE_HEADERS;
}

const STATUSES = ["pending", "active", "superseded", "rejected", "retired"] as const;
const querySchema = z.object({ status: z.enum(STATUSES).default("pending"), page: z.coerce.number().int().min(1).max(100_000).default(1) });

export async function loader({ request, context }: Route.LoaderArgs) {
  await requireStaff(context, request, "super_admin");
  const { db } = context.services.backoffice;
  const q = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!q.success) throw data(null, { status: 400, headers: BACKOFFICE_HEADERS });
  return data({ status: q.data.status, counts: await statusCounts(db), list: await listStats(db, q.data), sources: await listSources(db) }, { headers: BACKOFFICE_HEADERS });
}

interface Report { total: number; inserted: number; updated: number; unchanged: number; superseded: number; invalid: Array<{ line: number; reason: string }> }

export default function OfficialStats() {
  const t = useT();
  const locale = useLocale();
  const { status, counts, list, sources } = useLoaderData<typeof loader>();
  const revalidator = useRevalidator();
  const base = `/${locale}/backoffice/official-stats`;
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [report, setReport] = useState<{ dryRun: boolean; report: Report } | null>(null);
  // The row whose reason field is open, and for which decision (reject a pending row, retire an active one).
  const [reasonFor, setReasonFor] = useState<{ id: number; kind: "reject" | "retire" } | null>(null);
  const [reason, setReason] = useState("");
  const number = (v: string | null) => (v === null ? "" : Number(v).toLocaleString("en", { maximumFractionDigits: 6 }));
  const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(locale === "ar" ? "ar-u-nu-latn" : "en", { dateStyle: "medium" }) : t("officialStats.sources.never"));

  async function call(path: string, body?: unknown): Promise<Response> {
    return fetch(`/api/v1/backoffice/official-stats${path}`, { method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin", body: JSON.stringify(body ?? {}) });
  }

  async function upload(dryRun: boolean) {
    const file = fileRef.current?.files?.[0];
    if (!file) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await call("/import", { csv: await file.text(), dryRun });
      if (!res.ok) throw new Error(String(res.status));
      setReport((await res.json()) as { dryRun: boolean; report: Report });
      if (!dryRun) await revalidator.revalidate();
    } catch {
      setMessage(t("officialStats.failed"));
    } finally {
      setBusy(false);
    }
  }

  async function decide(id: number, kind: "approve" | "reject" | "retire") {
    setBusy(true);
    setMessage(null);
    try {
      const res = await call(`/${id}/${kind}`, kind === "approve" ? undefined : { reason });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { supersededCount?: number };
      setMessage(
        kind === "reject" ? t("officialStats.rejected") : kind === "retire" ? t("officialStats.retiredDone") : body.supersededCount ? t("officialStats.approvedSuperseded", { count: body.supersededCount }) : t("officialStats.approved"),
      );
      setReasonFor(null);
      setReason("");
      await revalidator.revalidate();
    } catch {
      setMessage(t("officialStats.failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-bold">{t("officialStats.heading")}</h1>
        <p className="mt-1 text-sm text-muted">{t("officialStats.intro")}</p>
      </div>

      {message && (
        <p role="status" className="rounded-xl border border-border bg-card p-3 text-sm">
          {message}
        </p>
      )}

      <section aria-labelledby="os-sources" className="flex flex-col gap-2">
        <h2 id="os-sources" className="text-lg font-semibold">
          {t("officialStats.sources.heading")}
        </h2>
        <ul className="grid gap-2 sm:grid-cols-2">
          {sources.map((s) => (
            <li key={s.sourceCode} className="flex flex-col gap-1 rounded-2xl border border-border bg-card p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold" dir="ltr">
                  {s.sourceCode}
                </span>
                <span className="flex items-center gap-1.5">
                  {s.stale && (
                    <Badge tone="warning" icon={AlertTriangle}>
                      {t("officialStats.sources.stale", { days: s.staleAfterDays })}
                    </Badge>
                  )}
                  <Badge>{s.status}</Badge>
                </span>
              </div>
              <p className="text-muted">
                {s.publisher} · {s.countryCode} · {s.frequency}
              </p>
              <p className="text-muted">
                {t("officialStats.sources.lastData")}: {date(s.lastDataAt)} · {t("officialStats.sources.lastChecked")}: {date(s.lastCheckedAt)}
              </p>
              {s.lastError && (
                <p className="text-error-text">
                  {t("officialStats.sources.lastError")}: {s.lastError}
                </p>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="os-upload" className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
        <h2 id="os-upload" className="text-lg font-semibold">
          {t("officialStats.upload.heading")}
        </h2>
        <p className="text-sm text-muted">{t("officialStats.upload.help")}</p>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          {t("officialStats.upload.file")}
          <input ref={fileRef} name="csv" type="file" accept=".csv,text/csv" onChange={() => setReport(null)} className="text-sm font-normal file:me-3 file:rounded-lg file:border-0 file:bg-surface file:px-3 file:py-2 file:text-foreground" />
        </label>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={busy} onClick={() => void upload(true)}>
            {t("officialStats.upload.check")}
          </Button>
          <Button disabled={busy} onClick={() => void upload(false)}>
            {t("officialStats.upload.import")}
          </Button>
        </div>
        {report && (
          <div className="text-sm" role="status">
            <p>
              {report.dryRun && `${t("officialStats.upload.dryRun")} `}
              {t("officialStats.upload.report", { ...report.report, invalid: report.report.invalid.length })}
            </p>
            {report.report.invalid.length > 0 && (
              <ul className="mt-1 list-disc ps-5 text-error-text">
                {report.report.invalid.slice(0, 50).map((i) => (
                  <li key={`${i.line}-${i.reason}`}>{t("officialStats.upload.line", { line: i.line, reason: i.reason })}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      <nav aria-label={t("officialStats.tabsLabel")} className="flex flex-wrap gap-2">
        {STATUSES.map((s) => (
          <Link
            key={s}
            to={`${base}?status=${s}`}
            aria-current={s === status ? "page" : undefined}
            className={`rounded-full border px-3 py-1.5 text-sm font-medium transition-colors duration-150 ${s === status ? "border-primary bg-primary text-on-primary" : "border-muted/60 bg-background hover:border-foreground"}`}
          >
            {t(`officialStats.statuses.${s}`)} <span className="tabular-nums">({counts[s].toLocaleString("en")})</span>
          </Link>
        ))}
      </nav>

      {list.items.length === 0 ? (
        <p className="rounded-2xl border border-border bg-card p-6 text-center text-muted">{t("officialStats.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {list.items.map((r) => (
            <li key={r.id} className="flex flex-col gap-1.5 rounded-2xl border border-border bg-card p-3 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h3 className="font-semibold">{locale === "ar" ? r.metricAr : r.metricEn}</h3>
                <span className="text-lg font-bold tabular-nums" dir="ltr">
                  {r.value === null ? "—" : number(r.value)} <span className="text-sm font-normal text-muted">{r.unit}</span>
                </span>
              </div>
              <p className="text-muted">
                {r.geography} · {r.propertyType} · {r.periodType} {r.periodStart} → {r.periodEnd}
              </p>
              <p className="flex flex-wrap items-center gap-1.5 text-muted">
                <Badge>{t(`officialStats.kinds.${r.sourceKind}`)}</Badge>
                <Badge>{r.verificationTier}</Badge>
                <a href={r.sourceUrl} rel="noreferrer noopener" target="_blank" className="underline" dir="ltr">
                  {r.sourceCode}
                </a>
              </p>
              {r.derivation === "derived" && <p className="text-muted">{t("officialStats.derived", { note: r.derivationNote ?? "" })}</p>}
              {r.statusReason && r.status !== "pending" && <p className="text-muted">{t("officialStats.statusReason", { reason: r.statusReason })}</p>}
              {reasonFor?.id === r.id ? (
                <div className="flex flex-col gap-2">
                  <TextField
                    label={t(reasonFor.kind === "reject" ? "officialStats.rejectReason" : "officialStats.retireReason")}
                    name="reason"
                    value={reason}
                    maxLength={500}
                    onChange={(e) => setReason(e.target.value)}
                  />
                  <div className="flex gap-2">
                    <Button variant="danger" size="sm" disabled={busy || !reason.trim()} onClick={() => void decide(r.id, reasonFor.kind)}>
                      {t(reasonFor.kind === "reject" ? "officialStats.rejectConfirm" : "officialStats.retireConfirm")}
                    </Button>
                    <TextButton tone="muted" onClick={() => setReasonFor(null)}>
                      {t("officialStats.cancel")}
                    </TextButton>
                  </div>
                </div>
              ) : r.status === "pending" ? (
                <div className="flex gap-2">
                  <Button size="sm" disabled={busy} onClick={() => void decide(r.id, "approve")}>
                    {t("officialStats.approve")}
                  </Button>
                  <Button variant="secondary" size="sm" disabled={busy} onClick={() => setReasonFor({ id: r.id, kind: "reject" })}>
                    {t("officialStats.reject")}
                  </Button>
                </div>
              ) : r.status === "superseded" ? (
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" disabled={busy} onClick={() => void decide(r.id, "approve")}>
                    {t("officialStats.approve")}
                  </Button>
                </div>
              ) : r.status === "active" ? (
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" disabled={busy} onClick={() => setReasonFor({ id: r.id, kind: "retire" })}>
                    {t("officialStats.retire")}
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
