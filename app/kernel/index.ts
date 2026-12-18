/**
 * The app kernel's UI entry (docs/architecture/modules.md §1.1): the UI kit (inputs, layout, back-office parts,
 * company legal details), hooks, i18n and formatting. Client-safe: no `*.server.ts` here (`index.server.ts`)
 * and not the map kit, which loads MapLibre (`map.ts`).
 */
export * from "./components/backoffice/parts";
export * from "./components/backoffice/density";
export * from "./components/layout/Brand";
export * from "./components/layout/Footer";
export * from "./components/layout/Header";
export * from "./components/layout/headerStyles";
export * from "./components/layout/StagingBanner";
export * from "./components/layout/UserMenu";
export * from "./components/legal/CompanyLegalDetails";
export * from "./components/ui/Badge";
export * from "./components/ui/Button";
export * from "./components/ui/Chip";
export * from "./components/ui/classes";
export * from "./components/ui/Menu";
export * from "./components/ui/PropertyCardSkeleton";
export * from "./components/ui/Skeleton";
export * from "./components/ui/TextField";
export * from "./components/ui/ThemeToggle";
export * from "./hooks/useActiveCountries";
export * from "./hooks/useAuth";
export * from "./hooks/useFeatureFlag";
export * from "./hooks/useMediaQuery";
export * from "./hooks/useOnMap";
export * from "./hooks/usePageCountry";
export * from "./hooks/useStaging";
export * from "./hooks/useTheme";
export * from "./i18n";
export * from "./i18n/translate";
export * from "./i18n/useT";
export * from "./utils/format";
export * from "./utils/revalidate";
export * from "./rootData";
export * from "./notifications/describe";
export * from "./notifications/registry";
