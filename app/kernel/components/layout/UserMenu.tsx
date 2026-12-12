import { Bell, BriefcaseBusiness } from "lucide-react";
import { Form, Link, useLocation } from "react-router";
import { useAuth } from "~/kernel/hooks/useAuth";
import { useRootData } from "../../rootData";
import { useLocale, useT } from "~/kernel/i18n/useT";
import { HEADER_ICON_CONTROL, HEADER_TEXT_CONTROL } from "./headerStyles";
import { canonicalSearch } from "~/kernel/shared/locales";

/**
 * The notifications bell with the unread count (a number only: the notifications load on their own page). The count
 * is the one amber mark besides "Add listing" (SPEC §14.3). `className` sets the control: the bar's square icon
 * control on desktop, the round `onHeader` icon button on a phone.
 */
export function NotificationsLink({ className }: { className: string }) {
  const t = useT();
  const locale = useLocale();
  const unread = useRootData()?.unreadNotifications ?? 0;
  const label = unread > 0 ? t("notifications.bell", { count: unread }) : t("notifications.title");
  return (
    <Link to={`/${locale}/account/notifications`} aria-label={label} title={label} data-header-bell className={className}>
      <Bell aria-hidden="true" className="size-5" strokeWidth={1.75} />
      {unread > 0 && (
        <span aria-hidden="true" className="absolute end-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-xs font-bold leading-none text-on-accent">
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </Link>
  );
}

/**
 * Header (from `md`): the user's name and a logout button, or a login link that returns here.
 * `hideLoginLink`: below lg the page's bottom nav has the account link (map page).
 */
export function UserMenu({ hideLoginLink = false }: { hideLoginLink?: boolean }) {
  const t = useT();
  const locale = useLocale();
  const user = useAuth();
  const location = useLocation();
  const here = location.pathname + canonicalSearch(location.search);

  if (!user) {
    const onAuthPage = /^\/(ar|en)\/(login|register)\/?$/.test(location.pathname);
    const href = onAuthPage ? `/${locale}/login${canonicalSearch(location.search)}` : `/${locale}/login?next=${encodeURIComponent(here)}`;
    return (
      <Link to={href} className={`${HEADER_TEXT_CONTROL} font-semibold ${hideLoginLink ? "max-lg:hidden" : ""}`}>
        {t("auth.loginLink")}
      </Link>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <NotificationsLink className={`${HEADER_ICON_CONTROL} relative`} />
      {(user.role === "owner" || user.role === "agent") && (
        <Link
          to={`/${locale}/account/agent-application`}
          aria-label={t(user.role === "agent" ? "agents.menu.office" : "agents.menu.become")}
          title={t(user.role === "agent" ? "agents.menu.office" : "agents.menu.become")}
          className={HEADER_ICON_CONTROL}
        >
          <BriefcaseBusiness aria-hidden="true" className="size-5" strokeWidth={1.75} />
        </Link>
      )}
      <span className="hidden max-w-32 truncate text-sm text-on-header/85 sm:inline" title={t("auth.signedInAs", { name: user.name })}>
        {user.name}
      </span>
      <Form method="post" action="/logout">
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="next" value={here} />
        <button type="submit" className={HEADER_TEXT_CONTROL}>
          {t("auth.logout")}
        </button>
      </Form>
    </div>
  );
}
