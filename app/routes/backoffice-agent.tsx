import { FileText, Image as ImageIcon } from "lucide-react";
import { useState } from "react";
import { data, Form, Link, useActionData, useLoaderData, useNavigation } from "react-router";
import { agentErrorText, LicenseBadge, LicenseDates } from "~/components/agents/AgentForms";
import { Card, Notice, PrimaryButton, SelectField, TextAreaField } from "~/kernel/components/backoffice/parts";
import { useLocale, useT } from "~/kernel/i18n/useT";
import { agentApproveSchema, agentIssueCodes, agentRejectSchema, agentRequestInfoSchema } from "~/shared/schemas/agents";
import { reassignSchema } from "~/shared/schemas/backoffice";
import {
  AgentError,
  approveAgentApplication,
  getAgentReview,
  reassignAgentApplication,
  rejectAgentApplication,
  requestAgentInfo,
  viewApplicationPhone,
} from "~/utils/agents.server";
import { auditContext, BACKOFFICE_HEADERS, idParam, requireStaff } from "~/kernel/utils/backoffice.server";
import { formatDay } from "~/kernel/utils/format";
import type { Route } from "./+types/backoffice-agent";

/**
 * One agent registration or licence renewal (SPEC §3, §9): staff in scope only (404 otherwise),
 * `private, no-store`. Documents open through the audited API (PDFs download); "show phone" is
 * audited. Only the assignee or the super_admin decides; approval needs the DLS licence check.
 */

export function headers() {
  return BACKOFFICE_HEADERS;
}

const notFound = () => data(null, { status: 404, headers: BACKOFFICE_HEADERS });

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const staff = await requireStaff(context, request);
  const id = idParam(params.id);
  try {
    return data({ review: await getAgentReview(context.services.backoffice.db, staff, id), role: staff.role }, { headers: BACKOFFICE_HEADERS });
  } catch (error) {
    if (error instanceof AgentError && error.code === "not_found") throw notFound();
    throw error;
  }
}

type Intent = "approve" | "reject" | "request" | "reassign" | "phone";
type ActionResult = { intent: Intent; ok: boolean; error?: string; fields?: Record<string, string>; phone?: string | null };

export async function action({ params, request, context }: Route.ActionArgs) {
  const staff = await requireStaff(context, request);
  const id = idParam(params.id);
  const { db, phoneSecrets } = context.services.backoffice;
  const deps = context.services.agents;
  const ctx = auditContext(context);
  const form = await request.formData();
  const intent = form.get("intent") as Intent | null;
  const str = (k: string) => (typeof form.get(k) === "string" ? (form.get(k) as string) : undefined);
  const reply = (body: ActionResult, status = 200) => data<ActionResult>(body, { status, headers: BACKOFFICE_HEADERS });
  try {
    switch (intent) {
      case "approve": {
        // One choice: a new office ("new") or the id of an existing office with the same licence.
        const company = str("company") ?? "new";
        const input = agentApproveSchema.safeParse({
          confirmLicenseChecked: str("confirmLicenseChecked"),
          companyMode: company === "new" ? "new" : "link",
          companyId: company === "new" ? null : company,
          note: str("note"),
        });
        if (!input.success) return reply({ intent, ok: false, fields: agentIssueCodes(input.error) }, 400);
        await approveAgentApplication(deps, staff, id, input.data, ctx);
        return reply({ intent, ok: true });
      }
      case "reject": {
        const input = agentRejectSchema.safeParse({ reason: str("reason"), note: str("note") });
        if (!input.success) return reply({ intent, ok: false, fields: agentIssueCodes(input.error) }, 400);
        await rejectAgentApplication(db, staff, id, input.data, ctx);
        return reply({ intent, ok: true });
      }
      case "request": {
        const input = agentRequestInfoSchema.safeParse({ reason: str("reason"), fields: form.getAll("fields"), note: str("note") });
        if (!input.success) return reply({ intent, ok: false, fields: agentIssueCodes(input.error) }, 400);
        await requestAgentInfo(db, staff, id, input.data, ctx);
        return reply({ intent, ok: true });
      }
      case "reassign": {
        if (staff.role !== "super_admin") return reply({ intent, ok: false, error: "forbidden" }, 403);
        const input = reassignSchema.safeParse({ supervisorId: str("supervisorId"), reason: str("reason") });
        if (!input.success) return reply({ intent, ok: false, fields: agentIssueCodes(input.error) }, 400);
        await reassignAgentApplication(db, staff, id, input.data, ctx);
        return reply({ intent, ok: true });
      }
      case "phone":
        // Shown in this response only (private, no-store); the view is audited.
        return reply({ intent, ok: true, phone: await viewApplicationPhone(db, staff, id, phoneSecrets, ctx) });
      default:
        throw data(null, { status: 400, headers: BACKOFFICE_HEADERS });
    }
  } catch (error) {
    if (error instanceof AgentError) {
      if (error.code === "not_found") throw notFound();
      return reply({ intent: intent!, ok: false, error: error.code }, ["forbidden", "own_application", "not_assignee"].includes(error.code) ? 403 : 409);
    }
    throw error;
  }
}

