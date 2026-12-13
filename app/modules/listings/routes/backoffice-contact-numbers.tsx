import { useId } from "react";
import { data, Form, Link, useActionData, useLoaderData, useNavigation } from "react-router";
import { backofficeErrorText, Card, inputClasses, Notice, PrimaryButton, StatusPill, useLocale, useT } from "~/kernel";
import { countryCodeParamSchema, issueCodes, SITE_COUNTRIES } from "~/kernel/shared";
import { contactNumberFormSchema } from "~/modules/listings/schemas/contactNumbers";
import { auditContext, BACKOFFICE_HEADERS, requireStaff } from "~/kernel/index.server";
import { ContactNumberError, createContactNumber, getAreaTree, listContactNumbers, updateContactNumber, type ContactNumberView } from "~/modules/listings/contactNumbers.server";
import type { Route } from "./+types/backoffice-contact-numbers";

export function headers() {
  return BACKOFFICE_HEADERS;
}

/**
 * Contact numbers (SPEC §8, §9; milestone 7g, super_admin only): the public fallback numbers used when a listing has
 * no active assigned supervisor — per listing, area, country, or the global default. Add, edit, switch off; never
 * deleted. Every change needs a reason and is audited (the number itself as "[changed]").
 */
export async function loader({ request, context, params }: Route.LoaderArgs) {
  const staff = await requireStaff(context, request, "super_admin");
  const code = countryCodeParamSchema.safeParse(params.code ?? "jo");
  if (!code.success) throw data(null, { status: 404, headers: BACKOFFICE_HEADERS });
  const locale = new URL(request.url).pathname.startsWith("/en") ? "en" : "ar";
  const db = context.services.backoffice.db;
  const tree = await getAreaTree(db, code.data);
  return data(
    {
      code: code.data,
      numbers: await listContactNumbers(db, staff, code.data, locale),
      areas: tree.areas.map((a) => ({ id: a.id, parentId: a.parentId, name: locale === "ar" ? a.nameAr : a.nameEn })),
    },
    { headers: BACKOFFICE_HEADERS },
  );
}

type Result = { id: number | null; ok: boolean; error?: string; fields?: Record<string, string> };

export async function action({ request, context, params }: Route.ActionArgs) {
  const staff = await requireStaff(context, request, "super_admin");
  const code = countryCodeParamSchema.safeParse(params.code ?? "jo");
  if (!code.success) throw data(null, { status: 404, headers: BACKOFFICE_HEADERS });
  const raw = Object.fromEntries(await request.formData());
  const rowId = raw.id ? Number(raw.id) : null;
  const input = contactNumberFormSchema.safeParse(raw);
  if (!input.success) return data<Result>({ id: rowId, ok: false, fields: issueCodes(input.error) }, { status: 400, headers: BACKOFFICE_HEADERS });
  const { id, reason, ...rest } = input.data;
  const db = context.services.backoffice.db;
  try {
    if (id === null) await createContactNumber(db, staff, code.data, rest, reason, auditContext(context));
    else await updateContactNumber(db, staff, code.data, id, rest, reason, auditContext(context));
  } catch (error) {
    if (error instanceof ContactNumberError) return data<Result>({ id, ok: false, error: error.code }, { status: error.code === "not_found" ? 404 : error.code === "forbidden" ? 403 : 400, headers: BACKOFFICE_HEADERS });
    throw error;
  }
  return data<Result>({ id, ok: true }, { headers: BACKOFFICE_HEADERS });
}

