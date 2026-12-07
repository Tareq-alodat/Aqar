import { RateLimitedError } from "./api";
import type { AreaSummary, ViewChange } from "./types";

/**
 * The address path (breadcrumb) for the map centre (SPEC §5.2), loaded from /api/v1/areas/at.
 *
 * - **Latest move wins:** each move aborts the previous request, and a reply that arrives after a
 *   newer move is ignored, so a late answer can never overwrite a newer breadcrumb.
 * - **429:** retried after Retry-After (for the same, still latest view). Meanwhile only the
 *   country is shown.
 * - **Any other error:** only the country is shown (an empty path), never the previous area.
 */
export interface PathLoaderDeps {
  fetchPath(view: ViewChange, signal: AbortSignal): Promise<AreaSummary[]>;
  onPath(path: AreaSummary[]): void;
  setTimer?(fn: () => void, ms: number): unknown;
  clearTimer?(handle: unknown): void;
}

export interface PathLoader {
  load(view: ViewChange): void;
  dispose(): void;
}

export function createPathLoader(deps: PathLoaderDeps): PathLoader {
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  let seq = 0;
  let controller: AbortController | null = null;
  let retry: unknown = null;

  function cancel() {
    controller?.abort();
    controller = null;
    if (retry !== null) clearTimer(retry);
    retry = null;
  }

  function load(view: ViewChange) {
    cancel();
    const id = ++seq;
    const current = new AbortController();
    controller = current;
    deps
      .fetchPath(view, current.signal)
      .then((path) => {
        if (id === seq) deps.onPath(path);
      })
      .catch((error: unknown) => {
        // Outdated (a newer move, or disposed) or aborted: never touch the breadcrumb.
        if (id !== seq || current.signal.aborted || (error as Error)?.name === "AbortError") return;
        deps.onPath([]);
        if (error instanceof RateLimitedError) {
          retry = setTimer(() => {
            retry = null;
            if (id === seq) load(view);
          }, error.retryAfterS * 1000);
        }
      });
  }

  return {
    load,
    dispose() {
      seq++;
      cancel();
    },
  };
}
