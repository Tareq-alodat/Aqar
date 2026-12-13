import { useCallback, useEffect, useMemo, useRef } from "react";
import { useLocation, useNavigation, useSearchParams } from "react-router";
import { parseMapSearch, toSearchParams, type MapSearchState } from "~/modules/search/schemas/mapSearch";

/** How long a form submission holds map moves before `useNavigation` takes over. */
const SUBMIT_HOLD_MS = 1500;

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
 *
 * `useNavigation` reports a submission only once React renders it (the router's
 * state update is a transition), so a move in that gap would still cancel it: a
 * form submitted anywhere on the page holds the moves at once, for a short while
 * or until the router is idle again, whichever is later.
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
  const submitted = useRef(false);

  // Once the router has caught up with what we asked for, read from it again.
  useEffect(() => {
    if (pending.current === params.toString()) pending.current = null;
  }, [params]);

  const update = useCallback(
    (patch: Partial<MapSearchState>, options: { push?: boolean } = {}) => {
      if (!options.push && (busyNow.current || submitted.current)) {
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

  // Write the map move that waited, unless the page has moved on since.
  const flush = useCallback(() => {
    if (busyNow.current || submitted.current || !deferred.current) return;
    const { patch, from } = deferred.current;
    deferred.current = null;
    if (from === here.current) update(patch);
  }, [update]);

  // Track the router; once it is idle again, write the map move that waited.
  useEffect(() => {
    busyNow.current = busy;
    here.current = pathname + search;
    flush();
  }, [busy, flush, pathname, search]);

  // A form submission, noted before the router's state renders (see above).
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onSubmit = () => {
      submitted.current = true;
      clearTimeout(timer);
      timer = setTimeout(() => {
        submitted.current = false;
        flush();
      }, SUBMIT_HOLD_MS);
    };
    document.addEventListener("submit", onSubmit, true);
    return () => {
      document.removeEventListener("submit", onSubmit, true);
      clearTimeout(timer);
    };
  }, [flush]);

  return { state, update };
}
