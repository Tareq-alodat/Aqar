import { Building2, ChevronDown, ChevronUp, House, KeyRound, Repeat, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Badge, CARD_BODY, CARD_FOOTER, CARD_IMAGE, CARD_META, CARD_PRICE, CARD_TITLE, formatPrice, IconButton, propertyCardClasses, TextButton, useLocale, useT } from "~/kernel";
import type { ListingType } from "~/kernel/shared";
import type { SearchFilters } from "~/modules/search/schemas/mapSearch";
import { useMapUi } from "~/modules/search/mapUiStore";
import { PriceText } from "~/modules/listings";
import { fetchBuilding } from "./api";
import { buildingCount, floorLabel } from "./buildingLabel";
import type { BuildingUnit, BuildingView, ListingCard } from "./types";

/**
 * Buildings on the map page (SPEC §4.3, §5.4): the preview a building pin opens, and the building card of the
 * results list that expands to the same unit rows, styled to the design in UI-2 (§14.10): the preview is the map's
 * one preview card for a building (radius 16, the building glyph in a tinted tile), the card is the property card.
 */

/** Fixed glyphs per listing type (SPEC §14.3): the type is never shown by colour alone. */
const TYPE_GLYPH: Record<ListingType, typeof House> = { sale: House, rent: KeyRound, exchange: Repeat };

