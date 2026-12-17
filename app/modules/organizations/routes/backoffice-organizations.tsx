import { BadgeCheck, Building2 } from "lucide-react";
import { data, Form, Link, useLoaderData, useSearchParams } from "react-router";
import { LicenseBadge } from "~/modules/organizations/components/AgentForms";
import { Button, inputClasses, useLocale, useT } from "~/kernel";
import { organizationListQuerySchema } from "~/modules/organizations/schemas/members";
import { listOrganizations } from "~/modules/organizations/organizations.server";
import { BACKOFFICE_HEADERS, requireStaff } from "~/kernel/index.server";
import type { Route } from "./+types/backoffice-organizations";

/**
 * Organization members (SPEC §3.1, §9; milestone 7h): find an organization (supervisors: those whose office area
 * is in their scope; the super_admin: all) and open it to add or remove members. Staff only, never cached.
 */

export function headers() {
  return BACKOFFICE_HEADERS;
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const staff = await requireStaff(context, request);
  const q = organizationListQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!q.success) throw data(null, { status: 400, headers: BACKOFFICE_HEADERS });
  return data(await listOrganizations(context.services.backoffice.db, staff, q.data), { headers: BACKOFFICE_HEADERS });
}

export default function OrganizationsPage() {
  const t = useT();
  const locale = useLocale();
  const { items, total, page, pageSize } = useLoaderData<typeof loader>();
  const [params] = useSearchParams();
  const lang = (ar: string | null, en: string | null) => (locale === "ar" ? ar || en : en || ar) ?? "";
  const pageLink = (p: number) => {
    const next = new URLSearchParams(params);
    next.set("page", String(p));
    return `?${next.toString()}`;
  };

  return (
    <section className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold">{t("organizations.backoffice.heading")}</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">{t("organizations.backoffice.intro")}</p>
      </div>
      <Form method="get" role="search" className="flex flex-wrap items-end gap-3 rounded-2xl border border-border bg-card p-4">
        <label className="flex min-w-60 flex-1 flex-col gap-1.5 text-sm font-medium">
          {t("organizations.backoffice.search")}
          <input name="q" type="search" defaultValue={params.get("q") ?? ""} placeholder={t("organizations.backoffice.searchHint")} className={inputClasses(false, "w-full", "sm")} />
        </label>
        <Button type="submit" size="sm" variant="secondary">
          {t("organizations.backoffice.searchSubmit")}
        </Button>
      </Form>

      {items.length === 0 ? (
        <p className="rounded-2xl border border-border bg-card p-6 text-center text-muted">{t("organizations.backoffice.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((o) => (
            <li key={o.id}>
              <Link to={`/${locale}/backoffice/organizations/${o.id}`} className="flex flex-col gap-1.5 rounded-2xl border border-border bg-card p-4 transition-colors duration-150 hover:border-primary-text">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h2 className="flex items-center gap-2 font-semibold">
                    {o.kind === "company" ? <Building2 aria-hidden="true" className="size-4 text-muted" /> : <BadgeCheck aria-hidden="true" className="size-4 text-muted" />}
                    {lang(o.nameAr, o.nameEn)}
                  </h2>
                  <LicenseBadge status={o.license} />
                </div>
                <p className="text-sm text-muted">
                  {t(`organizations.kinds.${o.kind}`)} · {lang(o.areaAr, o.areaEn) || t("agents.queue.noArea")} · {t("organizations.memberCount", { count: o.members })}
                  {o.licenseNumber && (
                    <>
                      {" · "}
                      <bdi dir="ltr">{o.licenseNumber}</bdi>
                    </>
                  )}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {total > pageSize && (
        <nav aria-label={t("admin.audit.pages")} className="flex gap-3 text-sm">
          {page > 1 && (
            <Link to={pageLink(page - 1)} className="text-primary-text hover:underline">
              {t("organizations.backoffice.previous")}
            </Link>
          )}
          {page * pageSize < total && (
            <Link to={pageLink(page + 1)} className="text-primary-text hover:underline">
              {t("organizations.backoffice.next")}
            </Link>
          )}
        </nav>
      )}
    </section>
  );
}
