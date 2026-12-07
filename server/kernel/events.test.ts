import { afterEach, describe, expect, it, vi } from "vitest";

const KEY = Symbol.for("aqar.events.handlers");
const trx = {} as never;
const payload = { listingId: 1, listerId: 2, resubmit: false, chosenSupervisorId: null };

afterEach(() => {
  vi.resetModules();
  delete (globalThis as Record<symbol, unknown>)[KEY];
});

describe("domain events", () => {
  it("an event that needs a handler fails loudly when none is registered", async () => {
    const { emit } = await import("./events");
    await expect(emit(trx, "listing.submitted", payload)).rejects.toThrow(/No handler is registered for "listing.submitted"/);
  });

  it("runs the handlers one after the other, in registration order, with the payload and the transaction", async () => {
    const { emit, registerEventHandler } = await import("./events");
    const calls: string[] = [];
    let running = 0;
    const make = (name: string) => async (t: unknown, p: unknown) => {
      expect(t).toBe(trx);
      expect(p).toBe(payload);
      running++;
      expect(running).toBe(1); // never two at once
      await new Promise((r) => setTimeout(r, name === "a" ? 10 : 0));
      calls.push(name);
      running--;
    };
    registerEventHandler("listing.submitted", make("a"));
    registerEventHandler("listing.submitted", make("b"));
    registerEventHandler("listing.submitted", make("c"));
    await emit(trx, "listing.submitted", payload);
    expect(calls).toEqual(["a", "b", "c"]);
  });

  it("registering the same handler again does nothing", async () => {
    const { emit, registerEventHandler } = await import("./events");
    const handler = vi.fn(async () => {});
    registerEventHandler("listing.submitted", handler);
    registerEventHandler("listing.submitted", handler);
    await emit(trx, "listing.submitted", payload);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("a rejection stops the later handlers and reaches the publisher with its code", async () => {
    const { DomainEventRejected, emit, registerEventHandler } = await import("./events");
    const later = vi.fn(async () => {});
    registerEventHandler("listing.submitted", async () => {
      throw new DomainEventRejected("supervisor_unavailable");
    });
    registerEventHandler("listing.submitted", later);
    const error = await emit(trx, "listing.submitted", payload).catch((e) => e);
    expect(error).toBeInstanceOf(DomainEventRejected);
    expect(error.code).toBe("supervisor_unavailable");
    expect(later).not.toHaveBeenCalled();
  });

  it("is shared by every copy of the module (the build and Vite load their own)", async () => {
    const first = await import("./events");
    const handler = vi.fn(async () => {});
    first.registerEventHandler("listing.submitted", handler);
    vi.resetModules();
    const second = await import("./events");
    expect(second).not.toBe(first);
    await second.emit(trx, "listing.submitted", payload);
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
