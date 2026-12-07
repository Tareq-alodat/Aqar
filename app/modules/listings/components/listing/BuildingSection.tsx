import { House, KeyRound, Repeat } from "lucide-react";
import { Link } from "react-router";
import { formatPrice, useLocale, useT } from "~/kernel";
import type { ListingType, RentPeriod } from "~/kernel/shared";
import type { PropertyType } from "~/modules/listings/propertyTypes";

/** Fixed glyphs per listing type (SPEC §14.3): the type is never shown by colour alone. */
const TYPE_GLYPH: Record<ListingType, typeof House> = { sale: House, rent: KeyRound, exchange: Repeat };

interface Unit {
  id: number;
  slug: string | null;
  propertyType: PropertyType;
  listingType: ListingType;
  price: number | null;
  currency: string;
  rentPeriod: RentPeriod | null;
  floorNumber: number | null;
  bedrooms: number | null;
  areaSqm: number | null;
}

/**
 * "Other apartments listed in this building" on the listing page (SPEC §4.3, §10): at most 6 other published units
 * of the same building (this one excluded), each linking to its page, and "show all on the map" with the total.
 * "Units" when the building's listed types are mixed.
 */
export function BuildingSection({
  building,
  currentType,
  currencyDecimals,
  mapHref,
}: {
  building: { total: number; units: Unit[] };
  currentType: PropertyType;
  currencyDecimals: number;
  mapHref: string;
}) {
  const t = useT();
  const locale = useLocale();
  const apartmentsOnly = [currentType, ...building.units.map((u) => u.propertyType)].every((p) => p === "apartment" || p === "hotel_apartment");
  return (
    <section aria-labelledby="building-title" data-building-section={building.total} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="building-title" className="text-lg font-semibold">
          {apartmentsOnly ? t("building.otherApartments") : t("building.otherUnits")}
        </h2>
        <Link to={mapHref} className="text-sm text-primary-text hover:underline">
          {t("building.showAllOnMap", { count: building.total })}
        </Link>
      </div>
      <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card">
        {building.units.map((u) => {
          const Glyph = TYPE_GLYPH[u.listingType];
          const facts = [
            u.floorNumber === null ? null : u.floorNumber === 0 ? t("building.groundFloor") : t("building.floor", { floor: u.floorNumber }),
            u.bedrooms !== null ? t("listing.beds", { count: u.bedrooms }) : null,
            u.areaSqm !== null ? t("listing.sqm", { area: u.areaSqm }) : null,
          ].filter(Boolean);
          return (
            <li key={u.id}>
              <Link
                to={`/${locale}/property/${u.id}${u.slug ? `-${u.slug}` : ""}`}
                className="flex items-center gap-3 px-3 py-2.5 outline-none transition-colors duration-150 hover:bg-surface focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-medium">{facts.join(" · ")}</span>
                  <span className="flex items-center gap-1 text-xs text-muted">
                    <Glyph aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                    {t(`listing.types.${u.listingType}`)} · {t(`propertyTypes.${u.propertyType}`)}
                  </span>
                </span>
                <span className="shrink-0 text-sm font-bold text-foreground tabular-nums">
                  {u.price === null ? t("listing.types.exchange") : <bdi>{formatPrice(u.price, u.currency, currencyDecimals, locale)}</bdi>}
                  {u.rentPeriod ? <span className="text-xs font-normal text-muted">{t(`listing.per.${u.rentPeriod}`)}</span> : null}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
