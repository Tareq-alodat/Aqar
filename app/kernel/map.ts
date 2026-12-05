/**
 * The app kernel's map kit (docs/architecture/modules.md §1.1): MapLibre style helpers, pin images and the
 * worker setup, used by search and listings. Imported only by map code (it loads MapLibre and its CSS).
 */
export * from "./components/map/mapSetup";
export * from "./components/map/mapStyle";
export * from "./components/map/pins";
