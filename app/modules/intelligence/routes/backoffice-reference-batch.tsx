import { AlertTriangle, ArrowLeft, ArrowRight, Copy, FileText, Upload } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { data, Link, useLoaderData, useRevalidator } from "react-router";
import { Badge, Button, Card, inputClasses, Notice, selectClasses, TextButton, TextField, useLocale, useT } from "~/kernel";
import { BACKOFFICE_HEADERS, idParam, requireStaff } from "~/kernel/index.server";
import { langParamsSchema } from "~/kernel/shared";
import { DEAL_COLUMNS, ENTRY_VERIFICATION, REVIEW_VERIFICATION, type DealColumn } from "~/modules/intelligence/shared";
import { getBatch, referenceAreaOptions, referenceDealsEnabled, type DealView } from "~/modules/intelligence/index.server";
import { AreaSelect, Field, groupAreas, referenceApi } from "../components/referenceDealsUi";
import type { Route } from "./+types/backoffice-reference-batch";

/**
 * One reference-deal batch (SPEC §28.9): the office and period, the signed scan (private, every view audited), the
 * deals with their duplicate and outlier flags, entry one by one or from the office's Excel file (checked row by row
 * with area matching first), submit, and the approver's decision (approve all / approve some and reject others with a
 * reason each / return with a note); the super_admin's rollback. Staff in scope only; never cached.
 */

export function headers() {
  return BACKOFFICE_HEADERS;
}

export async function loader({ params, request, context }: Route.LoaderArgs) {
  if (!langParamsSchema.safeParse(params).success || !referenceDealsEnabled({ user: context.session?.user })) throw data(null, { status: 404, headers: BACKOFFICE_HEADERS });
  const staff = await requireStaff(context, request);
  const id = idParam(params.id);
  const { db, phoneSecrets } = context.services.backoffice;
  try {
    const [batch, areas] = await Promise.all([getBatch({ db, secrets: phoneSecrets }, { id: staff.id, role: staff.role }, id), referenceAreaOptions(db)]);
    return data({ batch, areas }, { headers: BACKOFFICE_HEADERS });
  } catch (error) {
    if ((error as { code?: string }).code === "not_found") throw data(null, { status: 404, headers: BACKOFFICE_HEADERS });
    throw error;
  }
}

/** The deal fields typed on the page (the area columns are one area picker). */
const ENTRY_COLUMNS = DEAL_COLUMNS.filter((c) => c.kind !== "area");
type DealForm = Record<string, string>;

const emptyForm = (): DealForm => ({ ...Object.fromEntries(ENTRY_COLUMNS.map((c) => [c.field, ""])), adminAreaId: "", verificationStatus: "unverified", paymentMethod: "unknown", buyerCategory: "unknown" });

function formFromDeal(d: DealView): DealForm {
  const v = (x: string | number | null | undefined) => (x === null || x === undefined ? "" : String(x));
  return {
    dealType: d.dealType,
    dealDate: d.dealDate,
    propertyType: d.propertyType,
    finalPrice: v(d.finalPrice),
    askingPrice: v(d.askingPrice),
    areaSqm: v(d.areaSqm),
    landAreaSqm: v(d.landAreaSqm),
    landZoning: v(d.landZoning),
    bedrooms: v(d.bedrooms),
    bathrooms: v(d.bathrooms),
    floorNumber: v(d.floorNumber),
    buildingAgeYears: v(d.buildingAgeYears),
    finishing: v(d.finishing),
    furnished: v(d.furnished),
    daysOnMarket: v(d.daysOnMarket),
    paymentMethod: d.paymentMethod,
    buyerCategory: d.buyerCategory,
    evidenceType: d.evidenceType,
    parcelVillage: d.parcel?.village ?? "",
    parcelBasin: d.parcel?.basin ?? "",
    parcelNumber: d.parcel?.parcel ?? "",
    notes: v(d.notes),
    adminAreaId: String(d.adminAreaId),
    verificationStatus: d.verificationStatus === "evidence_seen" ? "evidence_seen" : "unverified",
  };
}

