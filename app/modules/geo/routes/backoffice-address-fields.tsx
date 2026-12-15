import { data, Form, Link, useActionData, useLoaderData, useNavigation } from "react-router";
import { backofficeErrorText, Card, inputClasses, Notice, PrimaryButton, TextAreaField, useLocale, useT } from "~/kernel";
import { ADDRESS_VISIBILITIES, countryCodeParamSchema, SITE_COUNTRIES, TENURE_KINDS } from "~/kernel/shared";
import { parseAddressSettingsForm, tenureOptionsFormSchema } from "~/modules/geo/schemas/addressSettings";
import { auditContext, BACKOFFICE_HEADERS, requireStaff } from "~/kernel/index.server";
import { CountryAdminError, GeoAdminError, getAddressSettings, getTenureOptions, updateAddressSettings, updateTenureOptions } from "~/modules/geo/geoAdmin.server";
import type { Route } from "./+types/backoffice-address-fields";

export function headers() {
  return BACKOFFICE_HEADERS;
}

/**
 * Address-field settings per country (SPEC §2.3, §9; milestone 7g, super_admin only): which fields describe an exact
 * address, their order, whether required, and who sees them; and the tenure values the country offers (SPEC §4.1).
 * Saved with a reason, audited.
 */
export async function loader({ request, context, params }: Route.LoaderArgs) {
  const staff = await requireStaff(context, request, "super_admin");
  const code = countryCodeParamSchema.safeParse(params.code ?? "jo");
  if (!code.success) throw data(null, { status: 404, headers: BACKOFFICE_HEADERS });
  const db = context.services.backoffice.db;
  try {
    return data({ settings: await getAddressSettings(db, staff, code.data), tenure: await getTenureOptions(db, code.data) }, { headers: BACKOFFICE_HEADERS });
  } catch (error) {
    if (error instanceof GeoAdminError) throw data(null, { status: 404, headers: BACKOFFICE_HEADERS });
    throw error;
  }
}

type Result = { form: string; ok: boolean; error?: string; fields?: string[]; reason?: boolean };

export async function action({ request, context, params }: Route.ActionArgs) {
  const staff = await requireStaff(context, request, "super_admin");
  const code = countryCodeParamSchema.safeParse(params.code ?? "jo");
  if (!code.success) throw data(null, { status: 404, headers: BACKOFFICE_HEADERS });
  const db = context.services.backoffice.db;
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const fail = (status: number, r: Omit<Result, "form" | "ok">) => data<Result>({ form: intent, ok: false, ...r }, { status, headers: BACKOFFICE_HEADERS });
  try {
    if (intent === "fields") {
      const keys = (await getAddressSettings(db, staff, code.data)).fields.map((f) => f.key);
      const parsed = parseAddressSettingsForm(form, keys);
      if (!parsed.ok) return parsed.field === "reason" ? fail(400, { reason: true }) : fail(400, { error: "invalid_input" });
      await updateAddressSettings(db, staff, code.data, parsed.rows, parsed.reason, auditContext(context));
    } else if (intent === "tenure") {
      const parsed = tenureOptionsFormSchema.safeParse({ options: form.getAll("options"), reason: form.get("reason") ?? "" });
      if (!parsed.success) return fail(400, parsed.error.issues.some((i) => i.path[0] === "reason") ? { reason: true } : { error: "invalid_input" });
      await updateTenureOptions(db, staff, code.data, parsed.data.options, parsed.data.reason, auditContext(context));
    } else return fail(400, { error: "invalid_input" });
  } catch (error) {
    if (error instanceof GeoAdminError) return fail(error.code === "forbidden" ? 403 : error.code === "not_found" ? 404 : 409, { error: error.code, fields: error.fields });
    if (error instanceof CountryAdminError) return fail(error.code === "forbidden" ? 403 : 409, { error: error.code });
    throw error;
  }
  return data<Result>({ form: intent, ok: true }, { headers: BACKOFFICE_HEADERS });
}

