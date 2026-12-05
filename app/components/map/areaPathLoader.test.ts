import { describe, expect, it, vi } from "vitest";
import { HttpError, RateLimitedError } from "./api";
import { createPathLoader } from "./areaPathLoader";
import type { AreaSummary, ViewChange } from "./types";

/** Breadcrumb loading (SPEC §5.2): latest move wins, errors never leave a stale area, 429 retries. */

const area = (id: number, nameEn: string): AreaSummary => ({ id, parentId: null, level: "governorate", nameAr: nameEn, nameEn, bbox: [35, 32, 36, 33] });
const view = (lng: number, lat: number): ViewChange => ({ lng, lat, zoom: 9, bbox: [lng - 0.1, lat - 0.1, lng + 0.1, lat + 0.1] });

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("area path loader", () => {
  it("shows the path for the latest move", async () => {
    const onPath = vi.fn();
    const loader = createPathLoader({ fetchPath: async () => [area(5, "Ajloun")], onPath });
    loader.load(view(35.74696, 32.34148));
    await flush();
    expect(onPath).toHaveBeenLastCalledWith([area(5, "Ajloun")]);
  });

  it("ignores an out-of-order response: a late reply can't overwrite a newer breadcrumb", async () => {
    const first = deferred<AreaSummary[]>();
    const second = deferred<AreaSummary[]>();
    const replies = [first, second];
    const signals: AbortSignal[] = [];
    const onPath = vi.fn();
    const loader = createPathLoader({
      fetchPath: (_v, signal) => {
        signals.push(signal);
        return replies.shift()!.promise;
      },
      onPath,
    });
    loader.load(view(35.85, 32.55)); // Irbid
    loader.load(view(35.74696, 32.34148)); // Ajloun
    expect(signals[0]!.aborted).toBe(true);
    second.resolve([area(5, "Ajloun")]);
    await flush();
    // The older request answers last (a server that ignored the abort).
    first.resolve([area(3, "Irbid")]);
    await flush();
    expect(onPath.mock.calls).toEqual([[[area(5, "Ajloun")]]]);
  });

  it("a failed request never leaves the old area: only the country is shown", async () => {
    const onPath = vi.fn();
    let fail = false;
    const loader = createPathLoader({
      fetchPath: async () => {
        if (fail) throw new HttpError(500);
        return [area(3, "Irbid")];
      },
      onPath,
    });
    loader.load(view(35.85, 32.55));
    await flush();
    expect(onPath).toHaveBeenLastCalledWith([area(3, "Irbid")]);
    fail = true;
    loader.load(view(35.74696, 32.34148));
    await flush();
    expect(onPath).toHaveBeenLastCalledWith([]);
    // A network error too.
    const network = createPathLoader({ fetchPath: async () => Promise.reject(new TypeError("Failed to fetch")), onPath });
    network.load(view(35.9, 31.9));
    await flush();
    expect(onPath).toHaveBeenLastCalledWith([]);
  });

  it("on a 429 shows only the country and retries after Retry-After for the same view", async () => {
    const onPath = vi.fn();
    const timers: Array<{ fn: () => void; ms: number }> = [];
    const fetchPath = vi.fn<(v: ViewChange, s: AbortSignal) => Promise<AreaSummary[]>>().mockRejectedValueOnce(new RateLimitedError(7)).mockResolvedValueOnce([area(5, "Ajloun")]);
    const loader = createPathLoader({ fetchPath, onPath, setTimer: (fn, ms) => timers.push({ fn, ms }), clearTimer: () => {} });
    const v = view(35.74696, 32.34148);
    loader.load(v);
    await flush();
    expect(onPath).toHaveBeenLastCalledWith([]);
    expect(timers).toEqual([{ fn: expect.any(Function), ms: 7000 }]);
    timers[0]!.fn();
    await flush();
    expect(fetchPath).toHaveBeenLastCalledWith(v, expect.any(AbortSignal));
    expect(onPath).toHaveBeenLastCalledWith([area(5, "Ajloun")]);
  });

  it("a newer move cancels a pending 429 retry", async () => {
    const onPath = vi.fn();
    const cleared: unknown[] = [];
    let handle = 0;
    const fetchPath = vi.fn<(v: ViewChange, s: AbortSignal) => Promise<AreaSummary[]>>().mockRejectedValueOnce(new RateLimitedError(5)).mockResolvedValue([area(3, "Irbid")]);
    const loader = createPathLoader({ fetchPath, onPath, setTimer: () => ++handle, clearTimer: (h) => cleared.push(h) });
    loader.load(view(35.74696, 32.34148));
    await flush();
    loader.load(view(35.85, 32.55));
    await flush();
    expect(cleared).toEqual([1]);
    expect(onPath).toHaveBeenLastCalledWith([area(3, "Irbid")]);
  });

  it("ignores aborts and anything after dispose", async () => {
    const onPath = vi.fn();
    const pending = deferred<AreaSummary[]>();
    const loader = createPathLoader({ fetchPath: () => pending.promise, onPath });
    loader.load(view(35.9, 31.9));
    loader.dispose();
    pending.reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
    await flush();
    expect(onPath).not.toHaveBeenCalled();
  });
});
