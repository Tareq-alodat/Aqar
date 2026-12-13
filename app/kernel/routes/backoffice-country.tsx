import { CheckCircle2, CircleDashed } from "lucide-react";
import { useId } from "react";
import { data, Form, Link, useActionData, useLoaderData, useNavigation } from "react-router";
import { backofficeErrorText, Card, DateTime, inputClasses, Notice, PrimaryButton, StatusPill, TextAreaField, useLocale, useT } from "~/kernel";
import { countryActivationSchema, countryCodeParamSchema, issueCodes, LEGAL_EXTRA_KEYS, legalSettingsFormSchema, salesTaxRateFormSchema } from "~/kernel/shared";
import {
  auditContext,
  BACKOFFICE_HEADERS,
  CountryAdminError,
  countryStatusHistory,
  getLegalSettings,
  LegalSettingsError,
  legalRecordFromForm,
  legalSettingsHistory,
  listCountriesWithReadiness,
  pctToRate,
  requireStaff,
  setCountryActive,
  updateLegalSettings,
  updateSalesTaxRate,
} from "~/kernel/index.server";
import type { Route } from "./+types/backoffice-country";

export function headers() {
  return BACKOFFICE_HEADERS;
}

/**
 * One country (SPEC §2.1; milestone 7g, super_admin only): the readiness checklist the server enforces, activate /
 * deactivate with a reason, the sales-tax rate (`countries.sales_tax_rate`), and the legal settings with their history.
 * Every change needs a reason and is audited.
 */
export async function loader({ request, context, params }: Route.LoaderArgs) {
  const staff = await requireStaff(context, request, "super_admin");
  const code = countryCodeParamSchema.safeParse(params.code);
  if (!code.success) throw data(null, { status: 404, headers: BACKOFFICE_HEADERS });
  const { db } = context.services.backoffice;
  const country = (await listCountriesWithReadiness(db, staff)).find((c) => c.code === code.data);
  if (!country) throw data(null, { status: 404, headers: BACKOFFICE_HEADERS });
  return data(
    {
      country,
      legal: await getLegalSettings(db, code.data),
      extraKeys: LEGAL_EXTRA_KEYS[code.data] ?? [],
      legalHistory: await legalSettingsHistory(db, staff, code.data, 20),
      statusHistory: await countryStatusHistory(db, staff, code.data),
    },
    { headers: BACKOFFICE_HEADERS },
  );
}

type Result = { form: string; ok: boolean; error?: string; fields?: Record<string, string>; items?: string[] };

export async function action({ request, context, params }: Route.ActionArgs) {
  const staff = await requireStaff(context, request, "super_admin");
  const code = countryCodeParamSchema.safeParse(params.code);
  if (!code.success) throw data(null, { status: 404, headers: BACKOFFICE_HEADERS });
  const db = context.services.backoffice.db;
  const raw = Object.fromEntries(await request.formData()) as Record<string, string>;
  const form = String(raw.intent ?? "");
  const fail = (status: number, r: Omit<Result, "form" | "ok">) => data<Result>({ form, ok: false, ...r }, { status, headers: BACKOFFICE_HEADERS });
  try {
    if (form === "activation") {
      const input = countryActivationSchema.safeParse(raw);
      if (!input.success) return fail(400, { fields: issueCodes(input.error) });
      await setCountryActive(db, staff, code.data, input.data.active, input.data.reason, auditContext(context));
    } else if (form === "salesTax") {
      const input = salesTaxRateFormSchema.safeParse(raw);
      if (!input.success) return fail(400, { fields: issueCodes(input.error) });
      await updateSalesTaxRate(db, staff, code.data, pctToRate(input.data.salesTaxRatePct), input.data.reason, auditContext(context));
    } else if (form === "legal") {
      const input = legalSettingsFormSchema.safeParse(raw);
      if (!input.success) return fail(400, { fields: issueCodes(input.error) });
      await updateLegalSettings(db, staff, code.data, legalRecordFromForm(code.data, input.data, raw), input.data.reason, auditContext(context));
    } else {
      return fail(400, { error: "invalid_input" });
    }
  } catch (error) {
    if (error instanceof CountryAdminError) return fail(error.code === "forbidden" ? 403 : error.code === "not_found" ? 404 : 409, { error: error.code, items: error.unmet });
    if (error instanceof LegalSettingsError) return fail(error.code === "forbidden" ? 403 : error.code === "not_found" ? 404 : 409, { error: error.code, items: error.missing });
    throw error;
  }
  return data<Result>({ form, ok: true }, { headers: BACKOFFICE_HEADERS });
}

