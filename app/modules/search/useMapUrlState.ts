import { useCallback, useEffect, useMemo, useRef } from "react";
import { useLocation, useNavigation, useSearchParams } from "react-router";
import { parseMapSearch, toSearchParams, type MapSearchState } from "~/modules/search/schemas/mapSearch";

/**
 * Map position, filters, sort, page and drawn polygon live in the URL
 * (SPEC §5.2, CLAUDE.md convention), so every view is shareable.
 * Map moves replace the history entry; filter changes push one (Back undoes them).
 *
 * Updates build on the latest URL this hook has asked for, not only on the
 * last rendered one: React Router passes the functional `setSearchParams` the
 * params of the last render, so a map move right after a filter change (e.g.
 * choosing an area fits the map) would otherwise drop that filter.
 *
 * A map move (a replace) while the router is busy — an action and the reload
 * after it, such as Log out from the header — waits until it is idle: written at
 * once, it would cancel that reload, and the loaders skip search-only changes
 * (`skipSearchOnlyRevalidation`), so the page would keep the old data (the header
 * still showing the user after logout). Filter changes (a push) go at once. If
 * the navigation lands somewhere else (a link), the waiting move is dropped: the
 * map follows the new URL and reports its own move.
 */
export function useMapUrlState() {
  const [params, setParams] = useSearchParams();
  const state = useMemo(() => parseMapSearch(params).state, [params]);
  const pending = useRef<string | null>(null);
  const busy = useNavigation().state !== "idle";
  const { pathname, search } = useLocation();
  const here = useRef(pathname + search);
  const busyNow = useRef(busy);
  const deferred = useRef<{ patch: Partial<MapSearchState>; from: string } | null>(null);

  // Once the router has caught up with what we asked for, read from it again.
  useEffect(() => {
    if (pending.current === params.toString()) pending.current = null;
  }, [params]);

  const update = useCallback(
    (patch: Partial<MapSearchState>, options: { push?: boolean } = {}) => {
      if (!options.push && busyNow.current) {
        deferred.current = { patch: { ...deferred.current?.patch, ...patch }, from: deferred.current?.from ?? here.current };
        return;
      }
      if (deferred.current) {
        patch = { ...deferred.current.patch, ...patch };
        deferred.current = null;
      }
      setParams(
        (prev) => {
          const base = pending.current !== null ? new URLSearchParams(pending.current) : prev;
          const next = toSearchParams({ ...parseMapSearch(base).state, ...patch });
          pending.current = next.toString();
          return next;
        },
        { replace: !options.push, preventScrollReset: true },
      );
    },
    [setParams],
  );

  // Track the router; once it is idle again, write the map move that waited.
  useEffect(() => {
    busyNow.current = busy;
    here.current = pathname + search;
    if (busy || !deferred.current) return;
    const { patch, from } = deferred.current;
    deferred.current = null;
    if (from === here.current) update(patch);
  }, [busy, update, pathname, search]);

  return { state, update };
}
