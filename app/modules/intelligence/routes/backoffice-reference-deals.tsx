import { AlertTriangle, Download, FileSpreadsheet, Flag } from "lucide-react";
import { useMemo, useState } from "react";
import { data, Link, useLoaderData, useNavigate, useRevalidator } from "react-router";
import { z } from "zod";
import { Badge, Button, Card, inputClasses, Notice, selectClasses, TextField, useLocale, useT } from "~/kernel";
import { BACKOFFICE_HEADERS, requireStaff } from "~/kernel/index.server";
import { langParamsSchema } from "~/kernel/shared";
import { BATCH_SOURCES, BATCH_STATUSES, FORM_MAX_DEALS, SHARING_TERMS_VERSION, todayInAmman } from "~/modules/intelligence/shared";
import { listBatches, listLinkableOrganizations, listOffices, referenceAreaOptions, referenceDealsEnabled } from "~/modules/intelligence/index.server";
import { AreaSelect, Field, groupAreas, referenceApi } from "../components/referenceDealsUi";
import type { Route } from "./+types/backoffice-reference-deals";

/**
 * Reference deals from partner offices (SPEC §28.9, milestone 12a): the batch list by status, the printable form and
 * Excel template downloads, and entering a new batch (pick or create the office). Supervisors see only offices in
 * their areas; the super_admin sees all. Staff only, never cached. Writes go through
 * `/api/v1/backoffice/reference-deals`.
 */

export function headers() {
  return BACKOFFICE_HEADERS;
}

const querySchema = z.object({ status: z.enum([...BATCH_STATUSES, "all"] as const).default("all"), page: z.coerce.number().int().min(1).max(100_000).default(1) });

export async function loader({ params, request, context }: Route.LoaderArgs) {
  if (!langParamsSchema.safeParse(params).success || !referenceDealsEnabled({ user: context.session?.user })) throw data(null, { status: 404, headers: BACKOFFICE_HEADERS });
  const staff = await requireStaff(context, request);
  const q = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!q.success) throw data(null, { status: 400, headers: BACKOFFICE_HEADERS });
  const { db } = context.services.backoffice;
  const actor = { id: staff.id, role: staff.role };
  const [batches, offices, organizations, areas] = await Promise.all([listBatches(db, actor, q.data), listOffices(db, actor), listLinkableOrganizations(db, actor), referenceAreaOptions(db)]);
  return data(
    {
      status: q.data.status,
      page: q.data.page,
      batches,
      offices: offices.map((o) => ({ id: o.id, nameAr: o.nameAr, nameEn: o.nameEn, areaNameAr: o.areaNameAr, areaNameEn: o.areaNameEn, sharingTermsVersion: o.sharingTermsVersion })),
      organizations,
      areas,
    },
    { headers: BACKOFFICE_HEADERS },
  );
}

const field = "flex flex-col gap-1.5 text-sm font-medium";

