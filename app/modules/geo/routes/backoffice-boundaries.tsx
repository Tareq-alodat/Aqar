import { lazy, Suspense, useMemo, useSyncExternalStore } from "react";
import { data, Link, useLoaderData } from "react-router";
import { useLocale, useT, useTheme } from "~/kernel";
import { countryCodeParamSchema, dirFor, SITE_COUNTRIES } from "~/kernel/shared";
import { BACKOFFICE_HEADERS, requireStaff } from "~/kernel/index.server";
import { boundaryFeatures, boundaryOverview, mapStyleUrls } from "~/modules/geo/geoAdmin.server";
import type { Route } from "./+types/backoffice-boundaries";

const BoundaryMap = lazy(() => import("~/modules/geo/components/BoundaryMap"));

const noopSubscribe = () => () => {};

export function headers() {
  return BACKOFFICE_HEADERS;
}

/**
 * The boundaries viewer (SPEC §2.2, §9; milestone 7g, super_admin only, read-only): a country's areas per level on a
 * map, with generated boundaries (dashed) and English names not yet reviewed (tinted) highlighted, and the list of
 * those areas. Editing boundaries is [P2].
 */
export async function loader({ request, context, params }: Route.LoaderArgs) {
  const staff = await requireStaff(context, request, "super_admin");
  const code = countryCodeParamSchema.safeParse(params.code ?? "jo");
  if (!code.success) throw data(null, { status: 404, headers: BACKOFFICE_HEADERS });
  const db = context.services.backoffice.db;
  const levels = await boundaryOverview(db, staff, code.data);
  const wanted = new URL(request.url).searchParams.get("level");
  const level = levels.find((l) => l.level === wanted)?.level ?? levels[0]?.level ?? null;
  const features = level ? await boundaryFeatures(db, staff, code.data, level) : null;
  return data({ code: code.data, levels, level, features, styles: mapStyleUrls() }, { headers: BACKOFFICE_HEADERS });
}

export default function BoundariesPage() {
  const t = useT();
  const locale = useLocale();
  const theme = useTheme();
  const { code, levels, level, features, styles } = useLoaderData<typeof loader>();
  // MapLibre runs in the browser only: false during SSR and hydration, true after.
  const client = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const controlLabels = useMemo(
    () => ({ "NavigationControl.ZoomIn": t("map.controls.zoomIn"), "NavigationControl.ZoomOut": t("map.controls.zoomOut"), "AttributionControl.ToggleAttribution": t("map.controls.attribution"), "Map.Title": t("admin.boundaries.mapLabel") }),
    [t],
  );
  const flagged = (features?.areas ?? []).filter((a) => a.source === "generated" || !a.nameEnReviewed);
  const base = `/${locale}/backoffice/boundaries/${code.toLowerCase()}`;
  return (
    <section className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold">{t("admin.boundaries.heading")}</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">{t("admin.boundaries.intro")}</p>
        <nav aria-label={t("admin.countryTabs")} className="mt-3 flex flex-wrap gap-2">
          {SITE_COUNTRIES.map((c) => (
            <Link key={c} to={`/${locale}/backoffice/boundaries/${c}`} aria-current={code === c.toUpperCase() ? "page" : undefined} className={`rounded-full border px-3 py-1 text-sm ${code === c.toUpperCase() ? "border-primary-text text-primary-text" : "border-border text-muted hover:text-foreground"}`}>
              {t(`countries.${c}`)}
            </Link>
          ))}
        </nav>
      </div>
      {levels.length === 0 ? (
        <p className="rounded-2xl border border-border bg-card p-5 text-sm text-muted">{t("admin.boundaries.noLevels")}</p>
      ) : (
        <>
          <ul className="grid gap-3 sm:grid-cols-3">
            {levels.map((l) => (
              <li key={l.level}>
                <Link to={`${base}?level=${l.level}`} aria-current={l.level === level ? "true" : undefined} className={`block rounded-2xl border bg-card p-4 ${l.level === level ? "border-primary-text" : "border-border hover:border-primary-text"}`}>
                  <span className="block font-semibold">{locale === "ar" ? l.labelAr : l.labelEn}</span>
                  <span className="mt-1 block text-sm text-muted">{t("admin.boundaries.counts", { total: String(l.total), generated: String(l.generated), unreviewed: String(l.unreviewedNames) })}</span>
                </Link>
              </li>
            ))}
          </ul>
          <div className="relative h-[28rem] overflow-hidden rounded-2xl border border-border bg-card">
            {client && features ? (
              <Suspense fallback={<p className="p-4 text-sm text-muted">{t("map.loadingMap")}</p>}>
                <BoundaryMap collection={features.collection} styleUrl={styles[theme]} locale={locale} dir={dirFor(locale)} controlLabels={controlLabels} />
              </Suspense>
            ) : (
              <p className="p-4 text-sm text-muted">{t("map.loadingMap")}</p>
            )}
          </div>
          <p className="text-xs text-muted">{t("admin.boundaries.legend")}</p>
          <div className="rounded-2xl border border-border bg-card p-4">
            <h2 className="text-lg font-bold">{t("admin.boundaries.flaggedHeading", { count: flagged.length })}</h2>
            {flagged.length === 0 ? (
              <p className="mt-2 text-sm text-muted">{t("admin.boundaries.noneFlagged")}</p>
            ) : (
              <ul className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
                {flagged.map((a) => (
                  <li key={a.id}>
                    {a.nameAr} · <bdi dir="ltr">{a.nameEn}</bdi>
                    <span className="ms-2 text-xs text-muted">
                      {[a.source === "generated" ? t("admin.boundaries.generated") : null, !a.nameEnReviewed ? t("admin.boundaries.unreviewed") : null].filter(Boolean).join(" · ")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}
