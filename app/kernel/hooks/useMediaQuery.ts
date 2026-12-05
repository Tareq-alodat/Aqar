import { useSyncExternalStore } from "react";

/**
 * Whether a media query matches (client only; false during SSR and hydration,
 * so the server markup and the first client render agree).
 */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mql = window.matchMedia(query);
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