export default function ContactNumbersPage() {
  const t = useT();
  const locale = useLocale();
  const { code, numbers, areas } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  return (
    <section className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-bold">{t("admin.contactNumbers.heading")}</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">{t("admin.contactNumbers.intro")}</p>
        <nav aria-label={t("admin.countryTabs")} className="mt-3 flex flex-wrap gap-2">
          {SITE_COUNTRIES.map((c) => (
            <Link key={c} to={`/${locale}/backoffice/contact-numbers/${c}`} aria-current={code === c.toUpperCase() ? "page" : undefined} className={`rounded-full border px-3 py-1 text-sm ${code === c.toUpperCase() ? "border-primary-text text-primary-text" : "border-border text-muted hover:text-foreground"}`}>
              {t(`countries.${c}`)}
            </Link>
          ))}
        </nav>
      </div>
      {numbers.length === 0 && <p className="rounded-2xl border border-border bg-card p-5 text-sm text-muted">{t("admin.contactNumbers.empty")}</p>}
      {numbers.map((n) => (
        <Card key={n.id} title={`${t(`admin.contactNumbers.scopes.${n.scope}`)}${n.areaName ? ` · ${n.areaName}` : ""}${n.propertyId ? ` · #${n.propertyId}` : ""}`}>
          <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            <bdi dir="ltr" className="font-semibold">{n.phone}</bdi>
            {n.whatsapp && <span className="text-xs text-muted">{t("admin.contactNumbers.whatsapp")}</span>}
            <StatusPill on={n.isActive}>{t(n.isActive ? "admin.contactNumbers.active" : "admin.contactNumbers.inactive")}</StatusPill>
          </div>
          <NumberForm areas={areas} number={n} result={result?.id === n.id ? result : undefined} />
        </Card>
      ))}
      <Card title={t("admin.contactNumbers.add")}>
        <NumberForm areas={areas} result={result && result.id === null ? result : undefined} />
      </Card>
    </section>
  );
}

function NumberForm({ areas, number, result }: { areas: Array<{ id: number; parentId: number | null; name: string }>; number?: ContactNumberView; result?: Result | undefined }) {
  const t = useT();
  const id = useId();
  const navigation = useNavigation();
  const busy = navigation.state === "submitting" && String(navigation.formData?.get("id") ?? "") === String(number?.id ?? "");
  const err = (f: string) => (result?.fields?.[f] ? backofficeErrorText(t, result.fields[f]) : undefined);
  const label = "flex flex-col gap-1.5 text-sm font-medium";
  return (
    <Form method="post" className="grid gap-3 sm:grid-cols-2" noValidate>
      {result?.ok && <div className="sm:col-span-2"><Notice tone="success">{t("admin.saved")}</Notice></div>}
      {result?.error && <div className="sm:col-span-2"><Notice tone="error">{backofficeErrorText(t, result.error)}</Notice></div>}
      <input type="hidden" name="id" value={number?.id ?? ""} />
      <label className={label}>
        {t("admin.contactNumbers.phone")}
        <input name="phone" dir="ltr" defaultValue={number?.phone ?? ""} className={inputClasses(Boolean(err("phone")), "w-full text-start", "sm")} />
        {err("phone") && <span className="text-xs text-error-text">{err("phone")}</span>}
      </label>
      <label className={label}>
        {t("admin.contactNumbers.label")}
        <input name="label" defaultValue={number?.label ?? ""} className={inputClasses(false, "w-full", "sm")} />
      </label>
      <label className={label}>
        {t("admin.contactNumbers.scope")}
        <select name="scope" defaultValue={number?.scope ?? "country"} className={inputClasses(false, "w-full", "sm")}>
          {(["global", "country", "admin_area", "property"] as const).map((s) => (
            <option key={s} value={s}>
              {t(`admin.contactNumbers.scopes.${s}`)}
            </option>
          ))}
        </select>
      </label>
      <label className={label}>
        {t("admin.contactNumbers.area")}
        <select name="adminAreaId" defaultValue={number?.adminAreaId ?? ""} className={inputClasses(Boolean(err("adminAreaId")), "w-full", "sm")}>
          <option value="">–</option>
          {areas.map((a) => (
            <option key={a.id} value={a.id}>
              {a.parentId ? `— ${a.name}` : a.name}
            </option>
          ))}
        </select>
      </label>
      <label className={label}>
        {t("admin.contactNumbers.listing")}
        <input name="propertyId" inputMode="numeric" dir="ltr" defaultValue={number?.propertyId ?? ""} className={inputClasses(false, "w-full text-start", "sm")} />
      </label>
      <div className="flex items-end gap-4 text-sm">
        <label className="inline-flex items-center gap-2">
          <input type="checkbox" name="whatsapp" defaultChecked={number?.whatsapp ?? false} className="size-4" />
          {t("admin.contactNumbers.whatsapp")}
        </label>
        <label className="inline-flex items-center gap-2">
          <input type="hidden" name="isActive" value="false" />
          <input type="checkbox" name="isActive" defaultChecked={number?.isActive ?? true} className="size-4" />
          {t("admin.contactNumbers.active")}
        </label>
      </div>
      <label htmlFor={`${id}-reason`} className={`${label} sm:col-span-2`}>
        {t("admin.reason")}
        <textarea id={`${id}-reason`} name="reason" rows={2} className={inputClasses(Boolean(err("reason")), "w-full", "sm")} />
        {err("reason") && <span className="text-xs text-error-text">{err("reason")}</span>}
      </label>
      <PrimaryButton busy={busy}>{t(number ? "admin.save" : "admin.contactNumbers.add")}</PrimaryButton>
    </Form>
  );
}
