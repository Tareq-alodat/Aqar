import { MapPin } from "lucide-react";
import { useEffect } from "react";
import { data, Link, useLoaderData } from "react-router";
import {
  AreaBreadcrumb,
  ContactBox,
  distinctAreaPath,
  FavoriteButton,
  FeatureGrid,
  LazyDetailMap,
  listingMapHref,
  OwnerCard,
  pageCard,
  ShareButtons,
} from "~/modules/listings/components/listing/DetailParts";
import { Gallery } from "~/modules/listings/components/listing/Gallery";
import { ListingCard, PriceText, TYPE_GLYPH, TYPE_ICON, TYPE_TONE } from "~/modules/listings/components/listing/ListingCard";
import { PriceIndicator } from "~/modules/listings/components/listing/PriceIndicator";
import type { PriceIndicatorData } from "~/modules/listings/components/listing/priceIndicator";
import { ReportProblem } from "~/modules/listings/components/listing/ReportProblem";
import { VisitedBadge, VisitedSection, type ListingVisit } from "~/modules/listings/components/listing/Visited";
import { WatchButton } from "~/modules/listings/components/listing/WatchButton";
import { isReady } from "~/modules/listings/notYet";
import { Badge, useRootData, useTheme } from "~/kernel";
import { getT } from "~/kernel";
import { useLocale, useT } from "~/kernel";
import { langParamsSchema } from "~/kernel/shared";
import { formatNumber, formatPrice } from "~/kernel";
import { BuildingSection } from "~/modules/listings/components/listing/BuildingSection";
import { loadListingPage } from "~/modules/listings/listing.server";
import type { Route } from "./+types/listing";

export async function loader({ params, request, context }: Route.LoaderArgs) {
  const lang = langParamsSchema.safeParse(params);
  if (!lang.success) throw data(null, { status: 404 });
  return loadListingPage(context, request, lang.data.lang, params.idSlug);
}

/** Forwards the loader's headers: the visitor cookie, and no-store/noindex for previews. */
export function headers({ loaderHeaders }: Route.HeadersArgs) {
  return loaderHeaders;
}

export function meta({ data: d, params }: Route.MetaArgs) {
  const lang = langParamsSchema.safeParse(params);
  if (!d || !lang.success) return [];
  const t = getT(lang.data.lang);
  const { listing } = d;
  const place = listing.areaPath.at(-1)?.name;
  const description = (listing.description ?? `${listing.title}${place ? ` — ${place}` : ""}`).replace(/\s+/g, " ").slice(0, 160);
  return [
    { title: `${listing.title} | ${t("app.name")}` },
    { name: "description", content: description },
    { tagName: "link", rel: "canonical", href: d.canonical },
    ...(d.access === "preview" ? [{ name: "robots", content: "noindex" }] : []),
  ];
}

/**
 * Parts built in UI-3 whose data comes with later milestones (SPEC §10): the price indicator (12b), the visit badge
 * (9) and "Watch listing" (8). They stay hidden while their flags are off (`alerts`, `price_indicator`, `visited_badge`, not built yet); the loader sends no data for them.
 */
const indicator = null as PriceIndicatorData | null;
const visit = null as ListingVisit | null;

