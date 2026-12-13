import { data, Form, Link, useLoaderData, useSearchParams } from "react-router";
import { Button, DateTime, inputClasses, useT } from "~/kernel";
import { auditFiltersSchema } from "~/kernel/shared";
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, BACKOFFICE_HEADERS, listAuditEntries, requireStaff, toAuditFilters } from "~/kernel/index.server";
import type { Route } from "./+types/backoffice-audit";

export function headers() {
  return BACKOFFICE_HEADERS;
}

/**
 * The audit-log browser (SPEC §9, milestone 7g): read-only, newest first, with filters. The super_admin sees every
 * entry; a supervisor sees entries about listings, reports and agent applications in their scope, and their own
 * actions. Personal values were never stored ("[changed]"); the IP hash is never shown.
 */
export async function loader({ request, context }: Route.LoaderArgs) {
  const staff = await requireStaff(context, request);
  const q = auditFiltersSchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  const filters = q.success ? toAuditFilters(q.data) : null;
  if (!filters) throw data(null, { status: 400, headers: BACKOFFICE_HEADERS });
  const result = await listAuditEntries(context.services.backoffice.db, staff, filters);
  return data({ ...result, actions: [...AUDIT_ACTIONS], entityTypes: [...AUDIT_ENTITY_TYPES], role: staff.role }, { headers: BACKOFFICE_HEADERS });
}

/** before/after as "key: value" pairs (values are stored without personal data). */
function Values({ values }: { values: Record<string, unknown> | null }) {
  if (!values) return <span className="text-muted">–</span>;
  return (
    <dl className="flex flex-col gap-0.5">
      {Object.entries(values).map(([k, v]) => (
        <div key={k} className="flex gap-1">
          <dt className="text-muted">{k}:</dt>
          <dd>
            <bdi>{Array.isArray(v) ? v.join(", ") : v === null ? "–" : String(v)}</bdi>
          </dd>
        </div>
      ))}
    </dl>
  );
}

export default function AuditPage() {
  const t = useT();
  const { entries, page, hasMore, actions, entityTypes, role } = useLoaderData<typeof loader>();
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
        <h1 className="text-2xl font-bold">{t("admin.audit.heading")}</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">{t(role === "super_admin" ? "admin.audit.introAll" : "admin.audit.introScope")}</p>
      </div>
      <Form method="get" className="grid gap-3 rounded-2xl border border-border bg-card p-4 sm:grid-cols-3 lg:grid-cols-6">
        <label className={field}>
          {t("admin.audit.action")}
          <select name="action" defaultValue={params.get("action") ?? ""} className={inputClasses(false, "w-full", "sm")}>
            <option value="">{t("admin.audit.any")}</option>
            {actions.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </label>
        <label className={field}>
          {t("admin.audit.entityType")}
          <select name="entityType" defaultValue={params.get("entityType") ?? ""} className={inputClasses(false, "w-full", "sm")}>
            <option value="">{t("admin.audit.any")}</option>
            {entityTypes.map((e) => (
              <option key={e} value={e}>
                {t(`admin.audit.entities.${e}`)}
              </option>
            ))}
          </select>
        </label>
        <label className={field}>
          {t("admin.audit.entityId")}
          <input name="entityId" inputMode="numeric" dir="ltr" defaultValue={params.get("entityId") ?? ""} className={inputClasses(false, "w-full text-start", "sm")} />
        </label>
        <label className={field}>
          {t("admin.audit.actorId")}
          <input name="actorId" inputMode="numeric" dir="ltr" defaultValue={params.get("actorId") ?? ""} className={inputClasses(false, "w-full text-start", "sm")} />
        </label>
        <label className={field}>
          {t("admin.audit.from")}
          <input name="from" type="date" defaultValue={params.get("from") ?? ""} className={inputClasses(false, "w-full", "sm")} />
        </label>
        <label className={field}>
          {t("admin.audit.to")}
          <input name="to" type="date" defaultValue={params.get("to") ?? ""} className={inputClasses(false, "w-full", "sm")} />
        </label>
        <div className="flex gap-3 sm:col-span-3 lg:col-span-6">
          <Button type="submit" size="sm">
            {t("admin.audit.apply")}
          </Button>
          <Link to="?" className="px-2 py-2 text-sm text-primary-text hover:underline">
            {t("admin.audit.clear")}
          </Link>
        </div>
      </Form>

      {entries.length === 0 ? (
        <p className="rounded-2xl border border-border bg-card p-5 text-sm text-muted">{t("admin.audit.empty")}</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border bg-card">
          <table className="w-full text-sm">
            <thead className="border-b border-border text-xs text-muted">
              <tr>
                <th scope="col" className="px-4 py-3 text-start font-medium">{t("admin.audit.when")}</th>
                <th scope="col" className="px-4 py-3 text-start font-medium">{t("admin.audit.actor")}</th>
                <th scope="col" className="px-4 py-3 text-start font-medium">{t("admin.audit.action")}</th>
                <th scope="col" className="px-4 py-3 text-start font-medium">{t("admin.audit.entity")}</th>
                <th scope="col" className="px-4 py-3 text-start font-medium">{t("admin.audit.before")}</th>
                <th scope="col" className="px-4 py-3 text-start font-medium">{t("admin.audit.after")}</th>
                <th scope="col" className="px-4 py-3 text-start font-medium">{t("admin.audit.reason")}</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id} className="border-b border-border align-top last:border-0">
                  <td className="whitespace-nowrap px-4 py-3">
                    <DateTime iso={e.createdAt} />
                  </td>
                  <td className="px-4 py-3">{e.actorName ?? (e.actorUserId === null ? t("admin.audit.system") : `#${e.actorUserId}`)}</td>
                  <td className="px-4 py-3">
                    <code className="text-xs">{e.action}</code>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">
                    {t(`admin.audit.entities.${e.entityType}`)} <bdi dir="ltr">{e.entityLabel ?? (e.entityId !== null ? `#${e.entityId}` : "")}</bdi>
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <Values values={e.before} />
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <Values values={e.after} />
                  </td>
                  <td className="px-4 py-3">{e.reason ?? <span className="text-muted">–</span>}</td>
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
        <span className="text-muted">{t("admin.page", { page: String(page) })}</span>
      </nav>
    </section>
  );
}
