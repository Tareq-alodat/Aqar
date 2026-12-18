import { BriefcaseBusiness, Compass, Globe, LayoutDashboard, LogIn, LogOut, Menu as MenuIcon, Plus } from "lucide-react";
import { Form, useLocation } from "react-router";
import { Menu, MenuItem, MenuButton, MenuLabel, MenuLink, MenuSeparator } from "~/kernel/components/ui/Menu";
import { ThemeToggle } from "~/kernel/components/ui/ThemeToggle";
import { useAuth } from "~/kernel/hooks/useAuth";
import { useLocale, useT } from "~/kernel/i18n/useT";
import { isStaffRole, LISTER_ROLES } from "~/kernel/shared/constants";
import { usePageCountry } from "~/kernel/hooks/usePageCountry";
import { canonicalSearch, switchLocalePath } from "~/kernel/shared/locales";

/**
 * The phone header's one menu (SPEC §14.7): below `md` the bar holds the logo, the country, the notifications bell
 * and this button at the far end; everything else is in the panel: who is signed in, Explore properties, List your
 * property, the back office (staff), the office/agent link, the globe language switch, the theme and log in / out.
 */
export function HeaderMenu() {
  const t = useT();
  const locale = useLocale();
  const location = useLocation();
  const user = useAuth();
  const country = usePageCountry();
  const otherLocale = locale === "ar" ? "en" : "ar";
  const here = location.pathname + canonicalSearch(location.search);
  const onAuthPage = /^\/(ar|en)\/(login|register)\/?$/.test(location.pathname);
  const loginHref = onAuthPage ? `/${locale}/login${canonicalSearch(location.search)}` : `/${locale}/login?next=${encodeURIComponent(here)}`;
  // Visitors are sent to log in first (the page requires a session); back-office roles do not list properties.
  const canAdd = !user || (LISTER_ROLES as readonly string[]).includes(user.role);

  return (
    <Menu label={t("header.menu")} icon={MenuIcon} tone="onHeader">
      {user && <MenuLabel>{t("auth.signedInAs", { name: user.name })}</MenuLabel>}
      <MenuLink to={`/${locale}/${country}/map`} icon={Compass} data-menu-explore>
        {t("header.explore")}
      </MenuLink>
      {canAdd && (
        <MenuLink to={`/${locale}/listings/new`} icon={Plus} data-menu-add>
          {t("headerAdd.add")}
        </MenuLink>
      )}
      {user && isStaffRole(user.role) && (
        <MenuLink to={`/${locale}/backoffice`} icon={LayoutDashboard} data-menu-backoffice>
          {t("backoffice.link")}
        </MenuLink>
      )}
      {user && (user.role === "owner" || user.role === "agent") && (
        <MenuLink to={`/${locale}/account/agent-application`} icon={BriefcaseBusiness}>
          {t(user.role === "agent" ? "agents.menu.office" : "agents.menu.become")}
        </MenuLink>
      )}
      {user && <MenuSeparator />}
      <MenuLink
        to={switchLocalePath(location.pathname, otherLocale) + canonicalSearch(location.search)}
        icon={Globe}
        lang={otherLocale}
        hrefLang={otherLocale}
        aria-label={t("header.switchLanguageLabel")}
        data-menu-language
        className={otherLocale === "ar" ? "font-arabic" : "font-latin"}
      >
        {t("header.switchLanguage")}
      </MenuLink>
      <ThemeToggle variant="menu" />
      <MenuSeparator />
      {user ? (
        <MenuItem>
          <Form method="post" action="/logout">
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="next" value={here} />
            <MenuButton bare type="submit" icon={LogOut} data-menu-logout>
              {t("auth.logout")}
            </MenuButton>
          </Form>
        </MenuItem>
      ) : (
        <MenuLink to={loginHref} icon={LogIn} data-menu-login>
          {t("auth.loginLink")}
        </MenuLink>
      )}
    </Menu>
  );
}
