import { Link, useMatches } from "react-router";
import type { PartialCompanyLegal } from "~/kernel/shared/companyLegal";
import { CompanyLegalDetails } from "~/kernel/components/legal/CompanyLegalDetails";
import { useRootData } from "../../rootData";
import { useLocale, useT } from "~/kernel/i18n/useT";
import { usePageCountry } from "~/kernel/hooks/usePageCountry";

/**
 * Site footer (design v2): names the operating company, "شركة الذكاء العقاري –
 * Aqar Intelligence" (the platform itself is AQAR / عقار). Not shown on the
 * full-screen map page. Below it, the company's legal details (CR, tax
 * number, sales-tax status, DLS real-estate office licence; SPEC §20) of the
 * page's country: a page about one country returns them as `pageLegal` in its
 * loader data; elsewhere the root loader's (the default market, SPEC §2.1).
 */
export function Footer() {
  const t = useT();
  const locale = useLocale();
  const company = t("brand.company");
  const country = usePageCountry();
  const rootLegal = useRootData()?.company;
  const pageLegal = useMatches()
    .map((m) => (m.data as { pageLegal?: PartialCompanyLegal } | undefined)?.pageLegal)
    .filter((v): v is PartialCompanyLegal => v !== undefined)
    .at(-1);
  const legal = pageLegal ?? rootLegal;
  const link = "rounded-aq-xs py-1 transition-colors duration-150 hover:text-primary-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <footer aria-label={t("footer.label")} className="border-t border-border bg-surface">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-8 text-sm text-muted md:px-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-1">
          <p>{t("footer.operatedBy", { company })}</p>
          <p>{t("footer.rights", { year: String(new Date().getFullYear()), company })}</p>
          {legal && <CompanyLegalDetails company={legal} className="text-xs" />}
        </div>
        <nav className="flex flex-wrap gap-x-6 gap-y-2">
          <Link to={`/${locale}/${country}/map`} className={link}>
            {t("footer.map")}
          </Link>
          <Link to={`/${locale}/how-we-order`} className={link}>
            {t("footer.howWeOrder")}
          </Link>
          <Link to={`/${locale}/terms/commission`} className={link}>
            {t("footer.terms")}
          </Link>
        </nav>
      </div>
    </footer>
  );
}
