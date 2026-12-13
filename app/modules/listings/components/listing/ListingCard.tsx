import {
  Bath,
  BedDouble,
  BedSingle,
  Blocks,
  Briefcase,
  Building,
  Building2,
  Factory,
  Home,
  Hotel,
  House,
  KeyRound,
  Landmark,
  LandPlot,
  Maximize2,
  Presentation,
  Repeat,
  Rows3,
  Stethoscope,
  Store,
  Tractor,
  TrendingDown,
  TreePalm,
  Warehouse,
  type LucideIcon,
} from "lucide-react";
import { Link } from "react-router";
import type { ListingCard as Card } from "~/modules/search/shared";
import { useLocale, useT } from "~/kernel";
import { ltrIsolate, type ListingType, type RentPeriod } from "~/kernel/shared";
import type { PropertyType } from "~/modules/listings/propertyTypes";
import { hasField } from "~/modules/listings/propertyTypes";
import { listingPath } from "~/modules/listings/listingUrl";
import {
  Badge,
  CARD_BODY,
  CARD_FACTS,
  CARD_FOOTER,
  CARD_IMAGE,
  CARD_META,
  CARD_PRICE,
  CARD_TITLE,
  formatNumber,
  formatPrice,
  propertyCardClasses,
  type BadgeTone,
} from "~/kernel";

/** Solid badge per listing type (SPEC §14 colours): white on sale and rent, dark ink on the amber exchange. */
export const TYPE_BADGE: Record<ListingType, string> = {
  sale: "bg-sale text-on-primary",
  rent: "bg-rent text-on-primary",
  exchange: "bg-exchange text-on-accent",
};

/** Placeholder backdrop when a listing has no photo: a soft vertical gradient in the type's colour. */
const TYPE_GRADIENT: Record<ListingType, string> = {
  sale: "bg-linear-to-b from-sale/80 to-primary-hover text-on-primary",
  rent: "bg-linear-to-b from-rent/80 to-secondary-hover text-on-primary",
  exchange: "bg-linear-to-b from-exchange/80 to-accent-hover text-on-accent",
};

/** One icon per property type (SPEC §4.1). */
export const TYPE_ICON: Record<PropertyType, LucideIcon> = {
  apartment: Building2,
  villa: Home,
  house: House,
  townhouse: Rows3,
  residential_building: Building,
  hotel_apartment: Hotel,
  room: BedSingle,
  chalet: TreePalm,
  farm: Tractor,
  shop: Store,
  office: Briefcase,
  clinic: Stethoscope,
  showroom: Presentation,
  warehouse: Warehouse,
  commercial_building: Landmark,
  mixed_use_building: Blocks,
  hotel: Hotel,
  factory: Factory,
  land: LandPlot,
};

export function PriceText({
  price,
  currency,
  decimals,
  rentPeriod,
  className,
}: {
  price: number | null;
  currency: string;
  decimals: number;
  rentPeriod: RentPeriod | null;
  className?: string;
}) {
  const t = useT();
  const locale = useLocale();
  if (price === null) return <span className={className}>{t("listing.types.exchange")}</span>;
  return (
    <span className={className}>
      {/* Prices read left-to-right even in Arabic text. */}
      <bdi>{formatPrice(price, currency, decimals, locale)}</bdi>
      {rentPeriod && <span className="text-sm font-normal text-muted">{t(`listing.per.${rentPeriod}`)}</span>}
    </span>
  );
}

/** "Dec 12" / "12 ديسمبر" (Western digits), for the price-reduced tag. */
function shortDay(iso: string, locale: "ar" | "en"): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-u-nu-latn" : "en", { day: "numeric", month: "short", timeZone: "UTC" }).format(d);
}

interface ListingCardProps {
  item: Card;
  currencyDecimals: number;
  active?: boolean;
  onHover?: (id: number | null) => void;
}

/** Badge tone per listing type: the type is always an icon and a label, never colour alone (SPEC §14.3). */
export const TYPE_TONE: Record<ListingType, BadgeTone> = { sale: "primary", rent: "rent", exchange: "warning" };
export const TYPE_GLYPH: Record<ListingType, LucideIcon> = { sale: House, rent: KeyRound, exchange: Repeat };

