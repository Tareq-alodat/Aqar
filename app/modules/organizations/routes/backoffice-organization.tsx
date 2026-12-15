import { UserMinus, UserPlus } from "lucide-react";
import { data, Form, Link, useActionData, useLoaderData, useNavigation, useSearchParams } from "react-router";
import { LicenseBadge, LicenseDates } from "~/modules/organizations/components/AgentForms";
import { organizationErrorText } from "~/modules/organizations/components/OrganizationParts";
import { Button, Card, DateTime, inputClasses, Notice, PrimaryButton, SelectField, TextAreaField, useLocale, useT } from "~/kernel";
import { addMemberSchema, memberCandidateQuerySchema, ORGANIZATION_ERROR_STATUS, organizationIssueCodes, removeMemberSchema } from "~/modules/organizations/schemas/members";
import { addMember, getOrganization, memberCandidates, OrganizationError } from "~/modules/organizations/organizations.server";
import { removeMember } from "~/modules/organizations/organizations.server";
import { auditContext, BACKOFFICE_HEADERS, idParam, requireStaff } from "~/kernel/index.server";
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
    return data({ organization, candidates }, { headers: BACKOFFICE_HEADERS });
  } catch (error) {
    if (error instanceof OrganizationError) throw data(null, { status: ORGANIZATION_ERROR_STATUS[error.code], headers: BACKOFFICE_HEADERS });
    throw error;
  }
}

type Intent = "add" | "remove";
type ActionResult = { intent: Intent; ok: boolean; error?: string; fields?: Record<string, string>; userId?: number };

export async function action({ params, request, context }: Route.ActionArgs) {
  const staff = await requireStaff(context, request);
  const id = idParam(params.id);
  const { db } = context.services.backoffice;
  const form = Object.fromEntries(await request.formData());
  const intent = form.intent === "remove" ? "remove" : "add";
  const reply = (body: ActionResult, status = 200) => data<ActionResult>(body, { status, headers: BACKOFFICE_HEADERS });
  try {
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
  const { organization: org, candidates } = useLoaderData<typeof loader>();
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

      {result?.ok && <Notice tone="success">{t(result.intent === "add" ? "organizations.backoffice.added" : "organizations.backoffice.removed")}</Notice>}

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