interface ExcelReport {
  dryRun: boolean;
  total: number;
  valid: number;
  inserted: number;
  rows: Array<{ line: number; ok: boolean; errors: Record<string, string>; area: { nameAr: string; nameEn: string; approximate: boolean } | null; areaProblem: string | null }>;
  unmatched: Array<{ names: string; lines: number[]; reason: string }>;
}

type ReviewRow = { outcome: "approve" | "reject" | ""; reason: string; verification: string };

export default function ReferenceBatch() {
  const t = useT();
  const locale = useLocale();
  const revalidator = useRevalidator();
  const { batch, areas } = useLoaderData<typeof loader>();
  const base = `/${locale}/backoffice/reference-deals`;
  const api = `/batches/${batch.id}`;
  const groups = useMemo(() => groupAreas(areas, locale), [areas, locale]);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const errorText = (code: string | undefined) => {
    const key = `referenceDeals.errors.api.${code ?? "failed"}`;
    return t(key) === key ? t("referenceDeals.errors.api.failed") : t(key);
  };
  const fieldError = (code: string | undefined) => (code ? t(`referenceDeals.errors.${code}`) : undefined);
  const date = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(locale === "ar" ? "ar-u-nu-latn" : "en-GB", { dateStyle: "medium" });
  const money = (v: string, currency: string) => `${Number(v).toLocaleString("en", { maximumFractionDigits: 3 })} ${currency}`;
  const officeName = locale === "ar" ? batch.office.nameAr : batch.office.nameEn || batch.office.nameAr;
  const Back = locale === "ar" ? ArrowRight : ArrowLeft;

  async function run(fn: () => Promise<{ ok: boolean; body: { error?: string } }>, success: string | null): Promise<boolean> {
    setBusy(true);
    setMessage(null);
    try {
      const r = await fn();
      if (!r.ok) {
        setMessage({ tone: "error", text: errorText(r.body.error) });
        return false;
      }
      if (success) setMessage({ tone: "success", text: success });
      await revalidator.revalidate();
      return true;
    } catch {
      setMessage({ tone: "error", text: t("referenceDeals.errors.api.failed") });
      return false;
    } finally {
      setBusy(false);
    }
  }

  // ── Deal entry ──
  const [editing, setEditing] = useState<number | null>(null);
  const [form, setForm] = useState<DealForm>(emptyForm);
  const [dealErrors, setDealErrors] = useState<Record<string, string>>({});
  async function saveDeal(e: React.FormEvent) {
    e.preventDefault();
    setDealErrors({});
    const body = Object.fromEntries(Object.entries(form).filter(([, v]) => v !== ""));
    let fields: Record<string, string> = {};
    const ok = await run(async () => {
      const r = await referenceApi(editing === null ? `${api}/deals` : `${api}/deals/${editing}`, { method: editing === null ? "POST" : "PUT", json: body });
      fields = r.body.fields ?? {};
      return r;
    }, t("referenceDeals.saved"));
    setDealErrors(fields);
    if (ok) {
      setEditing(null);
      setForm(emptyForm());
    }
  }
  const control = (col: DealColumn) => {
    const id = `deal-${col.field}`;
    const value = form[col.field] ?? "";
    const set = (v: string) => setForm((f) => ({ ...f, [col.field]: v }));
    const invalid = Boolean(dealErrors[col.field]);
    const label = `${t(`referenceDeals.fields.${col.key}`)}${col.required ? " *" : ""}`;
    let input;
    if (col.kind === "enum") {
      input = (
        <select id={id} value={value} required={col.required} aria-invalid={invalid || undefined} onChange={(e) => set(e.target.value)} className={selectClasses("w-full")}>
          <option value="">—</option>
          {col.values!.map((v) => (
            <option key={v} value={v}>
              {t(`${col.labelPrefix}.${v}`)}
            </option>
          ))}
        </select>
      );
    } else if (col.kind === "date") {
      input = <input id={id} type="date" required={col.required} min={batch.periodFrom} max={batch.periodTo} value={value} aria-invalid={invalid || undefined} onChange={(e) => set(e.target.value)} className={inputClasses(invalid, "w-full")} />;
    } else if (col.kind === "text") {
      input = <input id={id} value={value} maxLength={col.field === "notes" ? 500 : 60} aria-invalid={invalid || undefined} onChange={(e) => set(e.target.value)} className={inputClasses(invalid, "w-full")} />;
    } else {
      input = <input id={id} inputMode="decimal" dir="ltr" required={col.required} value={value} aria-invalid={invalid || undefined} onChange={(e) => set(e.target.value)} className={inputClasses(invalid, "w-full text-start")} />;
    }
    return (
      <Field key={col.key} label={label} htmlFor={id} error={fieldError(dealErrors[col.field])}>
        {input}
      </Field>
    );
  };

  // ── Files ──
  const scanRef = useRef<HTMLInputElement>(null);
  const excelRef = useRef<HTMLInputElement>(null);
  const [report, setReport] = useState<ExcelReport | null>(null);
  async function uploadScan() {
    const file = scanRef.current?.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    await run(() => referenceApi(`${api}/scan`, { form: fd }), t("referenceDeals.uploaded"));
  }
  async function excel(dryRun: boolean) {
    const file = excelRef.current?.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    await run(async () => {
      const r = await referenceApi<ExcelReport>(`${api}/excel?dryRun=${dryRun ? 1 : 0}`, { form: fd });
      if (r.ok) setReport(r.body);
      return r;
    }, null);
  }

  // ── Review ──
  const pending = batch.deals.filter((d) => d.approvalStatus === "pending");
  const [review, setReview] = useState<Record<number, ReviewRow>>({});
  const reviewOf = (id: number): ReviewRow => review[id] ?? { outcome: "", reason: "", verification: "" };
  const setReviewOf = (id: number, patch: Partial<ReviewRow>) => setReview((r) => ({ ...r, [id]: { ...reviewOf(id), ...patch } }));
  const reviewComplete = pending.length > 0 && pending.every((d) => reviewOf(d.id).outcome === "approve" || (reviewOf(d.id).outcome === "reject" && reviewOf(d.id).reason.trim() !== ""));
  async function decide() {
    const decisions = pending.map((d) => {
      const r = reviewOf(d.id);
      return { id: d.id, outcome: r.outcome, ...(r.outcome === "reject" ? { reason: r.reason } : {}), ...(r.verification ? { verification: r.verification } : {}) };
    });
    await run(() => referenceApi(`${api}/decide`, { json: { decisions } }), t("referenceDeals.review.decided"));
  }
  const [returnNote, setReturnNote] = useState("");
  const [rollbackReason, setRollbackReason] = useState("");

  const sizeOf = (d: DealView) => (d.propertyType === "land" ? d.landAreaSqm : d.areaSqm);

  return (
    <section className="flex flex-col gap-5">
      <Link to={base} className="inline-flex items-center gap-1 self-start text-sm text-primary-text hover:underline">
        <Back aria-hidden="true" className="size-4" />
        {t("referenceDeals.batch.back")}
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">{t("referenceDeals.batch.title", { formNumber: batch.formNumber })}</h1>
          <p className="mt-1 text-sm text-muted">
            {officeName} · {locale === "ar" ? batch.office.areaNameAr : batch.office.areaNameEn || batch.office.areaNameAr} · {t(`referenceDeals.sources.${batch.source}`)} · {date(batch.periodFrom)} – {date(batch.periodTo)}
          </p>
        </div>
        <span className="flex flex-wrap gap-1.5">
          {batch.overdue && (
            <Badge tone="warning" icon={AlertTriangle}>
              {t("referenceDeals.list.overdue")}
            </Badge>
          )}
          <Badge tone={batch.status === "approved" ? "success" : batch.status === "awaiting_approval" ? "primary" : "neutral"}>{t(`referenceDeals.statuses.${batch.status}`)}</Badge>
        </span>
      </div>

      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {batch.status === "returned" && batch.note && <Notice>{t("referenceDeals.batch.note")}: {batch.note}</Notice>}

      <Card title={t("referenceDeals.batch.office")}>
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted">{t("referenceDeals.batch.createdBy")}</dt>
            <dd>{batch.createdByName ?? "—"}</dd>
          </div>
          {batch.submittedByName && (
            <div>
              <dt className="text-muted">{t("referenceDeals.batch.submittedBy")}</dt>
              <dd>{batch.submittedByName}</dd>
            </div>
          )}
          {batch.decidedByName && (
            <div>
              <dt className="text-muted">{t("referenceDeals.batch.decidedBy")}</dt>
              <dd>{batch.decidedByName}</dd>
            </div>
          )}
          {batch.office.phone && (
            <div>
              <dt className="text-muted">{t("referenceDeals.batch.phone")}</dt>
              <dd dir="ltr" className="text-start">
                {batch.office.phone}
              </dd>
            </div>
          )}
        </dl>
      </Card>

      <Card title={t("referenceDeals.batch.scan")}>
        <div className="flex flex-col gap-3 text-sm">
          {batch.hasScan ? (
            <a href={`/api/v1/backoffice/reference-deals${api}/scan`} target="_blank" rel="noopener" className="inline-flex items-center gap-2 self-start text-primary-text hover:underline">
              <FileText aria-hidden="true" className="size-4" />
              {t("referenceDeals.batch.viewScan")}
            </a>
          ) : (
            <p className="text-muted">{t("referenceDeals.batch.noScan")}</p>
          )}
          {batch.can.edit && (
            <div className="flex flex-col gap-2">
              <p className="text-muted">{t("referenceDeals.batch.scanHelp")}</p>
              <div className="flex flex-wrap items-center gap-2">
                <input ref={scanRef} type="file" accept="application/pdf,image/jpeg,image/png,image/webp" aria-label={t("referenceDeals.batch.uploadScan")} className="text-sm file:me-3 file:rounded-lg file:border-0 file:bg-surface file:px-3 file:py-2 file:text-foreground" />
                <Button variant="secondary" size="sm" loading={busy} onClick={() => void uploadScan()}>
                  <Upload aria-hidden="true" className="size-4" />
                  {t("referenceDeals.batch.uploadScan")}
                </Button>
              </div>
            </div>
          )}
        </div>
      </Card>

      <Card title={t("referenceDeals.deal.listHeading")}>
        {batch.deals.length === 0 ? (
          <p className="text-sm text-muted">{t("referenceDeals.deal.none")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {batch.deals.map((d) => {
              const size = sizeOf(d);
              const r = reviewOf(d.id);
              return (
                <li key={d.id} className="flex flex-col gap-1.5 rounded-xl border border-border p-3 text-sm">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <span className="font-semibold">
                      #{d.id} · {t(`referenceDeals.dealTypes.${d.dealType}`)} · {t(`propertyTypes.${d.propertyType}`)} · {locale === "ar" ? d.areaNameAr : d.areaNameEn || d.areaNameAr}
                    </span>
                    <span className="font-bold tabular-nums text-foreground" dir="ltr">
                      {money(d.finalPrice, d.currency)}
                    </span>
                  </div>
                  <p className="text-muted">
                    {date(d.dealDate)}
                    {size ? ` · ${size.toLocaleString("en")} m²` : ""}
                    {size ? ` · ${t("referenceDeals.deal.perSqm", { value: money(String(Number(d.finalPrice) / size), d.currency) })}` : ""}
                    {d.askingPrice ? ` · ${t("referenceDeals.fields.asking_price")}: ${money(d.askingPrice, d.currency)}` : ""}
                    {` · ${t(`referenceDeals.evidenceTypes.${d.evidenceType}`)}`}
                    {d.parcel ? ` · ${t("referenceDeals.deal.parcel")}: ${d.parcel.village} / ${d.parcel.basin} / ${d.parcel.parcel}` : ""}
                  </p>
                  {d.notes && <p className="text-muted">{d.notes}</p>}
                  <div className="flex flex-wrap gap-1.5">
                    <Badge tone={d.approvalStatus === "approved" ? "success" : "neutral"}>{t(`referenceDeals.approval.${d.approvalStatus}`)}</Badge>
                    <Badge>{t(`referenceDeals.verification.${d.verificationStatus}`)}</Badge>
                    {d.duplicateOf !== null && (
                      <Badge tone="warning" icon={Copy}>
                        {t("referenceDeals.deal.duplicate", { id: d.duplicateOf, form: d.duplicateFormNumber ?? "" })}
                      </Badge>
                    )}
                    {d.isOutlier && (
                      <Badge tone="warning" icon={AlertTriangle}>
                        {t("referenceDeals.deal.outlier")}
                      </Badge>
                    )}
                    {d.rolledBackAt && <Badge>{t("referenceDeals.deal.rolledBack")}</Badge>}
                  </div>
                  {d.rejectionReason && <p className="text-error-text">{t("referenceDeals.deal.rejectedBecause", { reason: d.rejectionReason })}</p>}
                  {batch.can.edit && (
                    <div className="flex gap-3">
                      <TextButton
                        onClick={() => {
                          setEditing(d.id);
                          setForm(formFromDeal(d));
                          setDealErrors({});
                        }}
                      >
                        {t("referenceDeals.deal.edit")}
                      </TextButton>
                      <TextButton tone="danger" onClick={() => void run(() => referenceApi(`${api}/deals/${d.id}`, { method: "DELETE" }), t("referenceDeals.saved"))}>
                        {t("referenceDeals.deal.remove")}
                      </TextButton>
                    </div>
                  )}
                  {batch.can.decide && d.approvalStatus === "pending" && (
                    <fieldset className="mt-1 flex flex-col gap-2 rounded-lg bg-surface p-2">
                      <legend className="sr-only">{t("referenceDeals.review.heading")}</legend>
                      <div className="flex flex-wrap items-center gap-4">
                        {(["approve", "reject"] as const).map((o) => (
                          <label key={o} className="flex items-center gap-1.5">
                            <input type="radio" name={`review-${d.id}`} checked={r.outcome === o} onChange={() => setReviewOf(d.id, { outcome: o })} />
                            {t(`referenceDeals.review.${o}`)}
                          </label>
                        ))}
                        {r.outcome === "approve" && (
                          <label className="flex items-center gap-1.5">
                            {t("referenceDeals.review.verification")}
                            <select value={r.verification} onChange={(e) => setReviewOf(d.id, { verification: e.target.value })} className={selectClasses("w-auto")}>
                              <option value="">{t("referenceDeals.review.keep")}</option>
                              {REVIEW_VERIFICATION.map((v) => (
                                <option key={v} value={v}>
                                  {t(`referenceDeals.verification.${v}`)}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                      </div>
                      {r.outcome === "reject" && <TextField label={t("referenceDeals.review.reason")} name={`reason-${d.id}`} maxLength={500} required value={r.reason} onChange={(e) => setReviewOf(d.id, { reason: e.target.value })} />}
                    </fieldset>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {batch.can.edit && (
        <Card title={editing === null ? t("referenceDeals.deal.addHeading") : t("referenceDeals.deal.editHeading", { id: editing })}>
          <form onSubmit={saveDeal} className="flex flex-col gap-3" noValidate>
            <Notice>{t("referenceDeals.deal.noPersonalData")}</Notice>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {ENTRY_COLUMNS.slice(0, 3).map(control)}
              <Field label={`${t("referenceDeals.fields.admin_area")} *`} htmlFor="deal-area" error={fieldError(dealErrors.adminAreaId)}>
                <AreaSelect id="deal-area" name="adminAreaId" required value={form.adminAreaId ?? ""} onChange={(v) => setForm((f) => ({ ...f, adminAreaId: v }))} groups={groups} placeholder={t("referenceDeals.deal.chooseArea")} invalid={Boolean(dealErrors.adminAreaId)} />
              </Field>
              {ENTRY_COLUMNS.slice(3).map(control)}
              <Field label={t("referenceDeals.fields.verification_status")} htmlFor="deal-verification">
                <select id="deal-verification" value={form.verificationStatus} onChange={(e) => setForm((f) => ({ ...f, verificationStatus: e.target.value }))} className={selectClasses("w-full")}>
                  {ENTRY_VERIFICATION.map((v) => (
                    <option key={v} value={v}>
                      {t(`referenceDeals.verification.${v}`)}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <p className="text-xs text-muted">{t("referenceDeals.deal.requiredMark")}</p>
            <div className="flex gap-3">
              <Button type="submit" size="sm" loading={busy}>
                {editing === null ? t("referenceDeals.deal.add") : t("referenceDeals.deal.save")}
              </Button>
              {editing !== null && (
                <TextButton
                  tone="muted"
                  onClick={() => {
                    setEditing(null);
                    setForm(emptyForm());
                    setDealErrors({});
                  }}
                >
                  {t("referenceDeals.deal.cancel")}
                </TextButton>
              )}
            </div>
          </form>
        </Card>
      )}

      {batch.can.edit && (
        <Card title={t("referenceDeals.excel.heading")}>
          <div className="flex flex-col gap-3 text-sm">
            <p className="text-muted">{t("referenceDeals.excel.help")}</p>
            <input
              ref={excelRef}
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              aria-label={t("referenceDeals.excel.file")}
              onChange={() => setReport(null)}
              className="text-sm file:me-3 file:rounded-lg file:border-0 file:bg-surface file:px-3 file:py-2 file:text-foreground"
            />
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" loading={busy} onClick={() => void excel(true)}>
                {t("referenceDeals.excel.check")}
              </Button>
              <Button size="sm" loading={busy} disabled={!report || report.valid === 0} onClick={() => void excel(false)}>
                {t("referenceDeals.excel.import")}
              </Button>
            </div>
            {report && (
              <div role="status" className="flex flex-col gap-2">
                <p>
                  {t("referenceDeals.excel.report", { total: report.total, valid: report.valid })}
                  {!report.dryRun && ` ${t("referenceDeals.excel.inserted", { count: report.inserted })}`}
                </p>
                {report.unmatched.length > 0 && (
                  <div>
                    <p className="font-semibold">{t("referenceDeals.excel.unmatchedHeading")}</p>
                    <ul className="list-disc ps-5 text-error-text">
                      {report.unmatched.map((u) => (
                        <li key={u.names}>
                          {t("referenceDeals.excel.unmatchedLine", { names: u.names, lines: u.lines.join(", ") })} · {t(`referenceDeals.errors.${u.reason}`)}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <ul className="flex flex-col gap-1">
                  {report.rows
                    .filter((r) => !r.ok || r.area?.approximate)
                    .slice(0, 100)
                    .map((r) => (
                      <li key={r.line} className={r.ok ? "text-muted" : "text-error-text"}>
                        {t("referenceDeals.excel.line", { line: r.line })}:{" "}
                        {Object.entries(r.errors)
                          .map(([f, code]) => `${t(`referenceDeals.fields.${DEAL_COLUMNS.find((c) => c.field === f)?.key ?? (f === "adminAreaId" ? "admin_area" : f)}`)} – ${t(`referenceDeals.errors.${code}`)}`)
                          .join(" · ")}
                        {r.area?.approximate && ` ${t("referenceDeals.excel.matched", { name: locale === "ar" ? r.area.nameAr : r.area.nameEn })} ${t("referenceDeals.excel.approximate")}`}
                      </li>
                    ))}
                </ul>
              </div>
            )}
          </div>
        </Card>
      )}

      {batch.can.edit && (
        <Card title={t("referenceDeals.submit.button")}>
          <p className="mb-3 text-sm text-muted">{t("referenceDeals.submit.help")}</p>
          <Button size="sm" loading={busy} disabled={!batch.can.submit} onClick={() => void run(() => referenceApi(`${api}/submit`, { json: {} }), t("referenceDeals.submit.done"))}>
            {t("referenceDeals.submit.button")}
          </Button>
        </Card>
      )}
      {!batch.can.edit && (batch.status === "draft" || batch.status === "returned") && <Notice>{t("referenceDeals.batch.notMine")}</Notice>}

      {batch.status === "awaiting_approval" && (
        <Card title={t("referenceDeals.review.heading")}>
          {batch.can.decide ? (
            <div className="flex flex-col gap-3 text-sm">
              <p className="text-muted">{t("referenceDeals.review.help")}</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" onClick={() => setReview(Object.fromEntries(pending.map((d) => [d.id, { ...reviewOf(d.id), outcome: "approve" as const }])))}>
                  {t("referenceDeals.review.approveAll")}
                </Button>
                <Button size="sm" loading={busy} disabled={!reviewComplete} onClick={() => void decide()}>
                  {t("referenceDeals.review.decide")}
                </Button>
              </div>
              <div className="flex flex-col gap-2 border-t border-border pt-3">
                <TextField label={t("referenceDeals.review.returnNote")} name="returnNote" maxLength={500} value={returnNote} onChange={(e) => setReturnNote(e.target.value)} />
                <Button variant="secondary" size="sm" className="self-start" loading={busy} disabled={!returnNote.trim()} onClick={() => void run(() => referenceApi(`${api}/return`, { json: { note: returnNote } }), t("referenceDeals.review.returned"))}>
                  {t("referenceDeals.review.returnButton")}
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted">{batch.decideBlock === "self_approval" ? t("referenceDeals.review.selfApproval") : t("referenceDeals.review.notApprover")}</p>
          )}
        </Card>
      )}

      {batch.can.rollback && (
        <Card title={t("referenceDeals.rollback.heading")}>
          <div className="flex flex-col gap-2 text-sm">
            <p className="text-muted">{t("referenceDeals.rollback.help")}</p>
            <TextField label={t("referenceDeals.rollback.reason")} name="rollbackReason" maxLength={500} value={rollbackReason} onChange={(e) => setRollbackReason(e.target.value)} />
            <Button variant="danger" size="sm" className="self-start" loading={busy} disabled={!rollbackReason.trim()} onClick={() => void run(() => referenceApi(`${api}/rollback`, { json: { reason: rollbackReason } }), t("referenceDeals.rollback.done"))}>
              {t("referenceDeals.rollback.button")}
            </Button>
          </div>
        </Card>
      )}

      {batch.history.length > 0 && (
        <Card title={t("referenceDeals.batch.history")}>
          <ol className="flex flex-col gap-1 text-sm">
            {batch.history.map((h, i) => (
              <li key={i} className="text-muted">
                {new Date(h.at).toLocaleString(locale === "ar" ? "ar-u-nu-latn" : "en-GB", { dateStyle: "medium", timeStyle: "short" })} · {h.from ? `${t(`referenceDeals.statuses.${h.from}`)} → ` : ""}
                {t(`referenceDeals.statuses.${h.to}`)}
                {h.reason ? ` · ${h.reason}` : ""}
              </li>
            ))}
          </ol>
        </Card>
      )}
    </section>
  );
}
