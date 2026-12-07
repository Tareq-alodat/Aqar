import { afterEach, describe, expect, it, vi } from "vitest";
import type { StaffDirectory } from "./ports";

const fake = (isActive: boolean): StaffDirectory => ({
  isActiveSupervisor: async () => isActive,
  workContact: async () => null,
  assignable: async () => [],
  canTake: async () => false,
  findAssignee: async () => null,
  availability: async () => ({ onLeave: false, leaveUntil: null, atCapacity: false, openListings: 0, maxOpenListings: 0 }),
});

afterEach(() => {
  vi.resetModules();
  delete (globalThis as Record<symbol, unknown>)[Symbol.for("aqar.ports.staffDirectory")];
});

describe("StaffDirectory port registry", () => {
  it("throws at first use when nothing was registered", async () => {
    const { staffDirectory } = await import("./ports");
    expect(() => staffDirectory()).toThrow(/not registered/);
  });

  it("is shared by every copy of the module (the build and Vite load their own)", async () => {
    const first = await import("./ports");
    first.registerStaffDirectory(fake(true));
    vi.resetModules();
    const second = await import("./ports");
    expect(second).not.toBe(first);
    expect(second.staffDirectory()).toBe(first.staffDirectory());
  });

  it("returns the registered implementation", async () => {
    const { registerStaffDirectory, staffDirectory } = await import("./ports");
    const impl = fake(true);
    registerStaffDirectory(impl);
    expect(staffDirectory()).toBe(impl);
  });

  it("getStaffAccess fails loudly for a supervisor when unregistered, and never asks the port for the super_admin", async () => {
    const { getStaffAccess } = await import("./services/scopeService");
    const db = {} as never;
    await expect(getStaffAccess(db, { id: 1, role: "super_admin" })).resolves.toBe("ok");
    await expect(getStaffAccess(db, { id: 1, role: "owner" })).resolves.toBe("forbidden");
    await expect(getStaffAccess(db, { id: 1, role: "supervisor" })).rejects.toThrow(/not registered/);
  });

  it("getStaffAccess follows the registered port for a supervisor", async () => {
    const { registerStaffDirectory } = await import("./ports");
    const { getStaffAccess } = await import("./services/scopeService");
    registerStaffDirectory(fake(true));
    await expect(getStaffAccess({} as never, { id: 1, role: "supervisor" })).resolves.toBe("ok");
    await expect(getStaffAccess({} as never, { id: 1, role: "supervisor", mustChangePassword: true })).resolves.toBe("password");
    registerStaffDirectory(fake(false));
    await expect(getStaffAccess({} as never, { id: 1, role: "supervisor" })).resolves.toBe("forbidden");
  });
});
