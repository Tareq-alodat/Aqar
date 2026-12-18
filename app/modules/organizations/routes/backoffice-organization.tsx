import { Globe, UserMinus, UserPlus } from "lucide-react";
import { data, Form, Link, useActionData, useLoaderData, useNavigation, useSearchParams } from "react-router";
import { LicenseBadge, LicenseDates } from "~/modules/organizations/components/AgentForms";
import { organizationErrorText } from "~/modules/organizations/components/OrganizationParts";
import { Button, Card, DateTime, inputClasses, Notice, PrimaryButton, SelectField, TextAreaField, useLocale, useT } from "~/kernel";
import { addMemberSchema, memberCandidateQuerySchema, ORGANIZATION_ERROR_STATUS, organizationCountrySchema, organizationIssueCodes, removeMemberSchema } from "~/modules/organizations/schemas/members";
import { addMember, addOrganizationCountry, getOrganization, memberCandidates, organizationCountryDetail, OrganizationError, removeOrganizationCountry } from "~/modules/organizations/organizations.server";
import { removeMember } from "~/modules/organizations/organizations.server";
import { auditContext, BACKOFFICE_HEADERS, idParam, requireStaff } from "~/kernel/index.server";
import { SITE_COUNTRIES } from "~/kernel/shared";
import type { Route } from "./+types/backoffice-organization";

/**
 * One organization's members (SPEC §3.1, §9; milestone 7h): the super_admin, or a supervisor whose scope holds the
 * organization's office area (404 otherwise). Add an existing user (an active owner or agent with no membership),
 * or remove a member with a required reason and the member who takes over their listings. Members have no roles.
 */

export function headers() {
  return BACKOFFICE_HEADERS;
}

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const staff = await requireStaff(context, request);
  const id = idParam(params.id);
  const { db } = context.services.backoffice;
  const q = memberCandidateQuerySchema.safeParse({ q: new URL(request.url).searchParams.get("q") ?? undefined });
  try {
    const organization = await getOrganization(db, staff, id);
    const candidates = q.success ? await memberCandidates(db, staff, id, q.data.q) : null;
    // The office's countries (SPEC §3.1, §7): where its listings may be; only the super_admin changes them.
    const countries = await organizationCountryDetail(db, staff, id);
    return data({ organization, candidates, countries, canEditCountries: staff.role === "super_admin" }, { headers: BACKOFFICE_HEADERS });
  } catch (error) {
    if (error instanceof OrganizationError) throw data(null, { status: ORGANIZATION_ERROR_STATUS[error.code], headers: BACKOFFICE_HEADERS });
    throw error;
  }
}

type Intent = "add" | "remove" | "country_add" | "country_remove";
type ActionResult = { intent: Intent; ok: boolean; error?: string; fields?: Record<string, string>; userId?: number };

export async function action({ params, request, context }: Route.ActionArgs) {
  const staff = await requireStaff(context, request);
  const id = idParam(params.id);
  const { db } = context.services.backoffice;
  const form = Object.fromEntries(await request.formData());
  const intent: Intent = form.intent === "remove" || form.intent === "country_add" || form.intent === "country_remove" ? form.intent : "add";
  const reply = (body: ActionResult, status = 200) => data<ActionResult>(body, { status, headers: BACKOFFICE_HEADERS });
  try {
    if (intent === "country_add" || intent === "country_remove") {
      const input = organizationCountrySchema.safeParse(form);
      if (!input.success) return reply({ intent, ok: false, fields: organizationIssueCodes(input.error) }, 400);
      const fn = intent === "country_add" ? addOrganizationCountry : removeOrganizationCountry;
      await db.transaction((trx) => fn(trx, staff, id, input.data, auditContext(context)));
      return reply({ intent, ok: true });
    }
    if (intent === "add") {
      const input = addMemberSchema.safeParse(form);
      if (!input.success) return reply({ intent, ok: false, fields: organizationIssueCodes(input.error) }, 400);
      await db.transaction((trx) => addMember(trx, staff, id, input.data.userId, auditContext(context)));
      return reply({ intent, ok: true, userId: input.data.userId });
    }
    const input = removeMemberSchema.safeParse(form);
    const userId = Number(form.userId) || undefined;
    if (!input.success) return reply({ intent, ok: false, fields: organizationIssueCodes(input.error), userId }, 400);
    await removeMember(db, staff, id, input.data, auditContext(context));
    return reply({ intent, ok: true });
  } catch (error) {
    if (error instanceof OrganizationError) return reply({ intent, ok: false, error: error.code, userId: Number(form.userId) || undefined }, ORGANIZATION_ERROR_STATUS[error.code]);
    throw error;
  }
}

