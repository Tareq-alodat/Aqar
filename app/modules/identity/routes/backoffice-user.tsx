import { data, Form, Link, useActionData, useLoaderData, useNavigation } from "react-router";
import { backofficeErrorText, Card, DateTime, Notice, PrimaryButton, StatusPill, TextAreaField, useLocale, useT } from "~/kernel";
import { issueCodes } from "~/kernel/shared";
import { USER_ADMIN_ERROR_STATUS, userStatusSchema } from "~/modules/identity/shared";
import { auditContext, BACKOFFICE_HEADERS, idParam, requireStaff } from "~/kernel/index.server";
import { getUserDetail, setUserStatus, UserAdminError } from "~/modules/identity/usersAdmin.server";
import type { Route } from "./+types/backoffice-user";

export function headers() {
  return BACKOFFICE_HEADERS;
}

/**
 * One account (SPEC §3, §9; milestone 7g, super_admin only): suspend or reactivate with a required reason (status
 * history + audit). Suspending ends the account's sessions. Never a super_admin or oneself; a supervisor with an
 * active profile is deactivated on the supervisors screen first (that reassigns their work).
 */
export async function loader({ request, context, params }: Route.LoaderArgs) {
  const staff = await requireStaff(context, request, "super_admin");
  try {
    return data({ user: await getUserDetail(context.services.backoffice.db, staff, idParam(params.id)), selfId: staff.id }, { headers: BACKOFFICE_HEADERS });
  } catch (error) {
    if (error instanceof UserAdminError) throw data(null, { status: USER_ADMIN_ERROR_STATUS[error.code] ?? 404, headers: BACKOFFICE_HEADERS });
    throw error;
  }
}

type Result = { ok: boolean; error?: string; fields?: Record<string, string> };

export async function action({ request, context, params }: Route.ActionArgs) {
  const staff = await requireStaff(context, request, "super_admin");
  const input = userStatusSchema.safeParse(Object.fromEntries(await request.formData()));
  if (!input.success) return data<Result>({ ok: false, fields: issueCodes(input.error) }, { status: 400, headers: BACKOFFICE_HEADERS });
  try {
    await setUserStatus(context.services.backoffice.db, staff, idParam(params.id), input.data.status, input.data.reason, auditContext(context));
  } catch (error) {
    if (error instanceof UserAdminError) return data<Result>({ ok: false, error: error.code }, { status: USER_ADMIN_ERROR_STATUS[error.code] ?? 400, headers: BACKOFFICE_HEADERS });
    throw error;
  }
  return data<Result>({ ok: true }, { headers: BACKOFFICE_HEADERS });
}

export default function UserPage() {
  const t = useT();
  const locale = useLocale();
  const { user, selfId } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const busy = useNavigation().state === "submitting";
  const suspended = user.status === "suspended";
  const blocked = !suspended && (user.id === selfId ? "cannot_suspend_self" : user.role === "super_admin" ? "cannot_suspend_super_admin" : user.activeSupervisor ? "supervisor_active" : null);
  return (
    <section className="flex flex-col gap-5">
      <div>
        <Link to={`/${locale}/backoffice/users`} className="text-sm text-primary-text hover:underline">
          {t("admin.users.back")}
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold">{user.name}</h1>
          <StatusPill on={!suspended}>{t(`admin.users.statuses.${user.status}`)}</StatusPill>
        </div>
        <p className="mt-1 text-sm text-muted">
          <bdi dir="ltr">
            #{user.id} · {user.email}
          </bdi>{" "}
          · {t(`admin.users.roles.${user.role}`)}
        </p>
      </div>
      <Card title={t(suspended ? "admin.users.reactivate" : "admin.users.suspend")}>
        {result?.ok && <Notice tone="success">{t("admin.saved")}</Notice>}
        {result && !result.ok && result.error && <Notice tone="error">{backofficeErrorText(t, result.error)}</Notice>}
        <p className="mb-3 text-sm text-muted">{t(suspended ? "admin.users.reactivateHint" : "admin.users.suspendHint")}</p>
        {blocked ? (
          <Notice>
            {backofficeErrorText(t, blocked)}{" "}
            {blocked === "supervisor_active" && (
              <Link to={`/${locale}/backoffice/supervisors/${user.id}`} className="text-primary-text underline">
                {t("admin.users.openSupervisor")}
              </Link>
            )}
          </Notice>
        ) : (
          <Form method="post" className="flex flex-col gap-3" noValidate>
            <input type="hidden" name="status" value={suspended ? "active" : "suspended"} />
            <TextAreaField label={t("admin.reason")} name="reason" required rows={2} error={result?.fields?.reason ? backofficeErrorText(t, result.fields.reason) : undefined} />
            <PrimaryButton busy={busy} tone={suspended ? "primary" : "danger"}>
              {t(suspended ? "admin.users.reactivate" : "admin.users.suspend")}
            </PrimaryButton>
          </Form>
        )}
      </Card>
      <Card title={t("admin.users.history")}>
        {user.history.length === 0 ? (
          <p className="text-sm text-muted">{t("admin.users.noHistory")}</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {user.history.map((h, i) => (
              <li key={i}>
                <DateTime iso={h.at} /> · {t(`admin.users.statuses.${h.to}`)} · {h.actorName ?? "–"} · <span className="text-muted">{h.reason}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </section>
  );
}
