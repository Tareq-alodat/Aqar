/**
 * Search & map module — server entry (SPEC §5; docs/architecture/modules.md §1.5): the map search API (points,
 * cards, text search, areas, the breadcrumb) and the search service. It owns no tables: it reads listings and areas
 * through their owners. Other modules and the composition root import this module only from here.
 */
export { searchRouter, type SearchApiDeps } from "./api/search";
export { applyFilters, filtersFromQuery, selectCards, toCard, type CardRow, type ListingCard } from "./services/searchService";
