import { CirclePlus, Map, UserRound, type LucideIcon } from "lucide-react";
import { Link, useLocation } from "react-router";
import { useAuth } from "~/kernel/hooks/useAuth";
import { useLocale, useT } from "~/kernel/i18n/useT";
import { DEFAULT_COUNTRY } from "~/kernel/shared/countries";
import { canonicalSearch } from "~/kernel/shared/locales";
import { FOCUS_RING } from "~/kernel/components/ui/classes";

/** One bottom-nav item: a 24 px icon over a 12 px label, in a 56 px tall target; the current page is bold, not only coloured. */
export const NAV_ITEM = "flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-2 text-xs";
export const navItemClasses = (active: boolean) =>
  `${NAV_ITEM} ${FOCUS_RING} ${active ? "font-semibold text-primary-text" : "font-medium text-muted hover:text-foreground"}`;

function NavLink({ to, icon: Icon, active, children }: { to: string; icon: LucideIcon; active: boolean; children: React.ReactNode }) {
  return (
    <Link to={to} className={navItemClasses(active)} aria-current={active ? "page" : undefined}>
      <Icon aria-hidden="true" className="size-6" strokeWidth={1.75} />
      {children}
    </Link>
  );
}

/**
 * Mobile bottom navigation (SPEC §5.1, §14.3). Phase 1 so far: Map, Add (milestone 6) and the account link; Saved and
 * Profile join with milestone 8. Below lg only; the map page has it, and its phone header menu drops Add (the desktop header drops Add and login) there.
 */
export function MobileNav() {
  const t = useT();
  const locale = useLocale();
  const user = useAuth();
  const location = useLocation();
  const mapHref = `/${locale}/${DEFAULT_COUNTRY}/map`;
  const onMap = location.pathname.endsWith("/map");
  const accountHref = user ? mapHref : `/${locale}/login?next=${encodeURIComponent(location.pathname + canonicalSearch(location.search))}`;

  return (
    <nav aria-label={t("nav.label")} className="z-30 flex h-14 shrink-0 border-t border-border bg-surface lg:hidden">
      <NavLink to={mapHref} icon={Map} active={onMap}>
        {t("nav.map")}
      </NavLink>
      <NavLink to={`/${locale}/listings/new`} icon={CirclePlus} active={false}>
        {t("nav.add")}
      </NavLink>
      <NavLink to={accountHref} icon={UserRound} active={false}>
        <span className="max-w-24 truncate">{user ? user.name : t("nav.account")}</span>
      </NavLink>
    </nav>
  );
}
