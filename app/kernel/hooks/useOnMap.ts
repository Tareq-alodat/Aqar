import { useMatches } from "react-router";

/**
 * The route id of the map page (the id of the `:country/map` route in `app/routes.ts`: its file path without the
 * extension; `useOnMap.test.ts` checks it stays in step with the route table).
 */
export const MAP_ROUTE_ID = "modules/search/routes/map";

/** True on the map page (the discovery page): the header marks "Explore properties" as the current page. */
export function useOnMap(): boolean {
  return useMatches().some((m) => m.id === MAP_ROUTE_ID);
}
