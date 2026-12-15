import { CheckCircle2, CircleDashed } from "lucide-react";
import { data, Link, useLoaderData } from "react-router";
import { StatusPill, useLocale, useT } from "~/kernel";
import { BACKOFFICE_HEADERS, listCountriesWithReadiness, requireStaff } from "~/kernel/index.server";
import type { Route } from "./+types/backoffice-countries";

export function headers() {
  return BACKOFFICE_HEADERS;
}

/** Countries (SPEC §2.1, §9; milestone 7g, super_admin only): every country with its status and readiness checklist. */
export async function loader({ request, context }: Route.LoaderArgs) {
  const staff = await requireStaff(context, request, "super_admin");
  return data({ countries: await listCountriesWithReadiness(context.services.backoffice.db, staff) }, { headers: BACKOFFICE_HEADERS });
}

export default function CountriesPage() {
  const t = useT();
  const locale = useLocale();
  const { countries } = useLoaderData<typeof loader>();
  return (
    <section className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold">{t("admin.countries.heading")}</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">{t("admin.countries.intro")}</p>
      </div>
      <ul className="grid gap-3 md:grid-cols-2">
        {countries.map((c) => {
          const met = c.readiness.filter((i) => i.met).length;
          return (
            <li key={c.code}>
              <Link
                to={`/${locale}/backoffice/countries/${c.code.toLowerCase()}`}
                className="block rounded-2xl border border-border bg-card p-4 transition-colors duration-150 hover:border-primary-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="text-lg font-bold">{locale === "ar" ? c.nameAr : c.nameEn}</span>
                  <StatusPill on={c.isActive}>{t(c.isActive ? "admin.countries.active" : "admin.countries.inactive")}</StatusPill>
                </div>
                <p className="mt-2 text-sm text-muted">{t("admin.countries.checklistCount", { met: String(met), total: String(c.readiness.length) })}</p>
                <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                  {c.readiness.map((i) => (
                    <li key={i.item} className={`inline-flex items-center gap-1 ${i.met ? "text-foreground" : "text-muted"}`}>
                      {i.met ? <CheckCircle2 aria-hidden="true" className="size-3.5 text-success" /> : <CircleDashed aria-hidden="true" className="size-3.5" />}
                      <span>{t(`admin.countries.items.${i.item}`)}</span>
                      <span className="sr-only">{t(i.met ? "admin.countries.met" : "admin.countries.unmet")}</span>
                    </li>
                  ))}
                </ul>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

