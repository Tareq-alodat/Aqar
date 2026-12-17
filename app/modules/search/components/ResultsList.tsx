import { RefreshCw, SearchX, ShieldCheck, TriangleAlert } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { Link } from "react-router";
import { ListingCard } from "~/modules/listings";
import { Button, PropertyCardSkeleton, selectClasses, TextButton, useLocale, useT } from "~/kernel";
import { SORTS, type NarrowingFilter, type Sort } from "~/modules/search/schemas/mapSearch";
import { useMapUi } from "~/modules/search/mapUiStore";
import type { SearchFilters } from "~/modules/search/schemas/mapSearch";
import { BuildingCard } from "./Building";
import { dayLabel, groupByDay } from "./dayHeaders";
import type { ListingsPage } from "./types";

interface ResultsListProps {
  /** Where the results are: the deepest area holding the whole view, else the country (the screen-reader heading
   *  "Properties in Khalda"; the address path shows it on screen). */
  place: string;
  listings: ListingsPage;
  /** Null while the first count for the real map view is on its way (shown as a placeholder, never a guess). */
  total: number | null;
  loading: boolean;
  truncated: boolean;
  sort: Sort;
  /** A text query is set: "Best match" is offered. */
  hasQuery: boolean;
  /** Text search over the country or "near me": the count and empty state do not speak of "this area". */
  searching: boolean;
  currencyDecimals: number;
  /** The map's filters and text: a building card's units match them too. */
  filters: SearchFilters;
  q: string | undefined;
  /** The list request failed: an error with a retry instead of the cards or "no results". */
  error?: boolean;
  onRetry?(): void;
  /** What narrows the results besides the map view: an empty list names them, each with a remove button. */
  narrowing: NarrowingFilter[];
  onRemoveFilter(key: NarrowingFilter): void;
  onClearAll(): void;
  onSort(sort: Sort): void;
  onPage(page: number): void;
  /** Desktop: the address path of the area in view, above the count (SPEC §14.10: the province as a breadcrumb). */
  breadcrumb?: ReactNode;
  /** The country's time zone, for the day headers under the newest sort (SPEC §5.7). */
  timeZone: string;
  /** At the end of the head row, after the sort. */
  headEnd?: ReactNode;
  /** Above the cards (UI-2c): the Available / Closed prices tabs. */
  tabs?: ReactNode;
  /** Shown instead of the cards when another tab than Available is chosen (the closed-prices panel). */
  replacement?: ReactNode;
}

/**
 * Result list: beside the map from md (its own scroll, the map's height), below the map on phones (the page scrolls).
 * Selecting a pin brings its card into view inside the panel, never by scrolling the page away from the map.
 */
