import { data, Form, Link, useLoaderData, useSearchParams } from "react-router";
import { Button, DateTime, inputClasses, StatusPill, useLocale, useT } from "~/kernel";
import { ROLES, USER_STATUSES } from "~/kernel/shared";
import { userSearchSchema } from "~/modules/identity/shared";
import { BACKOFFICE_HEADERS, requireStaff } from "~/kernel/index.server";
import { searchUsers } from "~/modules/identity/usersAdmin.server";
import type { Route } from "./+types/backoffice-users";

export function headers() {
  return BACKOFFICE_HEADERS;
}

/** Users (SPEC §9, milestone 7g; super_admin only): find an account by id, name, email or phone. */
export async function loader({ request, context }: Route.LoaderArgs) {
  const staff = await requireStaff(context, request, "super_admin");
  const q = userSearchSchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!q.success) throw data(null, { status: 400, headers: BACKOFFICE_HEADERS });
  const { db, phoneSecrets } = context.services.backoffice;
  return data(await searchUsers(db, staff, q.data, phoneSecrets), { headers: BACKOFFICE_HEADERS });
}

export default function UsersPage() {
  const t = useT();
  const locale = useLocale();
  const { users, page, hasMore } = useLoaderData<typeof loader>();
  const [params] = useSearchParams();
  const pageLink = (p: number) => {
    const next = new URLSearchParams(params);
    next.set("page", String(p));
    return `?${next.toString()}`;
  };
  const field = "flex flex-col gap-1.5 text-sm font-medium";
  return (
    <section className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold">{t("admin.users.heading")}</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">{t("admin.users.intro")}</p>
      </div>
      <Form method="get" role="search" className="grid gap-3 rounded-2xl border border-border bg-card p-4 sm:grid-cols-4">
        <label className={`${field} sm:col-span-2`}>
          {t("admin.users.search")}
          <input name="q" type="search" defaultValue={params.get("q") ?? ""} placeholder={t("admin.users.searchHint")} className={inputClasses(false, "w-full", "sm")} />
        </label>
        <label className={field}>
          {t("admin.users.role")}
          <select name="role" defaultValue={params.get("role") ?? ""} className={inputClasses(false, "w-full", "sm")}>
            <option value="">{t("admin.audit.any")}</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {t(`admin.users.roles.${r}`)}
              </option>
            ))}
          </select>
        </label>
        <label className={field}>
          {t("admin.users.status")}
          <select name="status" defaultValue={params.get("status") ?? ""} className={inputClasses(false, "w-full", "sm")}>
            <option value="">{t("admin.audit.any")}</option>
            {USER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`admin.users.statuses.${s}`)}
              </option>
            ))}
          </select>
        </label>
        <div className="sm:col-span-4">
          <Button type="submit" size="sm">
            {t("admin.users.find")}
          </Button>
        </div>
      </Form>
      {users.length === 0 ? (
        <p className="rounded-2xl border border-border bg-card p-5 text-sm text-muted">{t("admin.users.empty")}</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border bg-card">
          <table className="w-full text-sm">
            <thead className="border-b border-border text-xs text-muted">
              <tr>
                <th scope="col" className="px-4 py-3 text-start font-medium">{t("admin.users.name")}</th>
                <th scope="col" className="px-4 py-3 text-start font-medium">{t("admin.users.role")}</th>
                <th scope="col" className="px-4 py-3 text-start font-medium">{t("admin.users.status")}</th>
                <th scope="col" className="px-4 py-3 text-start font-medium">{t("admin.users.joined")}</th>
                <th scope="col" className="px-4 py-3 text-start font-medium">{t("admin.users.lastLogin")}</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className="border-b border-border last:border-0">
                  <td className="px-4 py-3">
                    <Link to={`/${locale}/backoffice/users/${u.id}`} className="font-semibold text-primary-text hover:underline">
                      {u.name}
                    </Link>
                    <div className="text-xs text-muted">
                      <bdi dir="ltr">
                        #{u.id} · {u.email}
                      </bdi>
                    </div>
                  </td>
                  <td className="px-4 py-3">{t(`admin.users.roles.${u.role}`)}</td>
                  <td className="px-4 py-3">
                    <StatusPill on={u.status === "active"}>{t(`admin.users.statuses.${u.status}`)}</StatusPill>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">
                    <DateTime iso={u.createdAt} />
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">{u.lastLoginAt ? <DateTime iso={u.lastLoginAt} /> : <span className="text-muted">–</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <nav aria-label={t("admin.audit.pages")} className="flex gap-4 text-sm">
        {page > 1 && (
          <Link to={pageLink(page - 1)} className="text-primary-text hover:underline">
            {t("admin.previous")}
          </Link>
        )}
        {hasMore && (
          <Link to={pageLink(page + 1)} className="text-primary-text hover:underline">
            {t("admin.next")}
          </Link>
        )}
      </nav>
    </section>
  );
}