export default function ListingPage() {
  const { listing, access, similar, saved, canonical, styles, reportsEnabled, pageCountry } = useLoaderData<typeof loader>();
  const t = useT();
  const locale = useLocale();
  const theme = useTheme();

  // Count the view from the browser after load (bots and prefetches do not run this).
  useEffect(() => {
    if (access !== "public") return;
    const url = `/api/v1/listings/${listing.id}/view`;
    if (!navigator.sendBeacon?.(url)) void fetch(url, { method: "POST", keepalive: true }).catch(() => {});
  }, [access, listing.id]);

  // Feature flags from the root loader (SPEC §32.2): the parts that wait for a later milestone.
  const flags = useRootData()?.flags;
  const contactMessage = t("detail.contact.message", { title: listing.title, url: canonical });
  // Every map link of this page opens the listing's own country (its market), never the default one.
  const mapHref = listingMapHref(locale, pageCountry, listing.location);
  const place = [...distinctAreaPath(listing.areaPath)].reverse().map((a) => a.name);
  const shownVisit = isReady("visitedBadge", flags) ? visit : null;
  const shownIndicator = isReady("priceIndicator", flags) && listing.price !== null ? indicator : null;
  const CategoryIcon = TYPE_ICON[listing.propertyType];

  return (
    <div className={`mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-5 md:px-6 ${listing.contact ? "pb-24 lg:pb-8" : ""}`}>
      <AreaBreadcrumb country={pageCountry} path={listing.areaPath} />

      {access === "preview" && (
        <p role="status" className="rounded-aq-md border border-primary/50 bg-primary-tint px-4 py-2 text-sm">
          {t("detail.preview", { status: t(`detail.status.${listing.status}`) })}
        </p>
      )}
      {access === "public" && listing.status !== "published" && (
        <p role="status" className="rounded-aq-md border border-border bg-card px-4 py-2 text-sm font-semibold">
          {t(`detail.statusBanner.${listing.status}`)}
        </p>
      )}

      <header className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={TYPE_TONE[listing.listingType]} icon={TYPE_GLYPH[listing.listingType]}>
            {t(`listing.types.${listing.listingType}`)}
          </Badge>
          <Badge icon={CategoryIcon}>{t(`propertyTypes.${listing.propertyType}`)}</Badge>
          {shownVisit && <VisitedBadge visit={shownVisit} />}
          <span className="text-sm text-muted">
            {t("detail.reference")} <bdi className="tabular-nums">{listing.id}</bdi>
          </span>
        </div>
        <h1 className="text-[28px] font-bold leading-[1.4]">{listing.title}</h1>
        {place.length > 0 && (
          <p className="flex items-center gap-1.5 text-muted">
            <MapPin aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
            {place.join(locale === "ar" ? "، " : ", ")}
          </p>
        )}
      </header>

      {listing.images.length > 0 || listing.floorPlans.length > 0 ? (
        <Gallery images={listing.images} floorPlans={listing.floorPlans} alt={listing.title} />
      ) : (
        <div className="flex aspect-[3/2] items-center justify-center rounded-aq-lg bg-card text-sm text-muted">{t("listing.noPhoto")}</div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <article className="flex min-w-0 flex-col gap-5">
          <section aria-labelledby="price-title" className={`${pageCard} flex flex-col gap-4`}>
            <div className="flex flex-wrap items-end gap-4">
              <div className="flex flex-col">
                <h2 id="price-title" className="text-xs font-semibold text-muted">
                  {t("detail.askingPrice")}
                </h2>
                <PriceText
                  price={listing.price}
                  currency={listing.currency}
                  decimals={listing.currencyDecimals}
                  rentPeriod={listing.rentPeriod}
                  className="text-price-lg font-bold text-foreground tabular-nums"
                />
              </div>
              <span className="grow" />
              {listing.pricePerSqm !== null && listing.rentPeriod === null && (
                <div className="flex flex-col text-end">
                  <span className="text-xs font-semibold text-muted">{t("detail.pricePerSqmLabel")}</span>
                  <bdi className="text-xl font-semibold tabular-nums">
                    {t("detail.perSqmValue", { price: formatPrice(listing.pricePerSqm, listing.currency, listing.currencyDecimals, locale) })}
                  </bdi>
                </div>
              )}
            </div>
            {shownIndicator && listing.price !== null && (
              <>
                <hr className="border-border" />
                <PriceIndicator data={shownIndicator} asking={listing.price} currency={listing.currency} decimals={listing.currencyDecimals} />
              </>
            )}
            <p className="text-xs text-muted">{t("detail.views", { count: listing.viewCount, formatted: formatNumber(listing.viewCount, locale) })}</p>
          </section>

          <FeatureGrid v={listing} description={listing.description} />

          {shownVisit && <VisitedSection visit={shownVisit} />}

          {listing.address.length > 0 && (
            <section aria-labelledby="address-title" className={pageCard}>
              <h2 id="address-title" className="mb-3 text-xl font-semibold">
                {t("detail.address")}
              </h2>
              <dl className="grid gap-1 text-sm sm:grid-cols-2">
                {listing.address.map((a) => (
                  <div key={a.key} className="flex gap-2">
                    <dt className="text-muted">{a.label}:</dt>
                    <dd>{a.value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}

          {listing.location && (
            <section aria-labelledby="location-title" className={`${pageCard} flex flex-col gap-2`}>
              <div className="flex items-center justify-between gap-2">
                <h2 id="location-title" className="text-xl font-semibold">
                  {t("detail.location.title")}
                </h2>
                <Link to={mapHref} className="text-sm text-primary-text hover:underline">
                  {t("detail.location.viewOnMap")}
                </Link>
              </div>
              <p className="text-sm text-muted">{t("detail.location.approximate")}</p>
              <LazyDetailMap lng={listing.location.lng} lat={listing.location.lat} styleUrl={styles[theme]} />
            </section>
          )}
          {listing.building && (
            <BuildingSection building={listing.building} currentType={listing.propertyType} currencyDecimals={listing.currencyDecimals} mapHref={listingMapHref(locale, pageCountry, listing.location, 17)} />
          )}
        </article>

        <aside className="flex flex-col gap-4">
          {listing.contact ? (
            <ContactBox phone={listing.contact.phone} whatsapp={listing.contact.whatsapp} message={contactMessage} />
          ) : (
            listing.status !== "published" && <p className="rounded-aq-lg border border-border bg-surface p-4 text-sm text-muted">{t("detail.contact.unavailable")}</p>
          )}
          <div className="flex flex-wrap gap-2">
            {access === "public" && <FavoriteButton listingId={listing.id} initial={saved} />}
            {access === "public" && isReady("watchListing", flags) && <WatchButton watching={false} onToggle={() => {}} />}
          </div>
          <ShareButtons url={canonical} title={listing.title} />
          <OwnerCard owner={listing.owner} />
          {reportsEnabled && <ReportProblem listingId={listing.id} />}
        </aside>
      </div>

      {similar.length > 0 && (
        <section aria-labelledby="similar-title" className="mt-5">
          <h2 id="similar-title" className="mb-3 text-xl font-semibold">
            {t("detail.similar")}
          </h2>
          <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {similar.map((item) => (
              <li key={item.id}>
                <ListingCard item={item} currencyDecimals={listing.currencyDecimals} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {listing.contact && <ContactBox phone={listing.contact.phone} whatsapp={listing.contact.whatsapp} message={contactMessage} sticky />}
    </div>
  );
}