export function ResultsList({
  place,
  listings,
  total,
  loading,
  truncated,
  sort,
  hasQuery,
  searching,
  currencyDecimals,
  filters,
  q,
  error,
  onRetry,
  narrowing,
  onRemoveFilter,
  onClearAll,
  onSort,
  onPage,
  breadcrumb,
  timeZone,
  headEnd,
  tabs,
  replacement,
}: ResultsListProps) {
  const t = useT();
  const locale = useLocale();
  const hoveredId = useMapUi((s) => s.hoveredId);
  const selectedId = useMapUi((s) => s.selectedId);
  const setHovered = useMapUi((s) => s.setHovered);
  const hoveredGroupId = useMapUi((s) => s.hoveredGroupId);
  const selectedGroupId = useMapUi((s) => s.selectedGroupId);
  // Pages hold cards (a building is one card); the count header counts units.
  const pages = Math.max(1, Math.ceil((listings.cards ?? listings.total) / listings.pageSize));
  const sortId = useId();
  const scrollRef = useRef<HTMLDivElement>(null);
  /** Scrolls the panel (when it scrolls on its own) so the card is visible. */
  const reveal = (selector: string) => {
    const box = scrollRef.current;
    const el = box?.querySelector<HTMLElement>(selector);
    if (!box || !el || box.scrollHeight <= box.clientHeight) return;
    const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    if (top < box.scrollTop || top + el.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTo({ top: top - 8, behavior: "smooth" });
  };

  // A new list (filters, sort, page or map view changed): no building stays open. Opening is a user action only.
  useEffect(() => {
    useMapUi.getState().setExpandedGroup(null);
  }, [listings]);

  // A building pin was clicked (it opened its card): bring the card into view.
  const expandedGroupId = useMapUi((s) => s.expandedGroupId);
  useEffect(() => {
    if (expandedGroupId === null) return;
    reveal(`[data-group-id="${expandedGroupId}"]`);
  }, [expandedGroupId]);

  // A pin was clicked: bring its card into view.
  useEffect(() => {
    if (selectedId === null) return;
    reveal(`[data-listing-id="${selectedId}"]`);
  }, [selectedId]);

  return (
    <section aria-labelledby="results-heading" className="flex min-h-0 flex-1 flex-col">
      {/* The head (SPEC §14.10): the address path at the start and the sort at the end on one row, the count under it.
          No visible "Properties in <place>" heading: it repeated the path (kept for screen readers). */}
      <div className="flex flex-col gap-2 border-b border-border px-4 py-3">
        <h2 id="results-heading" className="sr-only">
          {t("discover.resultsIn", { place })}
        </h2>
        <div data-list-head className="flex min-h-9 items-center justify-between gap-3">
          <div className="min-w-0">{breadcrumb}</div>
          <div className="flex shrink-0 items-center gap-2">
            <label htmlFor={sortId} className="flex items-center gap-2 text-sm">
              <span className="text-muted">{t("list.sort")}</span>
              <select id={sortId} name="sort" value={sort} onChange={(e) => onSort(e.target.value as Sort)} className={selectClasses("max-w-44")}>
                {SORTS.filter((s) => hasQuery || s !== "relevance").map((s) => (
                  <option key={s} value={s}>
                    {t(`list.sorts.${s}`)}
                  </option>
                ))}
              </select>
            </label>
            {headEnd}
          </div>
        </div>
        <p aria-live="polite">
          <span data-results-count className="inline-flex min-h-6 items-center rounded-full bg-primary-tint px-2 text-xs font-semibold tabular-nums text-primary-text">
            {error ? (
              t("list.loadError")
            ) : total === null ? (
              <>
                <span aria-hidden="true" className="inline-block h-2 w-14 animate-pulse rounded-full bg-primary-text/20" />
                <span className="sr-only">{t("list.loading")}</span>
              </>
            ) : (
              t(searching ? "map.resultsCountSearch" : "map.resultsCount", { count: total })
            )}
          </span>
        </p>
        {tabs}
      </div>

      {truncated && <p className="mx-4 mt-3 rounded-aq-md bg-card px-3 py-2 text-xs text-muted">{t("map.truncated")}</p>}

      <div ref={scrollRef} data-list-scroll className={`flex-1 overflow-y-auto px-4 py-3 transition-opacity ${loading ? "opacity-60" : ""}`} aria-busy={loading || undefined}>
        {replacement ?? (
          <>
            {loading && <p className="sr-only">{t("list.loading")}</p>}
            {loading && !error && listings.items.length === 0 ? (
              <ul className="grid grid-cols-1 gap-3">
                {[0, 1, 2, 3].map((i) => (
                  <li key={i}>
                    <PropertyCardSkeleton />
                  </li>
                ))}
              </ul>
            ) : error ? (
              // The error state (design State-Error): what failed, that the search is kept, and a retry; skeletons below.
              <div className="flex flex-col gap-3">
                <div role="alert" data-list-error className="flex gap-3 rounded-aq-lg border border-error bg-card p-4">
                  <TriangleAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-error-text" strokeWidth={1.75} />
                  <div className="flex min-w-0 flex-col gap-1">
                    <p className="font-semibold">{t("list.errorTitle")}</p>
                    <p className="text-sm text-muted">{t("list.errorHint")}</p>
                    <Button size="sm" onClick={onRetry} className="mt-2 self-start">
                      <RefreshCw aria-hidden="true" className="size-4" strokeWidth={1.75} />
                      {t("list.retry")}
                    </Button>
                  </div>
                </div>
                {[0, 1].map((i) => (
                  <PropertyCardSkeleton key={i} />
                ))}
              </div>
            ) : listings.items.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-8 text-center">
                <span aria-hidden="true" className="mb-2 flex size-16 items-center justify-center rounded-full bg-primary-tint text-primary-text">
                  <SearchX className="size-7" strokeWidth={1.75} />
                </span>
                <p className="text-lg font-semibold">{t("list.emptyTitle")}</p>
                {narrowing.length > 0 ? (
                  // Filters narrow the results: name them, each removable (zooming out would not help a "near me" or area search).
                  <div data-testid="empty-filtered" className="flex w-full flex-col gap-3">
                    <p className="text-sm text-muted">{t("list.emptyFiltered")}</p>
                    <ul className="flex flex-col gap-2 text-start">
                      {narrowing.map((key) => (
                        <li key={key} className="flex items-center justify-between gap-3 rounded-aq-md border border-border bg-card px-3 py-2">
                          <span data-filter={key} className="rounded-full border border-primary bg-primary-tint px-3 py-1 text-sm font-semibold text-primary-text">
                            {t(`list.narrowing.${key}`)}
                          </span>
                          <TextButton onClick={() => onRemoveFilter(key)} aria-label={t("list.removeFilter", { filter: t(`list.narrowing.${key}`) })}>
                            {t("list.remove")}
                          </TextButton>
                        </li>
                      ))}
                    </ul>
                    <Button onClick={onClearAll} className="w-full">
                      {t("list.clearAll")}
                    </Button>
                  </div>
                ) : (
                  // Only the map view limits the results.
                  <p className="text-sm text-muted">{t("list.empty")}</p>
                )}
              </div>
            ) : (
              // Under "newest" the cards are grouped under day headers (SPEC §5.7); the order never changes.
              (sort === "newest" ? groupByDay(listings.items, timeZone) : [{ key: null, items: listings.items }]).map((run, n) => {
                const label = sort === "newest" && run.key ? dayLabel(run.key, new Date(), timeZone, locale) : null;
                return (
                  <div key={run.key ?? `run-${n}`} className="mb-3 last:mb-0">
                    {label && (
                      <h2 data-day-header className="sticky top-0 z-10 -mx-1 mb-2 bg-surface/95 px-1 lg:bg-background/95 py-1 text-sm font-semibold text-muted backdrop-blur">
                        {label.kind === "date" ? label.text : t(`list.day.${label.kind}`)}
                      </h2>
                    )}
                    <ul className="grid grid-cols-1 gap-3">
                      {run.items.map((item) => (
                        <li key={item.building ? `b-${item.building.groupId}` : item.id}>
                          {item.building ? (
                            // A building with 2+ matching units: one card, placed by its best unit (SPEC §5.4).
                            <BuildingCard
                              item={item}
                              filters={filters}
                              q={q}
                              currencyDecimals={currencyDecimals}
                              active={item.building.groupId === hoveredGroupId || item.building.groupId === selectedGroupId}
                            />
                          ) : (
                            <ListingCard item={item} currencyDecimals={currencyDecimals} active={item.id === hoveredId || item.id === selectedId} onHover={setHovered} />
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })
            )}

            {pages > 1 && (
              <nav className="mt-4 flex items-center justify-between gap-2 text-sm" aria-label={t("list.pageOf", { page: listings.page, pages })}>
                <Button variant="secondary" size="sm" disabled={listings.page <= 1} onClick={() => onPage(listings.page - 1)}>
                  {t("list.previous")}
                </Button>
                <span className="text-muted">{t("list.pageOf", { page: listings.page, pages })}</span>
                <Button variant="secondary" size="sm" disabled={listings.page >= pages} onClick={() => onPage(listings.page + 1)}>
                  {t("list.next")}
                </Button>
              </nav>
            )}
          </>
        )}
      </div>

      {/* Neutrality (SPEC §14.4): one calm line in the panel's footer, outside the scrolling list, so it never scrolls
          away and never covers a card. */}
      <p data-neutral-note className="flex shrink-0 items-center gap-1.5 border-t border-border px-4 py-2 text-xs text-muted">
        <ShieldCheck aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
        {/* One line: the sentence shortens with an ellipsis (its full text in the title) and the link always shows. */}
        <span className="min-w-0 truncate" title={t("map.neutralNote")}>
          {t("map.neutralNote")}
        </span>
        <Link to={`/${locale}/how-we-order`} className="shrink-0 font-medium text-primary-text underline-offset-2 hover:underline">
          {t("map.howWeOrder")}
        </Link>
      </p>
    </section>
  );
}
