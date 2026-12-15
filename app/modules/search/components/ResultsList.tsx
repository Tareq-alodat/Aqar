import { X } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { ListingCard } from "~/modules/listings";
import { Button, PropertyCardSkeleton, selectClasses, TextButton, useT } from "~/kernel";
import { SORTS, type NarrowingFilter, type Sort } from "~/modules/search/schemas/mapSearch";
import { useMapUi } from "~/modules/search/mapUiStore";
import type { SearchFilters } from "~/modules/search/schemas/mapSearch";
import { BuildingCard } from "./Building";
import type { ListingsPage } from "./types";

interface ResultsListProps {
  /** Where the results are: the deepest area in view, else the country ("Homes in Khalda"). */
  place: string;
  listings: ListingsPage;
  total: number;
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
}: ResultsListProps) {
  const t = useT();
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
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 id="results-heading" className="truncate text-base font-semibold">
            {t("discover.resultsIn", { place })}
          </h2>
          <p className="mt-1" aria-live="polite">
            <span data-results-count className="inline-flex min-h-6 items-center rounded-full bg-primary-tint px-2 text-xs font-semibold text-primary-text">
              {error ? t("list.loadError") : t(searching ? "map.resultsCountSearch" : "map.resultsCount", { count: total })}
            </span>
          </p>
        </div>
        <label htmlFor={sortId} className="flex items-center gap-2 text-sm">
          <span className="text-muted">{t("list.sort")}</span>
          <select
            id={sortId}
            name="sort"
            value={sort}
            onChange={(e) => onSort(e.target.value as Sort)}
            className={selectClasses("max-w-44")}
          >
            {SORTS.filter((s) => hasQuery || s !== "relevance").map((s) => (
              <option key={s} value={s}>
                {t(`list.sorts.${s}`)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {truncated && <p className="mx-4 mt-3 rounded-lg bg-card px-3 py-2 text-xs text-muted">{t("map.truncated")}</p>}

      <div ref={scrollRef} className={`flex-1 overflow-y-auto px-4 py-3 transition-opacity ${loading ? "opacity-60" : ""}`} aria-busy={loading || undefined}>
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
          <div role="alert" className="flex flex-col items-center gap-3 py-10 text-center text-sm">
            <p className="text-error-text">{t("list.loadError")}</p>
            <Button size="sm" onClick={onRetry}>
              {t("list.retry")}
            </Button>
          </div>
        ) : listings.items.length === 0 ? (
          narrowing.length > 0 ? (
            // Filters narrow the results: name them (zooming out would not help a "near me" or area search).
            <div data-testid="empty-filtered" className="flex flex-col items-center gap-3 py-10 text-center text-sm">
              <p className="text-muted">{t("list.emptyFiltered")}</p>
              <ul className="flex flex-wrap justify-center gap-2">
                {narrowing.map((key) => (
                  <li key={key}>
                    <Button
                      variant="secondary"
                      size="sm"
                      pill
                      data-filter={key}
                      onClick={() => onRemoveFilter(key)}
                      aria-label={t("list.removeFilter", { filter: t(`list.narrowing.${key}`) })}
                    >
                      {t(`list.narrowing.${key}`)}
                      <X aria-hidden="true" className="size-3.5" />
                    </Button>
                  </li>
                ))}
              </ul>
              <TextButton onClick={onClearAll} className="font-semibold">
                {t("list.clearAll")}
              </TextButton>
            </div>
          ) : (
            // Only the map view limits the results.
            <p className="py-10 text-center text-sm text-muted">{t("list.empty")}</p>
          )
        ) : (
          <ul className="grid grid-cols-1 gap-3">
            {listings.items.map((item) => (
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
      </div>
    </section>
  );
}
