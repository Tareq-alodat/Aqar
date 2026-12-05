import { BadgeCheck, CircleAlert, Clock, FileText, Image as ImageIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Form } from "react-router";
import { Notice, PrimaryButton, SelectField } from "~/kernel/components/backoffice/parts";
import { TextField } from "~/kernel/components/ui/TextField";
import type { TFunction } from "~/kernel/i18n";
import { useLocale, useT } from "~/kernel/i18n/useT";
import { AGENT_DOCUMENT_LIMITS, type AgentDocumentKind, type AgentRequestField, type ApplicantType } from "~/kernel/shared/constants";
import type { LicenseStatus } from "~/shared/license";
import { AGENT_ERROR_CODES } from "~/shared/schemas/agents";
import { formatDay } from "~/kernel/utils/format";

/** Translated text for an agent error code (unknown codes → the generic form error). */
export function agentErrorText(t: TFunction, code: string | undefined): string | undefined {
  if (!code) return undefined;
  return t(`agents.errors.${(AGENT_ERROR_CODES as readonly string[]).includes(code) ? code : "invalid_input"}`);
}

export interface AreaGroup {
  id: number;
  nameAr: string;
  nameEn: string;
  areas: Array<{ id: number; nameAr: string; nameEn: string; level: string }>;
}

export interface DocumentItem {
  id: number;
  kind: AgentDocumentKind;
  contentType: string;
  byteSize: number;
  uploadedAt: string;
}

export interface FormResult {
  ok: boolean;
  error?: string;
  fields?: Record<string, string>;
  unchanged?: AgentRequestField[];
}