export default function AddressFieldsPage() {
  const t = useT();
  const locale = useLocale();
  const { settings, tenure } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const navigation = useNavigation();
  const busy = (intent: string) => navigation.state === "submitting" && navigation.formData?.get("intent") === intent;
  const res = (intent: string) => (result?.form === intent ? result : undefined);
  const label = (f: { labelAr: string; labelEn: string }) => (locale === "ar" ? f.labelAr : f.labelEn);
  const cell = "px-3 py-2";
  return (
    <section className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-bold">{t("admin.addressFields.heading")}</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">{t("admin.addressFields.intro")}</p>
        <nav aria-label={t("admin.countryTabs")} className="mt-3 flex gap-2">
          {SITE_COUNTRIES.map((c) => (
            <Link
              key={c}
              to={`/${locale}/backoffice/address-fields/${c}`}
              aria-current={settings.code === c.toUpperCase() ? "page" : undefined}
              className={`rounded-full border px-3 py-1 text-sm ${settings.code === c.toUpperCase() ? "border-primary-text text-primary-text" : "border-border text-muted hover:text-foreground"}`}
            >
              {t(`countries.${c}`)}
            </Link>
          ))}
        </nav>
      </div>

      <Card title={t("admin.addressFields.fieldsHeading")}>
        {res("fields")?.ok && <Notice tone="success">{t("admin.saved")}</Notice>}
        {res("fields")?.error && (
          <Notice tone="error">
            {backofficeErrorText(t, res("fields")!.error)}
            {res("fields")!.fields?.length ? ` ${res("fields")!.fields!.join(", ")}` : ""}
          </Notice>
        )}
        {settings.areaLevelsLocked && <Notice>{t("admin.addressFields.levelsLocked")}</Notice>}
        <Form method="post" className="mt-3 flex flex-col gap-3" noValidate>
          <input type="hidden" name="intent" value="fields" />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border text-xs text-muted">
                <tr>
                  <th scope="col" className={`${cell} text-start font-medium`}>{t("admin.addressFields.field")}</th>
                  <th scope="col" className={`${cell} text-start font-medium`}>{t("admin.addressFields.used")}</th>
                  <th scope="col" className={`${cell} text-start font-medium`}>{t("admin.addressFields.order")}</th>
                  <th scope="col" className={`${cell} text-start font-medium`}>{t("admin.addressFields.required")}</th>
                  <th scope="col" className={`${cell} text-start font-medium`}>{t("admin.addressFields.visibility")}</th>
                  <th scope="col" className={`${cell} text-start font-medium`}>{t("admin.addressFields.zoom")}</th>
                </tr>
              </thead>
              <tbody>
                {settings.fields.map((f) => {
                  const level = f.kind === "admin_area";
                  const lockedLevel = level && settings.areaLevelsLocked;
                  const fixedVisibility = level || f.kind === "identifier";
                  return (
                    <tr key={f.key} className="border-b border-border last:border-0">
                      <th scope="row" className={`${cell} text-start font-medium`}>
                        {label(f)}
                        <div className="text-xs font-normal text-muted">{t(`admin.addressFields.kinds.${f.kind}`)}</div>
                      </th>
                      <td className={cell}>
                        {lockedLevel && <input type="hidden" name={`f.${f.key}.active`} value={f.active ? "on" : ""} />}
                        <input type="checkbox" name={lockedLevel ? undefined : `f.${f.key}.active`} defaultChecked={f.active} disabled={lockedLevel} aria-label={t("admin.addressFields.usedFor", { field: label(f) })} className="size-4" />
                      </td>
                      <td className={cell}>
                        {lockedLevel && <input type="hidden" name={`f.${f.key}.position`} value={f.position ?? 0} />}
                        <input
                          type="number"
                          min={0}
                          max={99}
                          name={lockedLevel ? undefined : `f.${f.key}.position`}
                          defaultValue={f.position ?? 0}
                          disabled={lockedLevel}
                          dir="ltr"
                          aria-label={t("admin.addressFields.orderFor", { field: label(f) })}
                          className={inputClasses(false, "w-16 text-start", "sm")}
                        />
                      </td>
                      <td className={cell}>
                        {!level && <input type="checkbox" name={`f.${f.key}.isRequired`} defaultChecked={f.isRequired} aria-label={t("admin.addressFields.requiredFor", { field: label(f) })} className="size-4" />}
                      </td>
                      <td className={cell}>
                        {fixedVisibility ? (
                          <>
                            <input type="hidden" name={`f.${f.key}.visibility`} value={f.visibility} />
                            <span className="text-xs text-muted">{t(`admin.addressFields.visibilities.${f.visibility}`)}</span>
                          </>
                        ) : (
                          <select name={`f.${f.key}.visibility`} defaultValue={f.visibility} aria-label={t("admin.addressFields.visibilityFor", { field: label(f) })} className={inputClasses(false, "w-full", "sm")}>
                            {ADDRESS_VISIBILITIES.map((v) => (
                              <option key={v} value={v}>
                                {t(`admin.addressFields.visibilities.${v}`)}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                      <td className={cell}>
                        {level && <input type="number" min={0} max={22} name={`f.${f.key}.mapMinZoom`} defaultValue={f.mapMinZoom ?? ""} dir="ltr" aria-label={t("admin.addressFields.zoomFor", { field: label(f) })} className={inputClasses(false, "w-16 text-start", "sm")} />}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted">{t("admin.addressFields.rules")}</p>
          <TextAreaField label={t("admin.reason")} name="reason" required rows={2} error={res("fields")?.reason ? t("backoffice.errors.reason_required") : undefined} />
          <PrimaryButton busy={busy("fields")}>{t("admin.save")}</PrimaryButton>
        </Form>
      </Card>

      <Card title={t("admin.tenure.heading")}>
        {res("tenure")?.ok && <Notice tone="success">{t("admin.saved")}</Notice>}
        {res("tenure")?.error && <Notice tone="error">{backofficeErrorText(t, res("tenure")!.error)}</Notice>}
        <p className="mb-3 text-sm text-muted">{t("admin.tenure.hint")}</p>
        <Form method="post" className="flex flex-col gap-3" noValidate>
          <input type="hidden" name="intent" value="tenure" />
          <fieldset className="flex flex-wrap gap-4">
            <legend className="sr-only">{t("admin.tenure.heading")}</legend>
            {TENURE_KINDS.map((k) => (
              <label key={k} className="inline-flex items-center gap-2 text-sm">
                <input type="checkbox" name="options" value={k} defaultChecked={tenure.includes(k)} className="size-4" />
                {t(`detail.tenure.${k}`)}
              </label>
            ))}
          </fieldset>
          <TextAreaField label={t("admin.reason")} name="reason" required rows={2} error={res("tenure")?.reason ? t("backoffice.errors.reason_required") : undefined} />
          <PrimaryButton busy={busy("tenure")}>{t("admin.save")}</PrimaryButton>
        </Form>
      </Card>
    </section>
  );
}