export default function OrganizationPage() {
  const t = useT();
  const locale = useLocale();
  const { organization: org, candidates, countries, canEditCountries } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const navigation = useNavigation();
  const busy = (intent: Intent, userId?: number) => navigation.state === "submitting" && navigation.formData?.get("intent") === intent && (userId === undefined || navigation.formData?.get("userId") === String(userId));
  const [params] = useSearchParams();
  const lang = (ar: string | null, en: string | null) => (locale === "ar" ? ar || en : en || ar) ?? "";
  const errorFor = (intent: Intent, userId?: number) => (result && !result.ok && result.intent === intent && (userId === undefined || result.userId === userId) ? result : null);

  return (
    <section className="flex flex-col gap-5">
      <div>
        <Link to={`/${locale}/backoffice/organizations`} className="text-sm text-primary-text hover:underline">
          {t("organizations.backoffice.back")}
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold">{lang(org.nameAr, org.nameEn)}</h1>
          <LicenseBadge status={org.license} />
        </div>
        <p className="mt-1 text-sm text-muted">
          {t(`organizations.kinds.${org.kind}`)} · {org.officeArea ? lang(org.officeArea.nameAr, org.officeArea.nameEn) : t("agents.queue.noArea")}
          {org.licenseNumber && (
            <>
              {" · "}
              <bdi dir="ltr">{org.licenseNumber}</bdi>
            </>
          )}
        </p>
        <p className="mt-1 text-sm">
          <LicenseDates status={org.license} />
        </p>
      </div>

      {result?.ok && (result.intent === "add" || result.intent === "remove") && (
        <Notice tone="success">{t(result.intent === "add" ? "organizations.backoffice.added" : "organizations.backoffice.removed")}</Notice>
      )}

      <OrganizationCountriesCard countries={countries} canEdit={canEditCountries} result={result ?? null} busy={busy} />

      <Card title={t("organizations.backoffice.membersHeading", { count: org.members.length })}>
        <p className="mb-3 text-sm text-muted">
          {t("organizations.backoffice.equalRights")} {org.seatLimit === null ? t("organizations.seats.unlimited") : t("organizations.seats.limit", { used: org.members.length, limit: org.seatLimit })}
        </p>
        {org.members.length === 0 ? (
          <Notice>{t("organizations.backoffice.dormant")}</Notice>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {org.members.map((m) => {
              const others = org.members.filter((o) => o.userId !== m.userId);
              const failed = errorFor("remove", m.userId);
              return (
                <li key={m.userId} className="flex flex-col gap-2 py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div>
                      <p className="font-medium">{m.name}</p>
                      <p className="text-sm text-muted">
                        <bdi dir="ltr">{m.email}</bdi> · {t("organizations.joined")} <DateTime iso={m.joinedAt} />
                        {m.addedBy && ` · ${t("organizations.backoffice.addedBy", { name: m.addedBy })}`}
                      </p>
                    </div>
                  </div>
                  <details className="rounded-aq-md border border-border p-3" open={failed ? true : undefined}>
                    <summary className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-error-text">
                      <UserMinus aria-hidden="true" className="size-4" />
                      {t("organizations.backoffice.remove", { name: m.name })}
                    </summary>
                    <Form method="post" className="mt-3 flex flex-col gap-3" noValidate>
                      <input type="hidden" name="intent" value="remove" />
                      <input type="hidden" name="userId" value={m.userId} />
                      {failed?.error && <Notice tone="error">{organizationErrorText(t, failed.error)}</Notice>}
                      <TextAreaField label={t("organizations.backoffice.reason")} hint={t("organizations.backoffice.reasonHint")} name="reason" required rows={2} error={failed?.fields?.reason ? organizationErrorText(t, failed.fields.reason) : undefined} />
                      {others.length > 0 ? (
                        <SelectField label={t("organizations.backoffice.reassignTo")} name="reassignTo" defaultValue={String(others[0]!.userId)}>
                          {others.map((o) => (
                            <option key={o.userId} value={o.userId}>
                              {o.name}
                            </option>
                          ))}
                        </SelectField>
                      ) : (
                        <p className="text-sm text-muted">{t("organizations.backoffice.lastMember")}</p>
                      )}
                      <PrimaryButton tone="danger" busy={busy("remove", m.userId)}>
                        {t("organizations.backoffice.removeSubmit")}
                      </PrimaryButton>
                    </Form>
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card title={t("organizations.backoffice.addHeading")}>
        <p className="mb-3 text-sm text-muted">{t("organizations.backoffice.addHint")}</p>
        <Form method="get" role="search" className="flex flex-wrap items-end gap-3">
          <label className="flex min-w-60 flex-1 flex-col gap-1.5 text-sm font-medium">
            {t("organizations.backoffice.findUser")}
            <input name="q" type="search" required defaultValue={params.get("q") ?? ""} placeholder={t("organizations.backoffice.findUserHint")} className={inputClasses(false, "w-full", "sm")} />
          </label>
          <Button type="submit" size="sm" variant="secondary">
            {t("organizations.backoffice.searchSubmit")}
          </Button>
        </Form>
        {errorFor("add") && (
          <div className="mt-3">
            <Notice tone="error">{organizationErrorText(t, errorFor("add")!.error ?? Object.values(errorFor("add")!.fields ?? {})[0])}</Notice>
          </div>
        )}
        {candidates &&
          (candidates.length === 0 ? (
            <p className="mt-3 text-sm text-muted">{t("organizations.backoffice.noUsers")}</p>
          ) : (
            <ul className="mt-3 flex flex-col divide-y divide-border">
              {candidates.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div>
                    <p className="font-medium">{c.name}</p>
                    <p className="text-sm text-muted">
                      <bdi dir="ltr">
                        #{c.id} · {c.email}
                      </bdi>{" "}
                      · {t(`admin.users.roles.${c.role}`)}
                    </p>
                  </div>
                  {c.state === "eligible" ? (
                    <Form method="post">
                      <input type="hidden" name="intent" value="add" />
                      <input type="hidden" name="userId" value={c.id} />
                      <PrimaryButton busy={busy("add", c.id)}>
                        <UserPlus aria-hidden="true" className="size-4" />
                        {t("organizations.backoffice.addSubmit")}
                      </PrimaryButton>
                    </Form>
                  ) : (
                    <span className="text-sm text-muted">{t(`organizations.backoffice.candidate.${c.state}`)}</span>
                  )}
                </li>
              ))}
            </ul>
          ))}
      </Card>

      {org.formerMembers.length > 0 && (
        <Card title={t("organizations.backoffice.formerHeading")}>
          <ul className="flex flex-col gap-1 text-sm">
            {org.formerMembers.map((f, i) => (
              <li key={i}>
                {f.name} · <DateTime iso={f.removedAt} /> · {f.removedBy ?? "–"} · <span className="text-muted">{f.reason}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </section>
  );
}

/**
 * The office's countries (SPEC §3.1, §7; owner decisions 2026-12-18): its office area's country plus the ones the
 * super_admin approved. Members of an office with one country are never asked; with several they pick one of
 * these for each listing. Adding or withdrawing one needs a reason and is audited.
 */
function OrganizationCountriesCard({
  countries,
  canEdit,
  result,
  busy,
}: {
  countries: { office: string | null; extra: Array<{ code: string; reason: string; addedAt: string; addedBy: string | null }> };
  canEdit: boolean;
  result: { intent: Intent; ok: boolean; error?: string; fields?: Record<string, string> } | null;
  busy: (intent: Intent) => boolean;
}) {
  const t = useT();
  const name = (code: string) => t(`countries.${code.toLowerCase()}`);
  const all = [...(countries.office ? [countries.office] : []), ...countries.extra.map((c) => c.code)];
  const addable = SITE_COUNTRIES.filter((s) => !all.includes(s.toUpperCase()));
  const failed = result && !result.ok && (result.intent === "country_add" || result.intent === "country_remove") ? result : null;
  const failedText = failed ? organizationErrorText(t, failed.error ?? Object.values(failed.fields ?? {})[0]) : null;
  return (
    <Card title={t("organizations.countries.heading")}>
      <p className="mb-3 text-sm text-muted">{t("organizations.countries.hint")}</p>
      {result?.ok && (result.intent === "country_add" || result.intent === "country_remove") && (
        <div className="mb-3">
          <Notice tone="success">{t(result.intent === "country_add" ? "organizations.countries.added" : "organizations.countries.removed")}</Notice>
        </div>
      )}
      {failedText && (
        <div className="mb-3">
          <Notice tone="error">{failedText}</Notice>
        </div>
      )}
      {all.length === 0 ? (
        <Notice tone="error">{t("organizations.countries.none")}</Notice>
      ) : (
        <ul className="flex flex-col divide-y divide-border" data-organization-countries>
          {countries.office && (
            <li className="flex items-center gap-2 py-2">
              <Globe aria-hidden="true" className="size-4 text-muted" />
              <span className="font-medium">{name(countries.office)}</span>
              <span className="text-sm text-muted">{t("organizations.countries.fromOffice")}</span>
            </li>
          )}
          {countries.extra.map((c) => (
            <li key={c.code} className="flex flex-col gap-2 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <Globe aria-hidden="true" className="size-4 text-muted" />
                <span className="font-medium">{name(c.code)}</span>
                <span className="text-sm text-muted">
                  <DateTime iso={c.addedAt} />
                  {c.addedBy && ` · ${c.addedBy}`} · {c.reason}
                </span>
              </div>
              {canEdit && (
                <Form method="post" className="flex flex-wrap items-end gap-2" noValidate>
                  <input type="hidden" name="intent" value="country_remove" />
                  <input type="hidden" name="country" value={c.code.toLowerCase()} />
                  <label className="flex min-w-60 flex-1 flex-col gap-1 text-sm">
                    {t("organizations.backoffice.reason")}
                    <input name="reason" required className={inputClasses(false, "w-full", "sm")} />
                  </label>
                  <PrimaryButton tone="danger" busy={busy("country_remove")}>
                    {t("organizations.countries.remove")}
                  </PrimaryButton>
                </Form>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && addable.length > 0 && (
        <Form method="post" className="mt-4 flex flex-col gap-3 border-t border-border pt-4" noValidate>
          <input type="hidden" name="intent" value="country_add" />
          <SelectField label={t("organizations.countries.add")} name="country" defaultValue={addable[0]}>
            {addable.map((s) => (
              <option key={s} value={s}>
                {t(`countries.${s}`)}
              </option>
            ))}
          </SelectField>
          <TextAreaField label={t("organizations.backoffice.reason")} hint={t("organizations.countries.reasonHint")} name="reason" required rows={2} />
          <PrimaryButton busy={busy("country_add")}>{t("organizations.countries.addSubmit")}</PrimaryButton>
        </Form>
      )}
    </Card>
  );
}