export default function ReferenceDeals() {
  const t = useT();
  const locale = useLocale();
  const navigate = useNavigate();
  const revalidator = useRevalidator();
  const { status, page, batches, offices, organizations, areas } = useLoaderData<typeof loader>();
  const base = `/${locale}/backoffice/reference-deals`;
  const groups = useMemo(() => groupAreas(areas, locale), [areas, locale]);
  const officeName = (o: { nameAr: string; nameEn: string | null }) => (locale === "ar" ? o.nameAr : o.nameEn || o.nameAr);
  const errorText = (code: string | undefined) => t(`referenceDeals.errors.api.${code && t(`referenceDeals.errors.api.${code}`) !== `referenceDeals.errors.api.${code}` ? code : "failed"}`);

  // Download form.
  const [dl, setDl] = useState({ officeId: "", periodFrom: "", periodTo: "", deals: "10", lang: locale as string });
  const formHref = `${base}/form.docx?${new URLSearchParams(Object.entries(dl).filter(([, v]) => v !== "")).toString()}`;

  // New batch (and, inline, a new office).
  const [batch, setBatch] = useState({ officeId: "", formNumber: "", source: "form", periodFrom: "", periodTo: "", note: "" });
  const [office, setOffice] = useState({ nameAr: "", nameEn: "", organizationId: "", officeAdminAreaId: "", contactPhone: "", sharingConsentOn: "" });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const creatingOffice = batch.officeId === "new";

  async function createOffice(): Promise<number | null> {
    const r = await referenceApi<{ office: { id: number } }>("/offices", { json: { ...office, phoneCountry: "JO" } });
    if (!r.ok) {
      setFieldErrors(Object.fromEntries(Object.entries(r.body.fields ?? {}).map(([k, v]) => [`office.${k}`, v])));
      setMessage({ tone: "error", text: errorText(r.body.error) });
      return null;
    }
    return r.body.office.id;
  }

  async function submitBatch(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    setFieldErrors({});
    try {
      let officeId: number | null = Number(batch.officeId);
      if (creatingOffice) {
        officeId = await createOffice();
        if (officeId === null) return;
        setBatch((b) => ({ ...b, officeId: String(officeId) }));
        await revalidator.revalidate();
      }
      const r = await referenceApi<{ id: number }>("/batches", { json: { ...batch, officeId } });
      if (!r.ok) {
        setFieldErrors(r.body.fields ?? {});
        setMessage({ tone: "error", text: errorText(r.body.error) });
        return;
      }
      navigate(`${base}/${r.body.id}`);
    } catch {
      setMessage({ tone: "error", text: t("referenceDeals.errors.api.failed") });
    } finally {
      setBusy(false);
    }
  }

  const err = (key: string) => (fieldErrors[key] ? t(`referenceDeals.errors.${fieldErrors[key]}`) : undefined);
  const date = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(locale === "ar" ? "ar-u-nu-latn" : "en-GB", { dateStyle: "medium" });

  return (
    <section className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-bold">{t("referenceDeals.heading")}</h1>
        <p className="mt-1 text-sm text-muted">{t("referenceDeals.intro")}</p>
      </div>

      {message && <Notice tone={message.tone}>{message.text}</Notice>}

      <Card title={t("referenceDeals.download.heading")}>
        <p className="mb-3 text-sm text-muted">{t("referenceDeals.download.help")}</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className={field}>
            {t("referenceDeals.download.office")}
            <select value={dl.officeId} onChange={(e) => setDl({ ...dl, officeId: e.target.value })} className={selectClasses("w-full")}>
              <option value="">{t("referenceDeals.download.anyOffice")}</option>
              {offices.map((o) => (
                <option key={o.id} value={o.id}>
                  {officeName(o)}
                </option>
              ))}
            </select>
          </label>
          <label className={field}>
            {t("referenceDeals.download.periodFrom")}
            <input type="date" value={dl.periodFrom} max={todayInAmman()} onChange={(e) => setDl({ ...dl, periodFrom: e.target.value })} className={inputClasses(false, "w-full")} />
          </label>
          <label className={field}>
            {t("referenceDeals.download.periodTo")}
            <input type="date" value={dl.periodTo} onChange={(e) => setDl({ ...dl, periodTo: e.target.value })} className={inputClasses(false, "w-full")} />
          </label>
          <label className={field}>
            {t("referenceDeals.download.deals")}
            <input type="number" min={1} max={FORM_MAX_DEALS} value={dl.deals} dir="ltr" onChange={(e) => setDl({ ...dl, deals: e.target.value })} className={inputClasses(false, "w-full text-start")} />
          </label>
          <label className={field}>
            {t("referenceDeals.download.lang")}
            <select value={dl.lang} onChange={(e) => setDl({ ...dl, lang: e.target.value })} className={selectClasses("w-full")}>
              <option value="ar">العربية</option>
              <option value="en">English</option>
            </select>
          </label>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {/* Plain links: each download is a fresh document (the form takes a new number). */}
          <a href={formHref} className="inline-flex min-h-11 items-center gap-2 rounded-aq-md bg-primary px-4 text-sm font-semibold text-on-primary md:min-h-9">
            <Download aria-hidden="true" className="size-4" />
            {t("referenceDeals.download.button")}
          </a>
          <a href={`${base}/template.xlsx`} className="inline-flex min-h-11 items-center gap-2 rounded-aq-md border border-input-border px-4 text-sm font-semibold md:min-h-9">
            <FileSpreadsheet aria-hidden="true" className="size-4" />
            {t("referenceDeals.download.template")}
          </a>
        </div>
      </Card>

      <Card title={t("referenceDeals.newBatch.heading")}>
        <form onSubmit={submitBatch} className="flex flex-col gap-3" noValidate>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label={t("referenceDeals.newBatch.office")} htmlFor="rb-office" error={err("officeId")}>
              <select id="rb-office" required value={batch.officeId} onChange={(e) => setBatch({ ...batch, officeId: e.target.value })} className={selectClasses("w-full")}>
                <option value="">{t("referenceDeals.newBatch.chooseOffice")}</option>
                {offices.map((o) => (
                  <option key={o.id} value={o.id}>
                    {officeName(o)} · {locale === "ar" ? o.areaNameAr : o.areaNameEn || o.areaNameAr}
                  </option>
                ))}
                <option value="new">{t("referenceDeals.newBatch.newOffice")}</option>
              </select>
            </Field>
            <TextField
              label={t("referenceDeals.newBatch.formNumber")}
              name="formNumber"
              dir="ltr"
              required
              placeholder="TX-FORM-000045"
              hint={t("referenceDeals.newBatch.formNumberHelp")}
              value={batch.formNumber}
              error={err("formNumber")}
              onChange={(e) => setBatch({ ...batch, formNumber: e.target.value })}
            />
            <Field label={t("referenceDeals.newBatch.source")} htmlFor="rb-source">
              <select id="rb-source" value={batch.source} onChange={(e) => setBatch({ ...batch, source: e.target.value })} className={selectClasses("w-full")}>
                {BATCH_SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {t(`referenceDeals.sources.${s}`)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("referenceDeals.download.periodFrom")} htmlFor="rb-from" error={err("periodFrom")}>
              <input id="rb-from" type="date" required value={batch.periodFrom} onChange={(e) => setBatch({ ...batch, periodFrom: e.target.value })} className={inputClasses(Boolean(err("periodFrom")), "w-full")} />
            </Field>
            <Field label={t("referenceDeals.download.periodTo")} htmlFor="rb-to" error={err("periodTo")}>
              <input id="rb-to" type="date" required value={batch.periodTo} onChange={(e) => setBatch({ ...batch, periodTo: e.target.value })} className={inputClasses(Boolean(err("periodTo")), "w-full")} />
            </Field>
            <TextField label={t("referenceDeals.newBatch.note")} name="note" maxLength={500} value={batch.note} onChange={(e) => setBatch({ ...batch, note: e.target.value })} />
          </div>

          {creatingOffice && (
            <fieldset className="flex flex-col gap-3 rounded-xl border border-border p-4">
              <legend className="px-1 text-base font-semibold">{t("referenceDeals.office.heading")}</legend>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <TextField label={t("referenceDeals.office.nameAr")} name="nameAr" dir="rtl" required value={office.nameAr} error={err("office.nameAr")} onChange={(e) => setOffice({ ...office, nameAr: e.target.value })} />
                <TextField label={t("referenceDeals.office.nameEn")} name="nameEn" dir="ltr" value={office.nameEn} onChange={(e) => setOffice({ ...office, nameEn: e.target.value })} />
                <Field label={t("referenceDeals.office.area")} htmlFor="ro-area" error={err("office.officeAdminAreaId")}>
                  <AreaSelect id="ro-area" name="officeAdminAreaId" required value={office.officeAdminAreaId} onChange={(v) => setOffice({ ...office, officeAdminAreaId: v })} groups={groups} placeholder={t("referenceDeals.deal.chooseArea")} />
                </Field>
                <Field label={t("referenceDeals.office.company")} htmlFor="ro-organization">
                  <select id="ro-organization" value={office.organizationId} onChange={(e) => setOffice({ ...office, organizationId: e.target.value })} className={selectClasses("w-full")}>
                    <option value="">{t("referenceDeals.office.noCompany")}</option>
                    {organizations.map((c) => (
                      <option key={c.id} value={c.id}>
                        {officeName(c)}
                      </option>
                    ))}
                  </select>
                </Field>
                <TextField label={t("referenceDeals.office.phone")} name="contactPhone" type="tel" dir="ltr" inputMode="tel" value={office.contactPhone} error={err("office.contactPhone")} onChange={(e) => setOffice({ ...office, contactPhone: e.target.value })} />
                <Field label={t("referenceDeals.office.consentOn")} htmlFor="ro-consent">
                  <input id="ro-consent" type="date" value={office.sharingConsentOn} onChange={(e) => setOffice({ ...office, sharingConsentOn: e.target.value })} className={inputClasses(false, "w-full")} />
                </Field>
              </div>
              <p className="text-xs text-muted">{t("referenceDeals.office.terms", { version: SHARING_TERMS_VERSION })}</p>
            </fieldset>
          )}
          <Button type="submit" size="sm" loading={busy} className="self-start" disabled={!batch.officeId}>
            {t("referenceDeals.newBatch.create")}
          </Button>
        </form>
      </Card>

      <section aria-labelledby="rd-batches" className="flex flex-col gap-3">
        <h2 id="rd-batches" className="text-lg font-semibold">
          {t("referenceDeals.list.heading")}
        </h2>
        <nav aria-label={t("referenceDeals.list.tabsLabel")} className="flex flex-wrap gap-2">
          {(["all", ...BATCH_STATUSES] as const).map((s) => {
            const count = s === "all" ? Object.values(batches.counts).reduce((a, b) => a + b, 0) : (batches.counts[s] ?? 0);
            return (
              <Link
                key={s}
                to={`${base}?status=${s}`}
                aria-current={s === status ? "page" : undefined}
                className={`rounded-full border px-3 py-1.5 text-sm font-medium transition-colors duration-150 ${s === status ? "border-primary bg-primary text-on-primary" : "border-muted/60 bg-background hover:border-foreground"}`}
              >
                {t(`referenceDeals.statuses.${s}`)} <span className="tabular-nums">({count.toLocaleString("en")})</span>
              </Link>
            );
          })}
        </nav>
        {batches.items.length === 0 ? (
          <p className="rounded-2xl border border-border bg-card p-6 text-center text-muted">{t("referenceDeals.list.empty")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {batches.items.map((b) => (
              <li key={b.id}>
                <Link to={`${base}/${b.id}`} className="flex flex-col gap-1 rounded-2xl border border-border bg-card p-3 text-sm hover:border-foreground">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold" dir="ltr">
                      {b.formNumber}
                    </span>
                    <span className="flex flex-wrap items-center gap-1.5">
                      {b.overdue && (
                        <Badge tone="warning" icon={AlertTriangle}>
                          {t("referenceDeals.list.overdue")}
                        </Badge>
                      )}
                      {b.flaggedCount > 0 && (
                        <Badge tone="warning" icon={Flag}>
                          {t("referenceDeals.list.flagged", { count: b.flaggedCount })}
                        </Badge>
                      )}
                      <Badge tone={b.status === "approved" ? "success" : b.status === "awaiting_approval" ? "primary" : "neutral"}>{t(`referenceDeals.statuses.${b.status}`)}</Badge>
                    </span>
                  </div>
                  <p className="text-muted">
                    {officeName({ nameAr: b.officeNameAr, nameEn: b.officeNameEn })} · {t(`referenceDeals.sources.${b.source}`)} · {date(b.periodFrom)} – {date(b.periodTo)} · {t("referenceDeals.list.deals", { count: b.dealCount })}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {batches.total > batches.pageSize && (
          <nav aria-label={t("referenceDeals.list.pages")} className="flex gap-2">
            {page > 1 && (
              <Link className="text-sm text-primary-text hover:underline" to={`${base}?status=${status}&page=${page - 1}`}>
                ‹ {page - 1}
              </Link>
            )}
            {page * batches.pageSize < batches.total && (
              <Link className="text-sm text-primary-text hover:underline" to={`${base}?status=${status}&page=${page + 1}`}>
                {page + 1} ›
              </Link>
            )}
          </nav>
        )}
      </section>
    </section>
  );
}