/** The units of a building with the map's filters, page by page. */
function useBuildingUnits(groupId: string | null, filters: SearchFilters, q: string | undefined) {
  const locale = useLocale();
  // The result is kept with the request it answers, so a new building or new filters show "loading" at once.
  const key = groupId ? JSON.stringify({ groupId, filters, q, locale }) : null;
  const [state, setState] = useState<{ key: string; view: BuildingView | null; error: boolean } | null>(null);
  useEffect(() => {
    if (!groupId || !key) return;
    const ctl = new AbortController();
    fetchBuilding(groupId, filters, q, locale, 1, ctl.signal)
      .then((view) => setState({ key, view, error: false }))
      .catch(() => {
        if (!ctl.signal.aborted) setState({ key, view: null, error: true });
      });
    return () => ctl.abort();
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const current = state && state.key === key ? state : null;
  const view = current?.view ?? null;
  const more = async () => {
    if (!groupId || !key || !view) return;
    const next = await fetchBuilding(groupId, filters, q, locale, view.page + 1);
    setState({ key, view: { ...next, units: [...view.units, ...next.units] }, error: false });
  };
  return { view, error: current?.error ?? false, more };
}

/** One row per unit: floor, bedrooms, area, price (ink, tabular) and the type tag with icon + label; a link to it. */
function UnitRows({ units, currencyDecimals }: { units: BuildingUnit[]; currencyDecimals: number }) {
  const t = useT();
  const locale = useLocale();
  return (
    <ul className="flex flex-col divide-y divide-border" data-building-units={units.length}>
      {units.map((u) => {
        const Glyph = TYPE_GLYPH[u.listingType];
        const facts = [
          floorLabel(t, u.floorNumber),
          u.bedrooms !== null ? t("listing.beds", { count: u.bedrooms }) : null,
          u.areaSqm !== null ? t("listing.sqm", { area: u.areaSqm }) : null,
        ].filter(Boolean);
        return (
          <li key={u.id}>
            <Link
              to={`/${locale}/property/${u.id}${u.slug ? `-${u.slug}` : ""}`}
              className="flex min-h-11 items-center gap-3 rounded-aq-sm px-2 py-2 outline-none transition-colors duration-150 hover:bg-surface focus-visible:ring-2 focus-visible:ring-ring"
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
  );
}

function UnitsBody({ result, currencyDecimals }: { result: ReturnType<typeof useBuildingUnits>; currencyDecimals: number }) {
  const t = useT();
  if (result.error) return <p className="px-2 py-3 text-sm text-error-text">{t("building.loadError")}</p>;
  if (!result.view) return <p className="px-2 py-3 text-sm text-muted">{t("building.loading")}</p>;
  return (
    <>
      <UnitRows units={result.view.units} currencyDecimals={currencyDecimals} />
      {result.view.units.length < result.view.total && (
        <TextButton onClick={() => void result.more()} className="mt-1 self-start px-2 py-1">
          {t("building.more")}
        </TextButton>
      )}
    </>
  );
}

/** The preview a building pin opens: "عمارة في عبدون · 3 شقق معروضة", then the unit rows. */
export function BuildingPreview({ filters, q, currencyDecimals }: { filters: SearchFilters; q: string | undefined; currencyDecimals: number }) {
  const t = useT();
  const groupId = useMapUi((s) => s.selectedGroupId);
  const result = useBuildingUnits(groupId, filters, q);
  if (!groupId) return null;
  const v = result.view;
  const units = v ? buildingCount(t, v.total, [...new Set(v.units.map((u) => u.propertyType))]) : "";
  return (
    <section
      aria-labelledby="building-preview-title"
      data-building-preview={groupId}
      className="pointer-events-auto flex max-h-[50vh] w-full flex-col overflow-hidden rounded-aq-lg border border-border bg-card shadow-lg lg:max-h-[60vh] lg:w-[30rem]"
    >
      <header className="flex items-center gap-3 border-b border-border p-3">
        <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-aq-md bg-primary-tint text-primary-text">
          <Building2 className="size-5" strokeWidth={1.75} />
        </span>
        <h2 id="building-preview-title" className="min-w-0 flex-1 text-base font-semibold">
          {v ? (v.areaName ? t("building.previewTitle", { area: v.areaName, units }) : t("building.previewTitleNoArea", { units })) : t("building.loading")}
        </h2>
        <IconButton onClick={() => useMapUi.getState().selectGroup(null)} label={t("building.close")}>
          <X aria-hidden="true" className="size-4" />
        </IconButton>
      </header>
      <div className="flex flex-col overflow-y-auto px-1 py-1">
        <UnitsBody result={result} currencyDecimals={currencyDecimals} />
      </div>
    </section>
  );
}

/**
 * A building in the results list (2+ matching units, SPEC §4.3, §5.4): exactly the normal card (`propertyCardClasses`,
 * the same 150 px image and rows). Its differences are a stack look (a second outline behind it, offset toward the
 * inline end) and a footer badge with only the unit count, "3 شقق"; the lowest price stays in the card body.
 * Collapsed until the user opens it; the unit rows then show below the card in place. Hovering it highlights the
 * building pin.
 */
export function BuildingCard({ item, filters, q, currencyDecimals, active }: { item: ListingCard; filters: SearchFilters; q: string | undefined; currencyDecimals: number; active: boolean }) {
  const t = useT();
  const b = item.building!;
  const open = useMapUi((s) => s.expandedGroupId === b.groupId);
  const toggleExpanded = useMapUi((s) => s.toggleExpanded);
  const result = useBuildingUnits(open ? b.groupId : null, filters, q);
  const setHoveredGroup = useMapUi((s) => s.setHoveredGroup);
  const count = buildingCount(t, b.count, b.unitTypes);
  const title = t("building.cardTitle", { units: count });
  return (
    <div data-building-card className="relative isolate">
      {/* The stack layer: the card's own box shifted a few pixels toward the inline end and down (logical: it mirrors in /ar). */}
      <span aria-hidden="true" data-building-stack className={`absolute -bottom-1.5 -end-1.5 start-1.5 top-1.5 -z-10 rounded-aq-lg border border-border bg-card`} />
      <article data-group-id={b.groupId} onMouseEnter={() => setHoveredGroup(b.groupId)} onMouseLeave={() => setHoveredGroup(null)} className={propertyCardClasses(active)}>
        <div className={`${CARD_IMAGE} bg-surface`}>
          {b.thumbnailUrl ? (
            <img src={b.thumbnailUrl} alt="" loading="lazy" className="size-full object-cover" />
          ) : (
            <div className="flex size-full items-center justify-center text-muted">
              <Building2 aria-hidden="true" className="size-10" strokeWidth={1.5} />
            </div>
          )}
        </div>
        <div className={CARD_BODY}>
          {/* The same price format as every listing card (currency, full digits, the rent period), after "From". */}
          <p className={`${CARD_PRICE} flex min-w-0 items-baseline gap-1`}>
            {b.minPrice !== null ? (
              <>
                <span className="shrink-0 text-xs font-normal text-muted">{t("building.fromWord")}</span>
                <PriceText price={b.minPrice} currency={item.currency} decimals={currencyDecimals} rentPeriod={b.rentPeriod} className="min-w-0 truncate" />
              </>
            ) : (
              "\u00a0"
            )}
          </p>
          <h3 className={CARD_TITLE}>{title}</h3>
          <p className={CARD_META}>{item.areaName ?? "\u00a0"}</p>
          <TextButton size="xs" aria-expanded={open} onClick={() => toggleExpanded(b.groupId)} className="self-start">
            {open ? <ChevronUp aria-hidden="true" className="size-4" /> : <ChevronDown aria-hidden="true" className="size-4" />}
            {open ? t("building.hideUnits") : t("building.showUnits")}
          </TextButton>
          <div className={CARD_FOOTER}>
            <Badge icon={Building2}>
              {count}
            </Badge>
          </div>
        </div>
      </article>
      {open && (
        <div data-building-units-panel className="mt-3 flex flex-col rounded-aq-lg border border-border bg-card p-1">
          <UnitsBody result={result} currencyDecimals={currencyDecimals} />
        </div>
      )}
    </div>
  );
}
