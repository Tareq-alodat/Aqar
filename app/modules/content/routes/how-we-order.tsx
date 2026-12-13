import { ArrowDownUp, BadgeCheck, Search, ShieldCheck } from "lucide-react";
import { data, Link } from "react-router";
import { getT, useLocale, useT } from "~/kernel";
import { DEFAULT_COUNTRY, langParamsSchema } from "~/kernel/shared";
import type { Route } from "./+types/how-we-order";

export function loader({ params }: Route.LoaderArgs) {
  if (!langParamsSchema.safeParse(params).success) throw data(null, { status: 404 });
  return null;
}

export function meta({ params }: Route.MetaArgs) {
  const lang = langParamsSchema.safeParse(params);
  if (!lang.success) return [];
  const t = getT(lang.data.lang);
  return [
    { title: `${t("howWeOrder.title")} | ${t("app.name")}` },
    { name: "description", content: t("howWeOrder.lead") },
  ];
}

/** The sorts a user can choose, in the order of the map's sort menu (SPEC §5.4). */
const SORT_KEYS = ["newest", "price_asc", "price_desc", "views", "ppsqm_asc", "relevance"] as const;

/**
 * /:lang/how-we-order (SPEC §5.7, §14.4, §38.5): static text in i18n, no data. Linked from the map's
 * "No paid ranking" line and the footer. The list is ordered only by the sort the user chose; no payment,
 * package or subscription changes the order, the pin size or the visibility.
 */
export default function HowWeOrderPage() {
  const t = useT();
  const locale = useLocale();
  const section = "flex flex-col gap-3 rounded-aq-lg border border-border bg-card p-5 sm:p-6";
  const heading = "flex items-center gap-2 text-lg font-semibold";
  const icon = "size-5 shrink-0 text-primary-text";
  return (
    <article className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-8">
      <h1 className="text-2xl font-bold">{t("howWeOrder.title")}</h1>
      <p className="text-muted">{t("howWeOrder.lead")}</p>

      <section className={section} aria-labelledby="hwo-sorts">
        <h2 id="hwo-sorts" className={heading}>
          <ArrowDownUp aria-hidden="true" className={icon} strokeWidth={1.75} />
          {t("howWeOrder.sortsTitle")}
        </h2>
        <p>{t("howWeOrder.sortsBody")}</p>
        <ul className="flex flex-col gap-2">
          {SORT_KEYS.map((k) => (
            <li key={k} className="flex flex-col gap-0.5 rounded-aq-md bg-surface px-3 py-2">
              <span className="font-medium">{t(`list.sorts.${k}`)}</span>
              <span className="text-sm text-muted">{t(`howWeOrder.sorts.${k}`)}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className={section} aria-labelledby="hwo-paid">
        <h2 id="hwo-paid" className={heading}>
          <ShieldCheck aria-hidden="true" className={icon} strokeWidth={1.75} />
          {t("howWeOrder.paidTitle")}
        </h2>
        <p>{t("howWeOrder.paidBody")}</p>
      </section>

      <section className={section} aria-labelledby="hwo-match">
        <h2 id="hwo-match" className={heading}>
          <Search aria-hidden="true" className={icon} strokeWidth={1.75} />
          {t("howWeOrder.matchTitle")}
        </h2>
        <p>{t("howWeOrder.matchBody")}</p>
      </section>

      <section className={section} aria-labelledby="hwo-map">
        <h2 id="hwo-map" className={heading}>
          <BadgeCheck aria-hidden="true" className={icon} strokeWidth={1.75} />
          {t("howWeOrder.mapTitle")}
        </h2>
        <p>{t("howWeOrder.mapBody")}</p>
      </section>

      <Link to={`/${locale}/${DEFAULT_COUNTRY}/map`} className="self-start font-medium text-primary-text underline-offset-2 hover:underline">
        {t("howWeOrder.backToMap")}
      </Link>
    </article>
  );
}