export function LicenseBadge({ status }: { status: LicenseStatus }) {
  const t = useT();
  const tone =
    status.state === "valid"
      ? "border-success/40 bg-success/10 text-foreground"
      : status.state === "expiring"
        ? "border-accent/50 bg-accent/10 text-foreground"
        : status.state === "unknown"
          ? "border-border bg-background text-muted"
          : "border-error/40 bg-error/10 text-error-text";
  const Icon = status.state === "valid" ? BadgeCheck : status.state === "expiring" ? Clock : CircleAlert;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold ${tone}`}>
      <Icon aria-hidden="true" className="size-3.5" />
      {t(`agents.license.states.${status.state}`)}
    </span>
  );
}

/** Expiry and grace dates of a licence, in words. */
export function LicenseDates({ status }: { status: LicenseStatus }) {
  const t = useT();
  const locale = useLocale();
  if (!status.expiresOn) return <span className="text-muted">{t("agents.license.noExpiry")}</span>;
  const dates = { expiresOn: formatDay(status.expiresOn, locale), graceUntil: formatDay(status.graceUntil!, locale) };
  return <span>{t(`agents.license.dates.${status.state}`, dates)}</span>;
}

function OfficeAreaSelect({ areas, defaultValue, error, requested }: { areas: AreaGroup[]; defaultValue?: number; error?: string; requested?: boolean }) {
  const t = useT();
  const locale = useLocale();
  const name = (a: { nameAr: string; nameEn: string }) => (locale === "ar" ? a.nameAr : a.nameEn || a.nameAr);
  return (
    <div className="flex flex-col gap-1">
      <SelectField label={label(t("agents.form.officeArea"), requested, t)} name="officeAreaId" defaultValue={defaultValue ?? ""} required aria-invalid={error ? true : undefined}>
        <option value="" disabled>
          {t("agents.form.chooseArea")}
        </option>
        {areas.map((g) => (
          <optgroup key={g.id} label={name(g)}>
            <option value={g.id}>{t("agents.form.wholeGovernorate", { name: name(g) })}</option>
            {g.areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.level === "city" ? name(a) : `— ${name(a)}`}
              </option>
            ))}
          </optgroup>
        ))}
      </SelectField>
      <p className="text-xs text-muted">{t("agents.form.officeAreaHint")}</p>
      {error && <p className="text-xs text-error-text">{error}</p>}
    </div>
  );
}

const label = (text: string, requested: boolean | undefined, t: TFunction) => (requested ? `${text} (${t("agents.form.requested")})` : text);

function FileInput({ kind, required, requested, hint }: { kind: AgentDocumentKind; required?: boolean; requested?: boolean; hint?: string }) {
  const t = useT();
  const id = useId();
  const max = AGENT_DOCUMENT_LIMITS[kind];
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label(t(`agents.documents.kinds.${kind}`), requested, t)}
        {required && <span className="text-error-text"> *</span>}
      </label>
      <input
        id={id}
        type="file"
        name={kind}
        multiple={max > 1}
        accept={kind === "logo" ? "image/jpeg,image/png,image/webp" : "image/jpeg,image/png,image/webp,application/pdf"}
        className="rounded-lg border border-muted bg-background px-3 py-2 text-sm file:me-3 file:rounded-md file:border-0 file:bg-surface file:px-3 file:py-1 file:text-sm"
      />
      <p className="text-xs text-muted">{hint ?? t(kind === "logo" ? "agents.documents.logoHint" : "agents.documents.fileHint", { max })}</p>
    </div>
  );
}

export function DocumentList({ documents, removable }: { documents: DocumentItem[]; removable?: boolean }) {
  const t = useT();
  const locale = useLocale();
  if (!documents.length) return <p className="text-sm text-muted">{t("agents.documents.none")}</p>;
  return (
    <ul className="flex flex-col gap-1.5 text-sm">
      {documents.map((d) => (
        <li key={d.id} className="flex flex-wrap items-center gap-2">
          {d.contentType === "application/pdf" ? <FileText aria-hidden="true" className="size-4 text-muted" /> : <ImageIcon aria-hidden="true" className="size-4 text-muted" />}
          <span className="font-medium">{t(`agents.documents.kinds.${d.kind}`)}</span>
          <span className="text-xs text-muted">
            {d.contentType === "application/pdf" ? "PDF" : t("agents.documents.image")} · {Math.max(1, Math.round(d.byteSize / 1024)).toLocaleString("en")} KB ·{" "}
            {new Date(d.uploadedAt).toLocaleDateString(locale === "ar" ? "ar-u-nu-latn" : "en", { dateStyle: "medium" })}
          </span>
          {removable && (
            <label className="ms-auto flex items-center gap-1 text-xs">
              <input type="checkbox" name="removeDocuments" value={d.id} className="accent-primary" />
              {t("agents.documents.remove")}
            </label>
          )}
        </li>
      ))}
    </ul>
  );
}

export interface RegistrationValues {
  applicantType: ApplicantType;
  companyNameAr: string;
  companyNameEn: string | null;
  licenseNumber: string;
  licenseExpiresOn: string;
  commercialRegistrationNumber: string | null;
  officeAreaId: number | null;
}

/**
 * Registration (new) or answering a request for more information (`answer`): the same fields,
 * prefilled in answer mode, with the current documents removable and the requested items marked.
 */
export function RegistrationForm({
  intent,
  areas,
  values,
  documents = [],
  requested = [],
  result,
  busy,
  phoneHint,
  applicationId,
}: {
  intent: "apply" | "answer";
  /** Answer mode: which application. */
  applicationId?: number;
  areas: AreaGroup[];
  values?: RegistrationValues;
  documents?: DocumentItem[];
  requested?: AgentRequestField[];
  result?: FormResult;
  busy: boolean;
  phoneHint?: string;
}) {
  const t = useT();
  const [type, setType] = useState<ApplicantType>(values?.applicantType ?? "company");
  const err = (k: string) => agentErrorText(t, result?.fields?.[k]);
  const req = (f: AgentRequestField) => requested.includes(f);
  return (
    <Form method="post" encType="multipart/form-data" className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="intent" value={intent} />
      {applicationId !== undefined && <input type="hidden" name="applicationId" value={applicationId} />}
      {result && !result.ok && (
        <Notice tone="error">
          {agentErrorText(t, result.error ?? "invalid_input")}
          {result.unchanged && result.unchanged.length > 0 && ` ${result.unchanged.map((f) => t(`agents.fields.${f}`)).join("، ")}`}
        </Notice>
      )}
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{label(t("agents.form.applicantType"), req("applicant_type"), t)}</legend>
        {(["company", "individual"] as const).map((k) => (
          <label key={k} className="flex items-start gap-2 text-sm">
            <input type="radio" name="applicantType" value={k} checked={type === k} onChange={() => setType(k)} className="mt-1 accent-primary" />
            <span>
              <span className="font-medium">{t(`agents.applicantTypes.${k}`)}</span>
              <span className="block text-muted">{t(`agents.applicantTypeHints.${k}`)}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label={label(t("agents.form.companyNameAr"), req("company_name"), t)} name="companyNameAr" dir="rtl" required maxLength={120} defaultValue={values?.companyNameAr} error={err("companyNameAr")} />
        <TextField label={label(t("agents.form.companyNameEn"), req("company_name"), t)} name="companyNameEn" dir="ltr" maxLength={120} defaultValue={values?.companyNameEn ?? ""} error={err("companyNameEn")} />
        <TextField
          label={label(t("agents.form.licenseNumber"), req("license_number"), t)}
          name="licenseNumber"
          dir="ltr"
          required
          maxLength={40}
          defaultValue={values?.licenseNumber}
          hint={t("agents.form.licenseNumberHint")}
          error={err("licenseNumber")}
        />
        <TextField
          label={label(t("agents.form.licenseExpiresOn"), req("license_expires_on"), t)}
          name="licenseExpiresOn"
          type="date"
          dir="ltr"
          required
          defaultValue={values?.licenseExpiresOn}
          error={err("licenseExpiresOn")}
        />
        <TextField
          label={label(t("agents.form.crNumber"), req("commercial_registration_number"), t)}
          name="commercialRegistrationNumber"
          dir="ltr"
          required={type === "company"}
          maxLength={40}
          defaultValue={values?.commercialRegistrationNumber ?? ""}
          hint={t(type === "company" ? "agents.form.crRequired" : "agents.form.crOptional")}
          error={err("commercialRegistrationNumber")}
        />
        <TextField
          label={label(t("agents.form.contactPhone"), req("contact_phone"), t)}
          name="contactPhone"
          type="tel"
          dir="ltr"
          inputMode="tel"
          required
          maxLength={32}
          hint={phoneHint ?? t("agents.form.contactPhoneHint")}
          error={err("contactPhone")}
        />
      </div>
      <OfficeAreaSelect areas={areas} defaultValue={values?.officeAreaId ?? undefined} error={err("officeAreaId")} requested={req("office_area")} />

      <fieldset className="flex flex-col gap-3 rounded-xl border border-border p-4">
        <legend className="px-1 text-sm font-semibold">{t("agents.documents.heading")}</legend>
        <p className="text-xs text-muted">{t("agents.documents.privacy")}</p>
        {documents.length > 0 && (
          <div>
            <h3 className="mb-1 text-sm font-medium">{t("agents.documents.current")}</h3>
            <DocumentList documents={documents} removable={intent === "answer"} />
          </div>
        )}
        <FileInput kind="license" required={intent === "apply"} requested={req("license_document")} />
        <FileInput kind="commercial_registration" required={intent === "apply" && type === "company"} requested={req("commercial_registration_document")} />
        <FileInput kind="other" requested={req("other_documents")} />
        <FileInput kind="logo" requested={req("logo")} />
      </fieldset>
      <PrimaryButton busy={busy}>{t(intent === "apply" ? "agents.form.submit" : "agents.form.answerSubmit")}</PrimaryButton>
    </Form>
  );
}

/** A renewed office licence (or answering a request on a renewal). */
export function RenewalForm({
  intent,
  values,
  areas,
  needsArea,
  documents = [],
  requested = [],
  result,
  busy,
  applicationId,
}: {
  intent: "renew" | "answer";
  applicationId?: number;
  values: { licenseNumber: string; licenseExpiresOn?: string; commercialRegistrationNumber: string | null; officeAreaId?: number | null };
  areas: AreaGroup[];
  needsArea: boolean;
  documents?: DocumentItem[];
  requested?: AgentRequestField[];
  result?: FormResult;
  busy: boolean;
}) {
  const t = useT();
  const err = (k: string) => agentErrorText(t, result?.fields?.[k]);
  const req = (f: AgentRequestField) => requested.includes(f);
  return (
    <Form method="post" encType="multipart/form-data" className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="intent" value={intent} />
      {applicationId !== undefined && <input type="hidden" name="applicationId" value={applicationId} />}
      {result && !result.ok && (
        <Notice tone="error">
          {agentErrorText(t, result.error ?? "invalid_input")}
          {result.unchanged && result.unchanged.length > 0 && ` ${result.unchanged.map((f) => t(`agents.fields.${f}`)).join("، ")}`}
        </Notice>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label={label(t("agents.form.licenseNumber"), req("license_number"), t)} name="licenseNumber" dir="ltr" required maxLength={40} defaultValue={values.licenseNumber} error={err("licenseNumber")} />
        <TextField
          label={label(t("agents.form.newExpiry"), req("license_expires_on"), t)}
          name="licenseExpiresOn"
          type="date"
          dir="ltr"
          required
          defaultValue={values.licenseExpiresOn}
          error={err("licenseExpiresOn")}
        />
        <TextField
          label={label(t("agents.form.crNumber"), req("commercial_registration_number"), t)}
          name="commercialRegistrationNumber"
          dir="ltr"
          maxLength={40}
          defaultValue={values.commercialRegistrationNumber ?? ""}
          error={err("commercialRegistrationNumber")}
        />
      </div>
      {(needsArea || req("office_area")) && <OfficeAreaSelect areas={areas} defaultValue={values.officeAreaId ?? undefined} error={err("officeAreaId")} requested={req("office_area")} />}
      <fieldset className="flex flex-col gap-3 rounded-xl border border-border p-4">
        <legend className="px-1 text-sm font-semibold">{t("agents.documents.heading")}</legend>
        <p className="text-xs text-muted">{t("agents.documents.privacy")}</p>
        {documents.length > 0 && <DocumentList documents={documents} removable={intent === "answer"} />}
        <FileInput kind="license" required={intent === "renew"} requested={req("license_document")} hint={t("agents.documents.renewedHint")} />
        <FileInput kind="commercial_registration" requested={req("commercial_registration_document")} />
        <FileInput kind="other" requested={req("other_documents")} />
      </fieldset>
      <PrimaryButton busy={busy}>{t(intent === "renew" ? "agents.renewal.submit" : "agents.form.answerSubmit")}</PrimaryButton>
    </Form>
  );
}

/** submitted → under review → decision, with the current step marked. */
export function ApplicationSteps({ status }: { status: string }) {
  const t = useT();
  const steps = ["submitted", "under_review", status === "rejected" ? "rejected" : status === "info_requested" ? "info_requested" : "approved"];
  const at = status === "submitted" ? 0 : status === "under_review" ? 1 : 2;
  return (
    <ol className="flex flex-wrap items-center gap-2 text-sm" aria-label={t("agents.status.steps")}>
      {steps.map((s, i) => (
        <li key={s} aria-current={i === at ? "step" : undefined} className={`rounded-full border px-3 py-1 ${i === at ? "border-primary-text font-semibold text-primary-text" : i < at ? "border-border text-foreground" : "border-border text-muted"}`}>
          {t(`agents.statuses.${s}`)}
        </li>
      ))}
    </ol>
  );
}

export function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="rounded-2xl border border-border bg-card p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 id={id} className="text-lg font-bold">
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}
