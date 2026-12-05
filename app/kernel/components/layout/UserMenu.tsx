import { Bell, BriefcaseBusiness } from "lucide-react";
import { Form, Link, useLocation } from "react-router";
import { useAuth } from "~/kernel/hooks/useAuth";
import { useRootData } from "../../rootData";
import { useLocale, useT } from "~/kernel/i18n/useT";
import { headerControl } from "./headerStyles";
import { canonicalSearch } from "~/kernel/shared/locales";

/**
 * Header: the user's name and a logout button, or a login link that returns here.
 * `hideLoginLink`: below lg the page's bottom nav has the account link (map page).
 */
export function UserMenu({ hideLoginLink = false }: { hideLoginLink?: boolean }) {
  const t = useT();
  const locale = useLocale();
  const user = useAuth();
  const rootData = useRootData();
  const location = useLocation();
  const here = location.pathname + canonicalSearch(location.search);

  if (!user) {
    const onAuthPage = /^\/(ar|en)\/(login|register)\/?$/.test(location.pathname);
    const href = onAuthPage ? `/${locale}/login${canonicalSearch(location.search)}` : `/${locale}/login?next=${encodeURIComponent(here)}`;
    return (
      <Link to={href} className={`${headerControl} px-2.5 py-1.5 text-sm font-semibold ${hideLoginLink ? "max-lg:hidden" : ""}`}>
        {t("auth.loginLink")}
      </Link>
    );
  }

  const unread = rootData?.unreadNotifications ?? 0;
  return (
    <div className="flex items-center gap-2">
      <Link
        to={`/${locale}/account/notifications`}
        aria-label={unread > 0 ? t("notifications.bell", { count: unread }) : t("notifications.title")}
        title={unread > 0 ? t("notifications.bell", { count: unread }) : t("notifications.title")}
        className={`${headerControl} relative flex size-9 items-center justify-center`}
      >
        <Bell aria-hidden="true" className="size-5" />
        {unread > 0 && (
          <span aria-hidden="true" className="absolute -end-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[0.65rem] font-bold text-on-accent">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </Link>
      {(user.role === "owner" || user.role === "agent") && (
        <Link
          to={`/${locale}/account/agent-application`}
          aria-label={t(user.role === "agent" ? "agents.menu.office" : "agents.menu.become")}
          title={t(user.role === "agent" ? "agents.menu.office" : "agents.menu.become")}
          className={`${headerControl} flex size-9 items-center justify-center`}
        >
          <BriefcaseBusiness aria-hidden="true" className="size-5" />
        </Link>
      )}
      <span className="hidden max-w-32 truncate text-sm text-on-header/85 sm:inline" title={t("auth.signedInAs", { name: user.name })}>
        {user.name}
      </span>
      <Form method="post" action="/logout">
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="next" value={here} />
        <button type="submit" className={`${headerControl} px-2.5 py-1.5 text-sm`}>
          {t("auth.logout")}
        </button>
      </Form>
    </div>
  );
}
