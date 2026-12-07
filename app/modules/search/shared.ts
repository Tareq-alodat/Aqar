/**
 * Search & map — isomorphic entry (docs/architecture/modules.md §1.5): the map search state schema (URL ↔ loader ↔
 * API) and the client-side mirrors of the /api/v1 map payloads. No React and no server code; the server may import
 * this module's app side only from here.
 */
export * from "./schemas/mapSearch";
export * from "./components/types";
