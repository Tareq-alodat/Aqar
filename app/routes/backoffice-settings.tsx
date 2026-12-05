import { useId } from "react";
import { data, Form, useActionData, useLoaderData, useNavigation } from "react-router";
import { backofficeErrorText, Card, Notice, PrimaryButton } from "~/kernel/components/backoffice/parts";
import { useLocale, useT } from "~/kernel/i18n/useT";
import { countrySettingsSchema, issueCodes } from "~/shared/schemas/backoffice";
import { auditContext, BACKOFFICE_HEADERS, requireStaff } from "~/kernel/utils/backoffice.server";
import { listCountrySettings, SettingsError, updateCountrySettings } from "~/utils/backofficeServices.server";
import type { Route } from "./+types/backoffice-settings";

export function headers() {
  return BACKOFFICE_HEADERS;
}

/**
 * Country settings (SPEC §9, milestone 7d; super_admin only, audited): the review deadline, the licence
 * grace period, the default workload cap for new supervisors, and the DLS check thresholds. Commission
 * rules and subscription tiers join in milestone 10b; address fields and contact numbers in 7e.
 */
export async function loader({ request, context }: Route.LoaderArgs) {
  const staff = await requireStaff(context, request, "super_admin");
  return data({ countries: await listCountrySettings(context.services.backoffice.db, staff) }, { headers: BACKOFFICE_HEADERS });
}

type Result = { code: string; ok: boolean; fields?: Record<string, string>; error?: string };

export async function action({ request, context }: Route.ActionArgs) {
  const staff = await requireStaff(context, request, "super_admin");
  const form = await request.formData();
  const code = String(form.get("code") ?? "");
  const input = countrySettingsSchema.safeParse(Object.fromEntries([...form.entries()].filter(([k]) => k !== "code")));
  if (!input.success) return data<Result>({ code, ok: false, fields: issueCodes(input.error) }, { status: 400, headers: BACKOFFICE_HEADERS });
  try {
    await updateCountrySettings(context.services.backoffice.db, staff, code, input.data, auditContext(context));
  } catch (error) {
    if (error instanceof SettingsError) return data<Result>({ code, ok: false, error: error.code }, { status: error.code === "not_found" ? 404 : 403, headers: BACKOFFICE_HEADERS });
    throw error;
  }
  return data<Result>({ code, ok: true }, { headers: BACKOFFICE_HEADERS });
}

const FIELDS = [
  ["reviewDeadlineHours", "1", "720", "1"],
  ["licenseGraceDays", "0", "180", "1"],
  ["defaultMaxOpenListings", "1", "1000", "1"],
  ["dlsAreaTolerancePct", "0", "100", "0.01"],
  ["dlsPinDistanceM", "10", "5000", "1"],
] as const;

export default function Settings() {
  const t = useT();
  const locale = useLocale();
  const { countries } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const navigation = useNavigation();
  const busyCode = navigation.state === "submitting" ? navigation.formData?.get("code") : null;
  return (
    <section className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-bold">{t("settings.heading")}</h1>
        <p className="mt-1 text-sm text-muted">{t("settings.intro")}</p>
      </div>
      {countries.map((c) => {
        const res = result?.code === c.code ? result : undefined;
        return (
          <Card key={c.code} title={`${locale === "ar" ? c.nameAr : c.nameEn}${c.isActive ? "" : ` · ${t("settings.inactive")}`}`}>
            {res?.ok && <Notice tone="success">{t("settings.saved")}</Notice>}
            {res && !res.ok && <Notice tone="error">{backofficeErrorText(t, res.error ?? "invalid_input")}</Notice>}
            <Form method="post" className="grid gap-4 sm:grid-cols-2" noValidate>
              <input type="hidden" name="code" value={c.code} />
              {FIELDS.map(([key, min, max, step]) => (
                <NumberSetting key={key} name={key} label={t(`settings.fields.${key}`)} hint={t(`settings.hints.${key}`)} value={c[key]} min={min} max={max} step={step} error={res?.fields?.[key] ? backofficeErrorText(t, res.fields[key]) : undefined} />
              ))}
              <div className="sm:col-span-2">
                <PrimaryButton busy={busyCode === c.code}>{t("settings.save")}</PrimaryButton>
              </div>
            </Form>
          </Card>
        );
      })}
    </section>
  );
}

function NumberSetting({ name, label, hint, value, min, max, step, error }: { name: string; label: string; hint: string; value: number; min: string; max: string; step: string; error?: string }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <input
        id={id}
        name={name}
        type="number"
        dir="ltr"
        defaultValue={value}
        min={min}
        max={max}
        step={step}
        required
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-hint`}
        className={`w-full rounded-lg border border-muted bg-background px-3 py-2 text-start text-foreground focus:border-primary-text focus:outline-none focus:ring-1 focus:ring-primary-text ${error ? "border-error-text" : ""}`}
      />
      <p id={`${id}-hint`} className={`text-xs ${error ? "text-error-text" : "text-muted"}`}>
        {error ?? hint}
      </p>
    </div>
  );
}
