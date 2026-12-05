import { Link, useLocation } from "react-router";
import { useAuth } from "~/kernel/hooks/useAuth";
import { useLocale, useT } from "~/kernel/i18n/useT";
import { DEFAULT_COUNTRY } from "~/kernel/shared/countries";
import { canonicalSearch } from "~/kernel/shared/locales";

/**
 * Mobile bottom navigation (SPEC §5.1). Phase 1 so far: Map, Add (milestone 6)
 * and the account link; Saved and Profile join with milestone 8.
 */
export function MobileNav() {
  const t = useT();
  const locale = useLocale();
  const user = useAuth();
  const location = useLocation();
  const mapHref = `/${locale}/${DEFAULT_COUNTRY}/map`;
  const onMap = location.pathname.endsWith("/map");
  const accountHref = user ? mapHref : `/${locale}/login?next=${encodeURIComponent(location.pathname + canonicalSearch(location.search))}`;
  const item = (active: boolean) =>
    `flex flex-1 flex-col items-center gap-0.5 py-1.5 text-xs ${active ? "text-primary-text" : "text-muted hover:text-foreground"}`;

  return (
    <nav aria-label={t("nav.label")} className="z-30 flex h-14 shrink-0 border-t border-border bg-surface lg:hidden">
      <Link to={mapHref} className={item(onMap)} aria-current={onMap ? "page" : undefined}>
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
          <path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14" />
        </svg>
        {t("nav.map")}
      </Link>
      <Link to={`/${locale}/listings/new`} className={item(false)}>
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 8v8M8 12h8" />
        </svg>
        {t("nav.add")}
      </Link>
      <Link to={accountHref} className={item(false)}>
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21a8 8 0 0 1 16 0" />
        </svg>
        <span className="max-w-24 truncate">{user ? user.name : t("nav.account")}</span>
      </Link>
    </nav>
  );
}
