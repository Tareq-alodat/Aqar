import { Bell, BriefcaseBusiness, Compass, LayoutDashboard, Menu, Plus, X, type LucideIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { Form, Link, useLocation } from "react-router";
import { buttonClasses } from "~/kernel/components/ui/classes";
import { ThemeToggle } from "~/kernel/components/ui/ThemeToggle";
import { useAuth } from "~/kernel/hooks/useAuth";
import { useOnMap } from "~/kernel/hooks/useOnMap";
import { useLocale, useT } from "~/kernel/i18n/useT";
import { isStaffRole } from "~/kernel/shared/constants";
import { canonicalSearch } from "~/kernel/shared/locales";
import { useRootData } from "../../rootData";
import { LanguageSwitch } from "./Header";
import { HEADER_ICON_CONTROL, HEADER_MENU_ACTION } from "./headerStyles";

function MenuLink({ to, icon: Icon, label, hint, current = false, count }: { to: string; icon: LucideIcon; label: string; hint?: string; current?: boolean; count?: number }) {
  return (
    <Link
      to={to}
      aria-current={current ? "page" : undefined}
      className={`flex min-h-14 items-center gap-3 border-b border-border px-1.5 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${current ? "text-primary-text" : "text-foreground"}`}
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-aq-sm bg-primary-tint text-primary-text">
        <Icon aria-hidden="true" className="size-5" strokeWidth={1.75} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{label}</span>
        {hint && <span className="block text-xs text-muted">{hint}</span>}
      </span>
      {count !== undefined && count > 0 && (
        <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-surface-sunken px-1.5 font-latin text-xs font-medium tabular-nums text-primary-text">
          {count > 99 ? "99+" : count}
        </span>
      )}
    </Link>
  );
}

/**
 * The mobile menu (below `md`): a button at the header's far end opening a side panel (a modal `<dialog>`: focus stays
 * inside, Escape and the backdrop close it, focus returns to the button). It holds the destinations, "List your
 * property", sign in / out, the theme and the globe language switch. It closes when the page changes.
 */
export function MobileMenu({ className = "", canAdd, mapHref }: { className?: string; canAdd: boolean; mapHref: string }) {
  const t = useT();
  const locale = useLocale();
  const user = useAuth();
  const onMap = useOnMap();
  const root = useRootData();
  const location = useLocation();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const here = location.pathname + canonicalSearch(location.search);

  useEffect(() => {
    dialogRef.current?.close();
  }, [location.pathname, location.search]);

  const open = () => dialogRef.current?.showModal();
  const close = () => dialogRef.current?.close();
  const onAuthPage = /^\/(ar|en)\/(login|register)\/?$/.test(location.pathname);
  const loginHref = onAuthPage ? `/${locale}/login${canonicalSearch(location.search)}` : `/${locale}/login?next=${encodeURIComponent(here)}`;

  return (
    <div className={className}>
      <button type="button" onClick={open} aria-label={t("header.openMenu")} aria-haspopup="dialog" className={`${HEADER_ICON_CONTROL} border border-border`}>
        <Menu aria-hidden="true" className="size-5" strokeWidth={1.75} />
      </button>
      <dialog
        ref={dialogRef}
        aria-label={t("header.menu")}
        // Closing by a click on the backdrop (the dialog element itself, outside its panel).
        onClick={(e) => e.target === e.currentTarget && close()}
        className="fixed inset-y-0 start-0 m-0 h-dvh max-h-none w-[min(88vw,22.5rem)] max-w-none overflow-y-auto bg-surface p-0 text-foreground shadow-lg backdrop:bg-foreground/35"
      >
        <div className="flex min-h-full flex-col px-4 py-4">
          <div className="flex items-center justify-between border-b border-border pb-3">
            <h2 className="text-lg font-semibold">{t("header.menu")}</h2>
            <div className="flex items-center gap-2">
              <LanguageSwitch inMenu />
              <button type="button" onClick={close} aria-label={t("header.closeMenu")} className={`${HEADER_ICON_CONTROL} border border-border`}>
                <X aria-hidden="true" className="size-5" strokeWidth={1.75} />
              </button>
            </div>
          </div>

          <nav aria-label={t("nav.label")}>
            <MenuLink to={mapHref} icon={Compass} label={t("header.explore")} hint={t("header.exploreHint")} current={onMap} />
            {user && <MenuLink to={`/${locale}/account/notifications`} icon={Bell} label={t("notifications.title")} count={root?.unreadNotifications ?? 0} />}
            {user && (user.role === "owner" || user.role === "agent") && (
              <MenuLink to={`/${locale}/account/agent-application`} icon={BriefcaseBusiness} label={t(user.role === "agent" ? "agents.menu.office" : "agents.menu.become")} />
            )}
            {user && isStaffRole(user.role) && <MenuLink to={`/${locale}/backoffice`} icon={LayoutDashboard} label={t("backoffice.link")} />}
          </nav>

          <div className="mt-5 flex flex-col gap-2">
            {canAdd && (
              <Link to={`/${locale}/listings/new`} data-menu-add className={buttonClasses({ block: true, className: "gap-1.5" })}>
                <Plus aria-hidden="true" className="size-4" strokeWidth={2} />
                {t("headerAdd.add")}
              </Link>
            )}
            {user ? (
              <Form method="post" action="/logout">
                <input type="hidden" name="locale" value={locale} />
                <input type="hidden" name="next" value={here} />
                <button type="submit" className={HEADER_MENU_ACTION}>
                  {t("auth.logout")}
                </button>
              </Form>
            ) : (
              <Link to={loginHref} className={HEADER_MENU_ACTION}>
                {t("auth.loginLink")}
              </Link>
            )}
            <ThemeToggle labelled />
          </div>

          {user && (
            <p className="mt-auto truncate pt-6 text-xs text-muted" title={t("auth.signedInAs", { name: user.name })}>
              {t("auth.signedInAs", { name: user.name })}
            </p>
          )}
        </div>
      </dialog>
    </div>
  );
}