export default function CountryPage() {
  const t = useT();
  const locale = useLocale();
  const { country, legal, extraKeys, legalHistory, statusHistory } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const navigation = useNavigation();
  const busy = (form: string) => navigation.state === "submitting" && navigation.formData?.get("intent") === form;
  const res = (form: string) => (result?.form === form ? result : undefined);
  const name = locale === "ar" ? country.nameAr : country.nameEn;
  const unmet = country.readiness.filter((i) => !i.met);
  const legalItemLabel = (key: string) => (key.startsWith("extra.") ? t(`admin.legal.extra.${key.slice(6)}`) : t(`admin.legal.fields.${key}`));

  return (
    <section className="flex flex-col gap-5">
      <div>
        <Link to={`/${locale}/backoffice/countries`} className="text-sm text-primary-text hover:underline">
          {t("admin.countries.back")}
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold">{name}</h1>
          <StatusPill on={country.isActive}>{t(country.isActive ? "admin.countries.active" : "admin.countries.inactive")}</StatusPill>
        </div>
        <p className="mt-1 text-sm text-muted">
          <bdi dir="ltr">
            {country.code} · {country.currency} ({country.currencyDecimals}) · {country.phonePrefix}
          </bdi>
        </p>
      </div>

      <Card title={t("admin.countries.checklist")}>
        <p className="mb-3 text-sm text-muted">{t("admin.countries.checklistHint")}</p>
        <ol className="flex flex-col gap-2">
          {country.readiness.map((i, n) => (
            <li key={i.item} className="flex items-start gap-2 text-sm">
              {i.met ? <CheckCircle2 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" /> : <CircleDashed aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted" />}
              <div>
                <span className="font-medium">
                  {n + 1}. {t(`admin.countries.items.${i.item}`)}
                </span>
                <span className="sr-only"> ({t(i.met ? "admin.countries.met" : "admin.countries.unmet")})</span>
                {i.checks
                  .filter((c) => !c.met && c.detail)
                  .map((c) => (
                    <p key={c.key} className="text-xs text-muted">
                      {t(`admin.countries.details.${c.detail}`, { count: c.count ?? 0 })}
                    </p>
                  ))}
              </div>
            </li>
          ))}
        </ol>
      </Card>

      <Card title={t(country.isActive ? "admin.countries.deactivate" : "admin.countries.activate")}>
        {res("activation")?.ok && <Notice tone="success">{t("admin.saved")}</Notice>}
        {res("activation") && !res("activation")!.ok && (
          <Notice tone="error">
            {backofficeErrorText(t, res("activation")!.error ?? "invalid_input")}
            {res("activation")!.items?.length ? ` ${res("activation")!.items!.map((i) => t(`admin.countries.items.${i}`)).join(locale === "ar" ? "، " : ", ")}` : ""}
          </Notice>
        )}
        <p className="mb-3 text-sm text-muted">{t(country.isActive ? "admin.countries.deactivateHint" : "admin.countries.activateHint")}</p>
        {!country.isActive && unmet.length > 0 && <Notice>{t("admin.countries.notReady", { count: unmet.length })}</Notice>}
        <Form method="post" className="mt-3 flex flex-col gap-3" noValidate>
          <input type="hidden" name="intent" value="activation" />
          <input type="hidden" name="active" value={country.isActive ? "false" : "true"} />
          <TextAreaField label={t("admin.reason")} name="reason" required rows={2} error={res("activation")?.fields?.reason ? backofficeErrorText(t, res("activation")!.fields!.reason) : undefined} />
          <PrimaryButton busy={busy("activation")} tone={country.isActive ? "danger" : "primary"}>
            {t(country.isActive ? "admin.countries.deactivate" : "admin.countries.activate")}
          </PrimaryButton>
        </Form>
        {statusHistory.length > 0 && (
          <div className="mt-4">
            <h3 className="text-sm font-semibold">{t("admin.countries.statusHistory")}</h3>
            <ul className="mt-2 flex flex-col gap-1 text-sm">
              {statusHistory.map((h, i) => (
                <li key={i} className="text-muted">
                  <DateTime iso={h.at} /> · {t(`admin.countries.${h.to === "active" ? "active" : "inactive"}`)} · {h.reason}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      <Card title={t("admin.salesTax.heading")}>
        {res("salesTax")?.ok && <Notice tone="success">{t("admin.saved")}</Notice>}
        {res("salesTax") && !res("salesTax")!.ok && res("salesTax")!.error && <Notice tone="error">{backofficeErrorText(t, res("salesTax")!.error)}</Notice>}
        <p className="mb-3 text-sm text-muted">{t("admin.salesTax.hint")}</p>
        <Form method="post" className="grid gap-3 sm:grid-cols-2" noValidate>
          <input type="hidden" name="intent" value="salesTax" />
          <TextInput name="salesTaxRatePct" label={t("admin.salesTax.rate")} defaultValue={country.salesTaxRate === null ? "" : String(Math.round(country.salesTaxRate * 10000) / 100)} type="number" step="0.01" error={res("salesTax")?.fields?.salesTaxRatePct} ltr />
          <div className="sm:col-span-2">
            <TextAreaField label={t("admin.reason")} name="reason" required rows={2} error={res("salesTax")?.fields?.reason ? backofficeErrorText(t, res("salesTax")!.fields!.reason) : undefined} />
          </div>
          <PrimaryButton busy={busy("salesTax")}>{t("admin.save")}</PrimaryButton>
        </Form>
      </Card>

      <Card title={t("admin.legal.heading")}>
        {res("legal")?.ok && <Notice tone="success">{t("admin.saved")}</Notice>}
        {res("legal") && !res("legal")!.ok && res("legal")!.error && (
          <Notice tone="error">
            {backofficeErrorText(t, res("legal")!.error)}
            {res("legal")!.items?.length ? ` ${res("legal")!.items!.map(legalItemLabel).join(locale === "ar" ? "، " : ", ")}` : ""}
          </Notice>
        )}
        <p className="mb-3 text-sm text-muted">{t("admin.legal.hint")}</p>
        <Form method="post" className="grid gap-3 sm:grid-cols-2" noValidate>
          <input type="hidden" name="intent" value="legal" />
          <TextInput name="nameAr" label={t("admin.legal.fields.nameAr")} defaultValue={legal?.nameAr ?? ""} error={res("legal")?.fields?.nameAr} />
          <TextInput name="nameEn" label={t("admin.legal.fields.nameEn")} defaultValue={legal?.nameEn ?? ""} error={res("legal")?.fields?.nameEn} ltr />
          <TextInput name="commercialRegistrationNumber" label={t("admin.legal.fields.commercialRegistrationNumber")} defaultValue={legal?.commercialRegistrationNumber ?? ""} error={res("legal")?.fields?.commercialRegistrationNumber} ltr />
          <TextInput name="taxNumber" label={t("admin.legal.fields.taxNumber")} defaultValue={legal?.taxNumber ?? ""} error={res("legal")?.fields?.taxNumber} ltr />
          <TextInput name="dlsLicenseNumber" label={t("admin.legal.fields.dlsLicenseNumber")} defaultValue={legal?.dlsLicenseNumber ?? ""} error={res("legal")?.fields?.dlsLicenseNumber} ltr />
          <SelectInput
            name="salesTaxRegistered"
            label={t("admin.legal.fields.salesTaxRegistered")}
            defaultValue={legal?.salesTaxRegistered === undefined ? "" : String(legal.salesTaxRegistered)}
            options={[
              ["", t("admin.legal.notSet")],
              ["true", t("legal.salesTaxRegistered")],
              ["false", t("legal.salesTaxNotRegistered")],
            ]}
          />
          {extraKeys.map((k) => (
            <TextInput key={k} name={`extra.${k}`} label={t(`admin.legal.extra.${k}`)} defaultValue={legal?.extra?.[k] ?? ""} ltr />
          ))}
          <div className="sm:col-span-2">
            <TextAreaField label={t("admin.reason")} name="reason" required rows={2} error={res("legal")?.fields?.reason ? backofficeErrorText(t, res("legal")!.fields!.reason) : undefined} />
          </div>
          <PrimaryButton busy={busy("legal")}>{t("admin.save")}</PrimaryButton>
        </Form>
        {legalHistory.length > 0 && (
          <div className="mt-4">
            <h3 className="text-sm font-semibold">{t("admin.legal.history")}</h3>
            <ul className="mt-2 flex flex-col gap-1 text-sm text-muted">
              {legalHistory.map((h) => (
                <li key={h.id}>
                  <DateTime iso={h.changedAt} /> · {h.reason}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>
    </section>
  );
}

function TextInput({ name, label, defaultValue, error, ltr, type = "text", step }: { name: string; label: string; defaultValue: string; error?: string | undefined; ltr?: boolean; type?: string; step?: string }) {
  const t = useT();
  const id = useId();
  const message = error ? backofficeErrorText(t, error) : undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <input id={id} name={name} type={type} step={step} dir={ltr ? "ltr" : undefined} defaultValue={defaultValue} aria-invalid={message ? true : undefined} className={inputClasses(Boolean(message), "w-full text-start", "sm")} />
      {message && <p className="text-xs text-error-text">{message}</p>}
    </div>
  );
}

function SelectInput({ name, label, defaultValue, options }: { name: string; label: string; defaultValue: string; options: Array<[string, string]> }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <select id={id} name={name} defaultValue={defaultValue} className={inputClasses(false, "w-full", "sm")}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </div>
  );
}
