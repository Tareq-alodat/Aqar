import { LayoutDashboard, Plus } from "lucide-react";
import { Link, useLocation, useParams } from "react-router";
import { buttonClasses } from "~/kernel/components/ui/classes";
import { ThemeToggle } from "~/kernel/components/ui/ThemeToggle";
import { useAuth } from "~/kernel/hooks/useAuth";
import { useOnMap } from "~/kernel/hooks/useOnMap";
import { useLocale, useT } from "~/kernel/i18n/useT";
import { isStaffRole, LISTER_ROLES } from "~/kernel/shared/constants";
import { DEFAULT_COUNTRY } from "~/kernel/shared/countries";
import { canonicalSearch, switchLocalePath } from "~/kernel/shared/locales";
import { countrySlugSchema } from "~/kernel/shared/schemas/routeParams";
import { HeaderLockup } from "./Brand";
import { HEADER_TEXT_CONTROL } from "./headerStyles";
import { UserMenu } from "./UserMenu";

/**
 * Site header (SPEC §14.7, UI-1b): navy bar (`header` token), 56 px on mobile and 64 px from `md`, gutters 16 / 24,
 * the Aqarest header lockup in both languages (the mark only below 400 px), the country as a translucent chip, and
 * the amber "Add listing" button, the only amber control (§14.3).
 */
export function Header() {
  const t = useT();
  const locale = useLocale();
  const location = useLocation();
  const params = useParams();
  const country = countrySlugSchema.safeParse(params.country);
  const otherLocale = locale === "ar" ? "en" : "ar";
  const user = useAuth();
  // Visitors are sent to log in first (the page requires a session); back-office roles do not list properties.
  const canAdd = !user || (LISTER_ROLES as readonly string[]).includes(user.role);
  // The map page has the bottom nav (Add, Account) below lg: no duplicate buttons in the header there.
  const onMap = useOnMap();
  const hideOnPhoneMap = onMap ? "max-lg:hidden" : "";

  return (
    <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 bg-header px-4 text-on-header shadow-sm md:h-16 md:px-6">
      <div className="flex min-w-0 items-center gap-3">
        {/* The lockup's images are decorative; the link is named once. */}
        <Link
          to={`/${locale}/${DEFAULT_COUNTRY}/map`}
          title={t("header.home")}
          aria-label={t("header.logoAlt")}
          className="flex shrink-0 items-center rounded-aq-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-on-header"
        >
          <HeaderLockup />
        </Link>
        {country.success && (
          <span
            className="hidden rounded-full bg-on-header/15 px-3 py-1 text-xs font-medium text-on-header sm:inline"
            title={t("header.country", { country: t(`countries.${country.data}`) })}
          >
            {t(`countries.${country.data}`)}
          </span>
        )}
      </div>
      <nav className="flex shrink-0 items-center gap-1 md:gap-2">
        {canAdd && (
          <Link
            to={`/${locale}/listings/new`}
            aria-label={t("headerAdd.add")}
            data-header-add
            className={buttonClasses({
              variant: "accent",
              size: "sm",
              className: `${hideOnPhoneMap} gap-1.5 px-3 font-bold shadow-sm focus-visible:ring-on-header focus-visible:ring-offset-header max-sm:aspect-square max-sm:px-0 sm:px-5`,
            })}
          >
            <Plus aria-hidden="true" className="size-4" strokeWidth={2.5} />
            <span className="hidden sm:inline">{t("headerAdd.add")}</span>
          </Link>
        )}
        {user && isStaffRole(user.role) && (
          <Link to={`/${locale}/backoffice`} aria-label={t("backoffice.link")} title={t("backoffice.link")} className={`${HEADER_TEXT_CONTROL} max-md:w-11 max-md:px-0`}>
            <LayoutDashboard aria-hidden="true" className="size-4" strokeWidth={1.75} />
            <span className="hidden md:inline">{t("backoffice.link")}</span>
          </Link>
        )}
        <Link
          to={switchLocalePath(location.pathname, otherLocale) + canonicalSearch(location.search)}
          lang={otherLocale}
          hrefLang={otherLocale}
          aria-label={t("header.switchLanguageLabel")}
          data-header-language
          className={`${HEADER_TEXT_CONTROL} ${otherLocale === "ar" ? "font-arabic" : "font-latin"}`}
        >
          {t("header.switchLanguage")}
        </Link>
        <ThemeToggle />
        <UserMenu hideLoginLink={onMap} />
      </nav>
    </header>
  );
}