export default function AgentReview() {
  const t = useT();
  const locale = useLocale();
  const { review: r, role } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const navigation = useNavigation();
  const busy = navigation.state === "submitting" ? navigation.formData?.get("intent") : null;
  const lang = (ar: string | null, en: string | null) => (locale === "ar" ? ar || en : en || ar) ?? "";
  const res = (intent: Intent) => (result && result.intent === intent ? result : undefined);
  const decided = (["approve", "reject", "request"] as const).find((i) => res(i)?.ok);
  const date = (iso: string) => new Date(iso).toLocaleString(locale === "ar" ? "ar-u-nu-latn" : "en", { dateStyle: "medium", timeStyle: "short" });
  const docUrl = (docId: number) => `/api/v1/backoffice/agent-applications/${r.id}/documents/${docId}`;
  const expiredLicense = r.license.state === "expired" || r.licenseExpiresOn < new Date().toISOString().slice(0, 10);

  return (
    <article className="flex flex-col gap-5">
      <Link to={`/${locale}/backoffice/agents`} className="text-sm text-primary-text hover:underline">
        {t("agents.review.back")}
      </Link>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold">{lang(r.companyNameAr, r.companyNameEn)}</h1>
          <p className="mt-1 text-sm text-muted">
            {t("agents.review.ref", { id: r.id })} · {t(`agents.kinds.${r.kind}`)} · {t(`agents.applicantTypes.${r.applicantType}`)}
          </p>
        </div>
        <span className="rounded-full border border-border px-3 py-1 text-sm font-semibold">{t(`agents.statuses.${r.status}`)}</span>
      </header>

      {decided && <Notice tone="success">{t(`agents.review.done.${decided}`)}</Notice>}
      {res("reassign")?.ok && <Notice tone="success">{t("moderation.actions.done.reassign")}</Notice>}
      {r.blocked && !decided && <Notice>{t(`agents.review.blocked.${r.blocked}`)}</Notice>}
      {r.status === "info_requested" && r.statusReason && (
        <Notice>
          {t("agents.review.requested")} <bdi>{r.statusReason}</bdi> {r.requestedFields.length > 0 && `(${r.requestedFields.map((f) => t(`agents.fields.${f}`)).join("، ")})`}
        </Notice>
      )}
      {r.status === "rejected" && r.statusReason && (
        <Notice>
          {t("agents.review.rejectedWith")} <bdi>{r.statusReason}</bdi>
        </Notice>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-5">
          <Card title={t("agents.review.details")}>
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              <Row k={t("agents.form.companyNameAr")} v={<bdi dir="rtl">{r.companyNameAr}</bdi>} />
              <Row k={t("agents.form.companyNameEn")} v={r.companyNameEn ? <bdi dir="ltr">{r.companyNameEn}</bdi> : "—"} />
              <Row k={t("agents.form.licenseNumber")} v={<bdi dir="ltr">{r.licenseNumber}</bdi>} />
              <Row
                k={t("agents.form.licenseExpiresOn")}
                v={
                  <span className="flex flex-wrap items-center gap-2">
                    {formatDay(r.licenseExpiresOn, locale)} <LicenseBadge status={r.license} />
                  </span>
                }
              />
              <Row k={t("agents.form.crNumber")} v={r.commercialRegistrationNumber ? <bdi dir="ltr">{r.commercialRegistrationNumber}</bdi> : "—"} />
              <Row k={t("agents.form.officeArea")} v={r.officeArea.path.map((a) => lang(a.nameAr, a.nameEn)).join(" › ")} />
            </dl>
            <p className="mt-4 text-sm text-muted">{t("agents.review.dlsHint")}</p>
          </Card>

          {r.company && (
            <Card title={t("agents.review.currentLicense")}>
              <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                <Row k={t("agents.review.office")} v={lang(r.company.nameAr, r.company.nameEn)} />
                <Row k={t("agents.form.licenseNumber")} v={<bdi dir="ltr">{r.company.licenseNumber ?? "—"}</bdi>} />
                <Row k={t("agents.license.expiry")} v={<LicenseDates status={r.company.license} />} />
                <Row k={t("agents.review.state")} v={<LicenseBadge status={r.company.license} />} />
              </dl>
            </Card>
          )}

          <Card title={t("agents.documents.heading")}>
            {r.documents.length === 0 ? (
              <p className="text-sm text-muted">{t("agents.documents.none")}</p>
            ) : (
              <ul className="flex flex-col gap-2 text-sm">
                {r.documents.map((d) => (
                  <li key={d.id} className={`flex flex-wrap items-center gap-2 ${d.removedAt ? "text-muted" : ""}`}>
                    {d.contentType === "application/pdf" ? <FileText aria-hidden="true" className="size-4" /> : <ImageIcon aria-hidden="true" className="size-4" />}
                    <a href={docUrl(d.id)} target="_blank" rel="noopener noreferrer" className="font-medium text-primary-text hover:underline">
                      {t(`agents.documents.kinds.${d.kind}`)} ({d.contentType === "application/pdf" ? t("agents.documents.download") : t("agents.documents.open")})
                    </a>
                    <span className="text-xs text-muted">
                      {Math.max(1, Math.round(d.byteSize / 1024)).toLocaleString("en")} KB · {date(d.uploadedAt)}
                      {d.removedAt && ` · ${t("agents.documents.removedAt", { date: date(d.removedAt) })}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-xs text-muted">{t("agents.documents.audited")}</p>
          </Card>

          <Card title={t("moderation.review.history")}>
            <ol className="flex flex-col gap-2 text-sm">
              {r.history.map((h, i) => (
                <li key={i} className="border-s-2 border-border ps-3">
                  <p className="text-xs text-muted">
                    {date(h.at)}
                    {h.actor ? ` · ${h.actor}` : ` · ${t("moderation.review.system")}`}
                  </p>
                  <p>
                    {h.kind === "status" && t("moderation.history.status", { from: h.from ? t(`agents.statuses.${h.from}`) : "—", to: t(`agents.statuses.${h.to}`) })}
                    {h.kind === "assignment" && t("agents.history.assignment", { from: h.assigneeFrom ?? t("moderation.queue.unassigned"), to: h.assigneeTo ?? t("moderation.queue.unassigned") })}
                    {h.kind === "request" && t("agents.history.request", { fields: (h.fields ?? []).map((f) => t(`agents.fields.${f}`)).join("، ") })}
                    {h.kind === "answer" && t("agents.history.answer")}
                    {h.kind === "note" && t("moderation.history.note")}
                    {(h.reason || h.note) && (
                      <span className="block text-muted">
                        <bdi>{h.reason ?? h.note}</bdi>
                      </span>
                    )}
                  </p>
                </li>
              ))}
            </ol>
          </Card>
        </div>

        <aside className="flex flex-col gap-5">
          <Card title={t("moderation.review.people")}>
            <dl className="flex flex-col gap-2 text-sm">
              <Row k={t("agents.review.applicant")} v={`${r.applicant.name} (${t(`moderation.roles.${r.applicant.role}`)})`} />
              <Row k={t("agents.review.memberSince")} v={new Date(r.applicant.memberSince).toLocaleDateString(locale === "ar" ? "ar-u-nu-latn" : "en", { dateStyle: "medium" })} />
              <Row k={t("moderation.review.assignee")} v={r.assignee?.name ?? t("moderation.queue.unassigned")} />
            </dl>
            {r.hasContactPhone && (
              <Form method="post" className="mt-3">
                <input type="hidden" name="intent" value="phone" />
                {res("phone") ? (
                  <p className="text-sm">
                    {t("agents.review.contactPhone")}:{" "}
                    <bdi dir="ltr" className="font-semibold">
                      {res("phone")!.phone ?? "—"}
                    </bdi>
                  </p>
                ) : (
                  <button type="submit" disabled={busy === "phone"} className="rounded-lg border border-muted px-3 py-1.5 text-sm font-medium hover:bg-surface">
                    {t("agents.review.showPhone")}
                  </button>
                )}
                <p className="mt-1 text-xs text-muted">{t("moderation.review.phoneAudited")}</p>
              </Form>
            )}
          </Card>

          {!r.blocked && !decided && <Decisions review={r} result={result} busy={busy} expired={expiredLicense} />}

          {role === "super_admin" && r.assignees && (
            <Card title={t("moderation.actions.reassign")}>
              <Form method="post" className="flex flex-col gap-3" noValidate>
                <input type="hidden" name="intent" value="reassign" />
                {res("reassign") && !res("reassign")!.ok && <Notice tone="error">{agentErrorText(t, res("reassign")!.error ?? "invalid_input")}</Notice>}
                <SelectField label={t("moderation.actions.reassignTo")} name="supervisorId" defaultValue={r.assignee?.id ?? ""}>
                  <option value="">{t("moderation.actions.queueOption")}</option>
                  {r.assignees.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </SelectField>
                <TextAreaField label={t("moderation.actions.reason")} name="reason" required maxLength={500} error={agentErrorText(t, res("reassign")?.fields?.reason)} />
                <PrimaryButton busy={busy === "reassign"}>{t("moderation.actions.reassignSubmit")}</PrimaryButton>
              </Form>
            </Card>
          )}
        </aside>
      </div>
    </article>
  );
}

type Review = ReturnType<typeof useLoaderData<typeof loader>>["review"];

/** Approve (DLS check; new or linked office) / request more information / reject. Reasons are shown to the applicant; notes stay with staff. */
function Decisions({ review: r, result, busy, expired }: { review: Review; result: ActionResult | undefined; busy: unknown; expired: boolean }) {
  const t = useT();
  const locale = useLocale();
  const [mode, setMode] = useState<"approve" | "request" | "reject">("approve");
  const err = (intent: Intent) => (result && result.intent === intent && !result.ok ? result : undefined);
  const lang = (ar: string | null, en: string | null) => (locale === "ar" ? ar || en : en || ar) ?? "";
  const tabs = [
    ["approve", t("moderation.actions.approve")],
    ["request", t("agents.actions.request")],
    ["reject", t("moderation.actions.reject")],
  ] as const;
  return (
    <Card title={t("moderation.actions.heading")}>
      <div role="tablist" aria-label={t("moderation.actions.heading")} className="mb-4 grid grid-cols-3 gap-1 rounded-lg bg-surface p-1">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={mode === key}
            onClick={() => setMode(key)}
            className={`rounded-md px-2 py-1.5 text-sm font-medium ${mode === key ? "bg-card shadow-sm" : "text-muted hover:text-foreground"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {mode === "approve" && (
        <Form method="post" className="flex flex-col gap-3">
          <input type="hidden" name="intent" value="approve" />
          {err("approve") && <Notice tone="error">{agentErrorText(t, err("approve")!.error ?? "invalid_input")}</Notice>}
          {expired ? (
            <p className="text-sm text-error-text">{t("agents.actions.expiredCannotApprove")}</p>
          ) : (
            <p className="text-sm text-muted">{t(r.kind === "renewal" ? "agents.actions.approveRenewalHint" : "agents.actions.approveHint")}</p>
          )}
          {r.kind === "registration" && (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">{t("agents.actions.office")}</legend>
              <label className="flex items-start gap-2 text-sm">
                <input type="radio" name="company" value="new" defaultChecked={r.companyMatches.length === 0} className="mt-1 accent-primary" />
                {t("agents.actions.newOffice")}
              </label>
              {r.companyMatches.map((c) => (
                <label key={c.id} className="flex items-start gap-2 text-sm">
                  <input type="radio" name="company" value={c.id} defaultChecked={c.id === r.companyMatches[0]!.id} className="mt-1 accent-primary" />
                  <span>
                    {t("agents.actions.linkOffice", { name: lang(c.nameAr, c.nameEn), count: c.agents })} <LicenseBadge status={c.license} />
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          <label htmlFor="confirm-license" className="flex items-start gap-2 text-sm">
            <input id="confirm-license" type="checkbox" name="confirmLicenseChecked" className="mt-1 accent-primary" />
            <span>{t("agents.actions.confirmLicenseChecked")}</span>
          </label>
          <TextAreaField label={t("moderation.actions.note")} name="note" maxLength={1000} hint={t("moderation.actions.noteHint")} />
          <PrimaryButton busy={busy === "approve"} disabled={expired}>
            {t("agents.actions.approveSubmit")}
          </PrimaryButton>
        </Form>
      )}

      {mode === "request" && (
        <Form method="post" className="flex flex-col gap-3" noValidate>
          <input type="hidden" name="intent" value="request" />
          {err("request")?.error && <Notice tone="error">{agentErrorText(t, err("request")!.error)}</Notice>}
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1 text-sm font-medium">{t("agents.actions.fieldsLegend")}</legend>
            <div className="grid gap-1.5">
              {r.requestableFields.map((f) => (
                <label key={f} htmlFor={`req-${f}`} className="flex items-center gap-2 text-sm">
                  <input id={`req-${f}`} type="checkbox" name="fields" value={f} className="accent-primary" />
                  {t(`agents.fields.${f}`)}
                </label>
              ))}
            </div>
            {err("request")?.fields?.fields && <p className="text-sm text-error-text">{t("agents.errors.fields_required")}</p>}
          </fieldset>
          <TextAreaField
            label={t("agents.actions.message")}
            name="reason"
            required
            rows={3}
            maxLength={1000}
            hint={t("agents.actions.messageHint")}
            error={err("request")?.fields?.reason ? t("agents.errors.reason_required") : undefined}
          />
          <TextAreaField label={t("moderation.actions.note")} name="note" maxLength={1000} hint={t("moderation.actions.noteHint")} />
          <PrimaryButton busy={busy === "request"}>{t("agents.actions.requestSubmit")}</PrimaryButton>
        </Form>
      )}

      {mode === "reject" && (
        <Form method="post" className="flex flex-col gap-3" noValidate>
          <input type="hidden" name="intent" value="reject" />
          {err("reject")?.error && <Notice tone="error">{agentErrorText(t, err("reject")!.error)}</Notice>}
          <TextAreaField
            label={t("agents.actions.reasonToApplicant")}
            name="reason"
            required
            rows={3}
            maxLength={1000}
            hint={t("agents.actions.reasonHint")}
            error={err("reject")?.fields?.reason ? t("agents.errors.reason_required") : undefined}
          />
          <TextAreaField label={t("moderation.actions.note")} name="note" maxLength={1000} hint={t("moderation.actions.noteHint")} />
          <PrimaryButton busy={busy === "reject"} tone="danger">
            {t("moderation.actions.rejectSubmit")}
          </PrimaryButton>
        </Form>
      )}
    </Card>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3 border-b border-border py-1.5 sm:block sm:border-0">
      <dt className="text-muted">{k}</dt>
      <dd className="font-medium">{v}</dd>
    </div>
  );
}
