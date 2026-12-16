import { BadgeCheck, BarChart3, Building2, CalendarClock, ClipboardCheck, FileSpreadsheet, Flag, Globe, ToggleRight, LayoutDashboard, ListChecks, Map as MapIcon, MapPinned, PhoneCall, ScrollText, Settings, UserCog, Users } from "lucide-react";
import { data, NavLink, Outlet, useLoaderData } from "react-router";
import { BackofficeDensityProvider, getT } from "~/kernel";
import { useLocale, useT } from "~/kernel";
import { langParamsSchema } from "~/kernel/shared";
import { BACKOFFICE_HEADERS, getBackofficeDensity, requireStaff } from "~/kernel/index.server";
import { listingReportsEnabled, openReportCount } from "~/modules/listings/index.server";
import { referenceDealsEnabled } from "~/modules/intelligence/index.server";
import type { Route } from "./+types/backoffice";

/**
 * Back office shell (SPEC §9): the super_admin and supervisors with an active
 * profile. Never cached or indexed. Navigation shows only the screens built
 * so far; supervisor management is super_admin only.
 */

export function meta({ params }: Route.MetaArgs) {
  const parsed = langParamsSchema.safeParse(params);
  if (!parsed.success) return [];
  const t = getT(parsed.data.lang);
  return [{ title: `${t("backoffice.title")} | ${t("app.name")}` }, { name: "robots", content: "noindex" }];
}

export function headers() {
  return BACKOFFICE_HEADERS;
}

export async function loader({ params, request, context }: Route.LoaderArgs) {
  if (!langParamsSchema.safeParse(params).success) throw data(null, { status: 404 });
  const staff = await requireStaff(context, request);
  // Listing reports (flag `listing_reports`): the queue's entry with its open count; absent while the flag is off.
  const openReports = listingReportsEnabled({ user: staff }) ? await openReportCount(context.services.backoffice.db, { id: staff.id, role: staff.role }) : null;
  // Row density of the queues (SPEC §14.10, UI-4): a browser preference, read here so the first paint matches it.
  return data({ role: staff.role, openReports, referenceDeals: referenceDealsEnabled({ user: staff }), density: getBackofficeDensity(request) }, { headers: BACKOFFICE_HEADERS });
}

export default function BackofficeLayout() {
  const t = useT();
  const locale = useLocale();
  const { role, openReports, referenceDeals, density } = useLoaderData<typeof loader>();
  const base = `/${locale}/backoffice`;
  const items: Array<{ to: string; label: string; icon: typeof Flag; end: boolean; count?: number }> = [
    { to: base, label: t("backoffice.nav.home"), icon: LayoutDashboard, end: true },
    { to: `${base}/listings`, label: t("backoffice.nav.listings"), icon: ClipboardCheck, end: false },
    ...(openReports !== null ? [{ to: `${base}/reports`, label: t("backoffice.nav.reports"), icon: Flag, end: false, count: openReports }] : []),
    { to: `${base}/agents`, label: t("backoffice.nav.agents"), icon: BadgeCheck, end: false },
    { to: `${base}/organizations`, label: t("backoffice.nav.organizations"), icon: Building2, end: false },
    ...(role === "supervisor" ? [{ to: `${base}/availability`, label: t("backoffice.nav.availability"), icon: CalendarClock, end: false }] : []),
    ...(role === "super_admin" ? [{ to: `${base}/supervisors`, label: t("backoffice.nav.supervisors"), icon: Users, end: false }] : []),
    // Reference deals from partner offices (flag `reference_deals`): supervisors and the super_admin; absent while off.
    ...(referenceDeals ? [{ to: `${base}/reference-deals`, label: t("backoffice.nav.referenceDeals"), icon: FileSpreadsheet, end: false }] : []),
    ...(role === "super_admin" ? [{ to: `${base}/official-stats`, label: t("backoffice.nav.officialStats"), icon: BarChart3, end: false }] : []),
    ...(role === "super_admin" ? [{ to: `${base}/settings`, label: t("backoffice.nav.settings"), icon: Settings, end: false }] : []),
    // Administration (milestone 7g): counts and the audit log for all staff (scope-filtered); the rest super_admin only.
    { to: `${base}/analytics`, label: t("backoffice.nav.analytics"), icon: ListChecks, end: false },
    { to: `${base}/audit`, label: t("backoffice.nav.audit"), icon: ScrollText, end: false },
    ...(role === "super_admin"
      ? [
          { to: `${base}/users`, label: t("backoffice.nav.users"), icon: UserCog, end: false },
          { to: `${base}/countries`, label: t("backoffice.nav.countries"), icon: Globe, end: false },
          { to: `${base}/flags`, label: t("backoffice.nav.flags"), icon: ToggleRight, end: false },
          { to: `${base}/address-fields`, label: t("backoffice.nav.addressFields"), icon: MapPinned, end: false },
          { to: `${base}/contact-numbers`, label: t("backoffice.nav.contactNumbers"), icon: PhoneCall, end: false },
          { to: `${base}/boundaries`, label: t("backoffice.nav.boundaries"), icon: MapIcon, end: false },
        ]
      : []),
  ];

  return (
    <div className="mx-auto flex w-full max-w-screen-2xl flex-1 flex-col gap-4 px-4 py-5 md:px-6 lg:flex-row lg:gap-6">
      <nav aria-label={t("backoffice.navLabel")} className="shrink-0 lg:w-52">
        <p className="mb-2 hidden text-xs font-semibold uppercase tracking-wide text-muted lg:block">{t("backoffice.title")}</p>
        <ul className="flex gap-1 overflow-x-auto lg:flex-col">
          {items.map(({ to, label, icon: Icon, end, count }) => (
            <li key={to}>
              <NavLink
                to={to}
                end={end}
                className={({ isActive }) =>
                  `flex min-h-11 items-center gap-2 whitespace-nowrap rounded-aq-md px-3 text-sm font-medium transition-colors duration-150 md:min-h-9 ${
                    isActive ? "bg-primary-tint text-primary-text" : "text-foreground hover:bg-surface"
                  }`
                }
              >
                <Icon aria-hidden="true" className="size-4" />
                {label}
                {count ? (
                  <span className="ms-auto rounded-full bg-primary px-1.5 text-xs font-semibold text-on-primary tabular-nums">
                    <span className="sr-only">{t("backoffice.nav.openCount", { count })}</span>
                    <span aria-hidden="true">{count}</span>
                  </span>
                ) : null}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0 flex-1">
        <BackofficeDensityProvider initial={density}>
          <Outlet />
        </BackofficeDensityProvider>
      </div>
    </div>
  );
}
