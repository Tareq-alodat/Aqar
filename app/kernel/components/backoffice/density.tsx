import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { Segmented } from "~/kernel/components/ui/Chip";
import { cx } from "~/kernel/components/ui/classes";
import { useT } from "~/kernel/i18n/useT";
import { BACKOFFICE_DENSITY_COOKIE, DEFAULT_BACKOFFICE_DENSITY, type BackofficeDensity } from "~/kernel/shared/schemas/density";

/**
 * Back-office row density (SPEC §14.10, UI-4): the queues are tables with 52 px rows by default and 40 px rows
 * as an option. The shell reads the cookie in its loader and provides the value; the toggle writes the cookie
 * and switches at once. Size only: no list changes what it shows.
 */

const DensityContext = createContext<{ density: BackofficeDensity; setDensity(d: BackofficeDensity): void }>({
  density: DEFAULT_BACKOFFICE_DENSITY,
  setDensity: () => {},
});

const ONE_YEAR = 60 * 60 * 24 * 365;

export function BackofficeDensityProvider({ initial, children }: { initial: BackofficeDensity; children: ReactNode }) {
  const [density, setState] = useState(initial);
  const setDensity = useCallback((d: BackofficeDensity) => {
    setState(d);
    // A display preference only (not a security setting): readable by the page so the switch is instant.
    document.cookie = `${BACKOFFICE_DENSITY_COOKIE}=${d}; path=/; max-age=${ONE_YEAR}; samesite=lax${location.protocol === "https:" ? "; secure" : ""}`;
  }, []);
  const value = useMemo(() => ({ density, setDensity }), [density, setDensity]);
  return <DensityContext.Provider value={value}>{children}</DensityContext.Provider>;
}

export function useBackofficeDensity() {
  return useContext(DensityContext);
}

/** Row heights: 52 px (`h-13`) by default, 40 px (`h-10`) compact. The only source of a queue row's height. */
export const BO_ROW_HEIGHT: Record<BackofficeDensity, string> = { default: "h-13", compact: "h-10" };
/** Thumbnail per density: it always fits inside the row with breathing room. */
export const BO_THUMB: Record<BackofficeDensity, string> = { default: "h-8.5 w-11", compact: "h-7 w-9" };

/** The queue table: full width, sticky muted header, hairline rows, calm hover. */
export const BO_TABLE = "w-full border-collapse text-sm";
export const BO_TH =
  "sticky top-0 z-10 h-9.5 whitespace-nowrap border-b border-border bg-surface px-2 text-start first:ps-3 last:pe-3 text-xs font-semibold text-muted";
export function boCellClasses(density: BackofficeDensity, className?: string): string {
  return cx(BO_ROW_HEIGHT[density], "whitespace-nowrap border-b border-border px-2 align-middle first:ps-3 last:pe-3", className);
}
/** A body row: hover is a surface tint, never a colour or a lift. */
export const BO_ROW = "transition-colors duration-150 hover:bg-surface motion-reduce:transition-none";
/** The scroll frame around a queue table (wide tables scroll sideways on narrow screens). `relative` keeps the
 * screen-reader-only texts inside it, so they never widen the page. */
export const BO_TABLE_FRAME = "relative overflow-x-auto rounded-aq-lg border border-border bg-card";

/** The "Row density" switch shown above each queue. */
export function DensityToggle({ className }: { className?: string }) {
  const t = useT();
  const { density, setDensity } = useBackofficeDensity();
  return (
    <Segmented
      label={t("backoffice.density.label")}
      value={density}
      onChange={setDensity}
      className={className}
      options={[
        { value: "default", label: t("backoffice.density.default") },
        { value: "compact", label: t("backoffice.density.compact") },
      ]}
    />
  );
}
