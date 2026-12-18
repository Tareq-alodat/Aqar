import { Globe, LayoutDashboard, MapPin, Plus } from "lucide-react";
import { Link, useLocation, useMatches, useNavigate, useParams } from "react-router";
import { buttonClasses, iconButtonClasses } from "~/kernel/components/ui/classes";
import { ThemeToggle } from "~/kernel/components/ui/ThemeToggle";
import { useActiveCountries } from "~/kernel/hooks/useActiveCountries";
import { useAuth } from "~/kernel/hooks/useAuth";
import { useOnMap } from "~/kernel/hooks/useOnMap";
import { usePageCountry } from "~/kernel/hooks/usePageCountry";
import { useLocale, useT } from "~/kernel/i18n/useT";
import { isStaffRole, LISTER_ROLES } from "~/kernel/shared/constants";
import type { CountrySlug } from "~/kernel/shared/countries";
import { isCountrySwitchHandle, rememberCountry } from "~/kernel/shared/countryChoice";
import { canonicalSearch, switchLocalePath } from "~/kernel/shared/locales";
import { countrySlugSchema } from "~/kernel/shared/schemas/routeParams";
import { HeaderLockup } from "./Brand";
import { HEADER_GLOBE_CONTROL, HEADER_TEXT_CONTROL, headerNavLink } from "./headerStyles";
import { HeaderMenu } from "./HeaderMenu";
import { NotificationsLink, UserMenu } from "./UserMenu";

/**
 * Site header (SPEC §14.7, the warm direction): a white bar, 60 px on mobile and 74 px from `md`, gutters 16 / 24.
 * Desktop: the lockup, the selected country, the main navigation, then sign in, the theme, the globe language switch
 * and "List your property" (the one primary button). Below `md`: the lockup and the country together at the start,
 * the notifications bell (signed in) and the menu button (`HeaderMenu`) at the far end; everything else, the globe
 * language switch included, is in the menu.
 */
export function Header() {
  const t = useT();
  const locale = useLocale();
  const user = useAuth();
  const onMap = useOnMap();
  // Visitors are sent to log in first (the page requires a session); back-office roles do not list properties.
  const canAdd = !user || (LISTER_ROLES as readonly string[]).includes(user.role);
  // The page's own country (the map's, a listing's market), else the default market.
  const mapHref = `/${locale}/${usePageCountry()}/map`;

  return (
    <header className="sticky top-0 z-40 flex h-15 items-center gap-3 border-b border-border bg-header px-4 text-on-header md:h-18.5 md:gap-5 md:px-6">
      {/* The lockup's images are decorative; the link is named once. */}
      <Link
        to={mapHref}
        title={t("header.home")}
        aria-label={t("header.logoAlt")}
        className="flex min-h-11 shrink-0 items-center rounded-aq-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <HeaderLockup />
      </Link>
      <CountryControl />

      <nav aria-label={t("nav.label")} className="hidden min-w-0 flex-1 items-center gap-2 md:flex">
        <Link to={mapHref} className={headerNavLink(onMap)} aria-current={onMap ? "page" : undefined}>
          {t("header.explore")}
        </Link>
        {user && isStaffRole(user.role) && (
          <Link to={`/${locale}/backoffice`} className={`${HEADER_TEXT_CONTROL} text-muted`}>
            <LayoutDashboard aria-hidden="true" className="size-4" strokeWidth={1.75} />
            <span className="max-lg:sr-only">{t("backoffice.link")}</span>
          </Link>
        )}
      </nav>

      <div className="hidden shrink-0 items-center gap-1 md:flex lg:gap-2">
        <UserMenu />
        <ThemeToggle />
        <LanguageSwitch />
        {canAdd && (
          <Link
            to={`/${locale}/listings/new`}
            aria-label={t("headerAdd.add")}
            data-header-add
            className={buttonClasses({ size: "sm", className: "gap-1.5 px-3 lg:px-4" })}
          >
            <Plus aria-hidden="true" className="size-4" strokeWidth={2} />
            <span className="max-lg:sr-only">{t("headerAdd.add")}</span>
          </Link>
        )}
      </div>

      {/* Phone: the bell (signed in) and the one menu at the far end; the globe is inside the menu. */}
      <div className="ms-auto flex shrink-0 items-center gap-1 md:hidden">
        {user && <NotificationsLink className={iconButtonClasses({ tone: "onHeader", className: "relative" })} />}
        <HeaderMenu />
      </div>
    </header>
  );
}

/** The globe language switch (from `md`): the icon only; its accessible name and tooltip name the other language. The phone menu has its own row. */
export function LanguageSwitch() {
  const t = useT();
  const locale = useLocale();
  const location = useLocation();
  const otherLocale = locale === "ar" ? "en" : "ar";
  return (
    <Link
      to={switchLocalePath(location.pathname, otherLocale) + canonicalSearch(location.search)}
      hrefLang={otherLocale}
      aria-label={t("header.switchLanguageLabel")}
      title={t("header.switchLanguageLabel")}
      data-header-language
      className={HEADER_GLOBE_CONTROL}
    >
      <Globe aria-hidden="true" className="size-5" strokeWidth={1.75} />
    </Link>
  );
}

/**
 * The selected country (SPEC §2.1): a switch between the live markets (`countries.is_active` only) on the pages that
 * load them (the map), else the current country as a label. Switching opens that country's map at its default view;
 * a page whose route `handle` says how (the map) keeps the filters that do not depend on the country. The choice is
 * remembered in the functional `country` cookie for the entry points (SPEC §2.1 "Default country").
 */
function CountryControl() {
  const t = useT();
  const locale = useLocale();
  const params = useParams();
  const navigate = useNavigate();
  const countries = useActiveCountries();
  const matches = useMatches();
  const location = useLocation();
  const country = countrySlugSchema.safeParse(params.country);
  if (!country.success) return null;
  const name = (c: { nameAr: string; nameEn: string }) => (locale === "ar" ? c.nameAr : c.nameEn);
  const shell = "inline-flex h-9 min-w-0 shrink items-center gap-1.5 rounded-aq-sm border border-border bg-card px-2.5 text-sm text-primary-text";

  if (countries.length < 2) {
    return (
      <span className={shell} title={t("header.country", { country: t(`countries.${country.data}`) })} data-header-country>
        <MapPin aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
        <span className="truncate font-medium text-foreground">{t(`countries.${country.data}`)}</span>
      </span>
    );
  }
  return (
    <label className={`${shell} focus-within:ring-2 focus-within:ring-ring`} data-header-country>
      <MapPin aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
      <span className="sr-only">{t("header.countrySelect")}</span>
      <select
        name="country"
        value={country.data}
        onChange={(e) => {
          const next = e.target.value as CountrySlug;
          rememberCountry(next);
          const handle = matches.map((m) => m.handle).findLast(isCountrySwitchHandle);
          const search = handle ? handle.countrySwitchSearch(new URLSearchParams(location.search)).toString() : "";
          void navigate(`/${locale}/${next}/map${search ? `?${search}` : ""}`);
        }}
        className="min-w-0 max-w-32 cursor-pointer truncate bg-transparent font-medium text-foreground outline-none"
      >
        {countries.map((c) => (
          <option key={c.slug} value={c.slug}>
            {name(c)}
          </option>
        ))}
      </select>
    </label>
  );
}