/**
 * Result card (SPEC §5.4, §14.3): horizontal, 150 px image, price 21/700 in ink, a one-line title, the location,
 * three facts and a footer of at most two badges. The same size for every listing (`propertyCardClasses`); no
 * ribbon, glow or scale-up. The whole card links to the detail page (the title is the real link, stretched over
 * the card). Highlighted (primary border) when its pin is hovered/selected.
 */
export function ListingCard({ item, currencyDecimals, active, onHover }: ListingCardProps) {
  const t = useT();
  const locale = useLocale();
  const CategoryIcon = TYPE_ICON[item.propertyType];
  const noRooms = !hasField(item.propertyType, "bedrooms");
  const facts: Array<{ icon: LucideIcon; value: string; label: string }> = [];
  if (!noRooms && item.bedrooms !== null) facts.push({ icon: BedDouble, value: formatNumber(item.bedrooms, locale), label: t("listing.beds", { count: item.bedrooms }) });
  if (!noRooms && item.bathrooms !== null) facts.push({ icon: Bath, value: formatNumber(item.bathrooms, locale), label: t("listing.baths", { count: item.bathrooms }) });
  if (item.areaSqm !== null) facts.push({ icon: Maximize2, value: t("listing.sqm", { area: formatNumber(item.areaSqm, locale) }), label: t("listing.sqm", { area: formatNumber(item.areaSqm, locale) }) });

  return (
    <article data-listing-id={item.id} onMouseEnter={() => onHover?.(item.id)} onMouseLeave={() => onHover?.(null)} className={propertyCardClasses(!!active)}>
      <div className={`${CARD_IMAGE} ${item.thumbnailUrl ? "bg-surface" : TYPE_GRADIENT[item.listingType]}`}>
        {item.thumbnailUrl ? (
          <img src={item.thumbnailUrl} alt="" loading="lazy" className="size-full object-cover" />
        ) : (
          <span className="flex size-full items-center justify-center" title={t("listing.noPhoto")}>
            <CategoryIcon aria-hidden="true" className="size-10" strokeWidth={1.5} />
          </span>
        )}
      </div>
      <div className={CARD_BODY}>
        <PriceText price={item.price} currency={item.currency} decimals={currencyDecimals} rentPeriod={item.rentPeriod} className={CARD_PRICE} />
        {/* "Price reduced" (SPEC §5.7): the latest asking-price change was a drop of 2 % or more. One muted line in the
            card's spare height (the card never grows); never a coloured deal badge. */}
        {item.priceDrop && (
          <p data-price-drop className="-mt-1 flex min-w-0 items-center gap-1 text-xs font-medium text-muted">
            <TrendingDown aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span className="truncate">{t("listing.priceReduced", { pct: ltrIsolate(`${formatNumber(item.priceDrop.pct, locale)}%`), date: shortDay(item.priceDrop.at, locale) })}</span>
          </p>
        )}
        <Link
          to={listingPath(locale, item.id, item.slug)}
          className={`${CARD_TITLE} outline-none after:absolute after:inset-0 after:rounded-aq-lg group-hover:text-primary-text focus-visible:text-primary-text focus-visible:after:ring-2 focus-visible:after:ring-ring`}
        >
          {item.title}
        </Link>
        <p className={CARD_META}>{item.areaName ?? t(`propertyTypes.${item.propertyType}`)}</p>
        {facts.length > 0 && (
          <ul className={CARD_FACTS}>
            {facts.map((f) => (
              <li key={f.label} className="flex items-center gap-1" title={f.label}>
                <f.icon aria-hidden="true" className="size-3.5 shrink-0" />
                <span className="sr-only">{f.label}</span>
                <bdi aria-hidden="true">{f.value}</bdi>
              </li>
            ))}
          </ul>
        )}
        <div className={CARD_FOOTER}>
          <Badge tone={TYPE_TONE[item.listingType]} icon={TYPE_GLYPH[item.listingType]} className="shrink-0 whitespace-nowrap">
            {t(`listing.types.${item.listingType}`)}
          </Badge>
          <Badge icon={CategoryIcon} className="min-w-0 truncate">
            {t(`propertyTypes.${item.propertyType}`)}
          </Badge>
        </div>
      </div>
    </article>
  );
}
