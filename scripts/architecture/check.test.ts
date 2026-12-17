import { describe, expect, it } from "vitest";
import { analyze, newViolations, regressions, testAssignmentProblems, type Counts, type Edge } from "./check";
import { areaOf, testProjects, TESTS } from "./moduleMap";

/** The architecture rules (docs/architecture/modules.md §3, §5) on hand-made edges. */

describe("module map", () => {
  it("places today's files in their modules (first match wins)", () => {
    expect(areaOf("server/modules/search/services/searchService.ts")).toBe("search");
    expect(areaOf("app/modules/search/components/MapView.tsx")).toBe("search");
    expect(areaOf("app/kernel/components/map/mapStyle.ts")).toBe("kernel"); // the map UI kit
    expect(areaOf("server/modules/moderation/services/moderationService.ts")).toBe("moderation");
    expect(areaOf("app/modules/organizations/routes/backoffice-agents.tsx")).toBe("organizations");
    expect(areaOf("app/routes/backoffice.tsx")).toBe("composition");
    expect(areaOf("server/app/createServer.ts")).toBe("composition");
    expect(areaOf("server/kernel/services/auditService.ts")).toBe("kernel");
    expect(areaOf("scripts/check-client-bundle.ts")).toBe("tooling");
    expect(areaOf("server/db/seeds/01_dev_data.ts")).toBe("tooling");
  });

  it("splits each module's tests into unit and db projects", () => {
    const unit = testProjects("unit");
    const db = testProjects("db");
    expect(unit.find((p) => p.name === "search")?.include).toContain("app/modules/search/components/mapClient.test.ts");
    expect(db.find((p) => p.name === "search")?.include).toContain("server/modules/search/api/search.db.test.ts");
    expect(unit.flatMap((p) => p.include).every((f) => !f.endsWith(".db.test.ts"))).toBe(true);
    const all = Object.values(TESTS).flat();
    expect(unit.flatMap((p) => p.include).length + db.flatMap((p) => p.include).length).toBe(all.length);
  });
});

describe("rules", () => {
  it("counts deep imports against the importing module, and kernel → module separately", () => {
    const a = analyze(
      [
        { from: "server/modules/moderation/services/moderationService.ts", to: "server/modules/listings/services/listingService.ts" }, // moderation → listings internals
        { from: "server/modules/search/services/searchService.ts", to: "server/kernel/services/auditService.ts" }, // search → kernel internals
        { from: "server/kernel/services/auditService.ts", to: "server/modules/search/services/searchService.ts" }, // kernel → module
        { from: "server/modules/listings/services/listingService.ts", to: "server/modules/listings/services/submissionService.ts" }, // same module
        { from: "scripts/x.ts", to: "server/modules/search/services/searchService.ts" }, // tooling: outside the rules
      ],
      [],
    );
    expect(a.counts["deep-import"]).toEqual({ moderation: 1, search: 1 });
    expect(a.counts["kernel-imports-module"]).toEqual({ kernel: 1 });
  });

  it("flags server code importing app files other than a module's shared entry or the kernel's shared folder", () => {
    const a = analyze(
      [
        { from: "server/modules/listings/services/listingService.ts", to: "app/modules/listings/propertyTypes.ts" },
        { from: "server/modules/listings/services/listingService.ts", to: "app/modules/listings/shared.ts" },
        { from: "server/modules/listings/services/listingService.ts", to: "app/kernel/shared/geo.ts" },
      ],
      [],
    );
    expect(a.counts["server-imports-app"]).toEqual({ listings: 1 });
  });

  it("finds module cycles (one group per strongly connected set)", () => {
    const a = analyze(
      [
        { from: "server/modules/moderation/services/moderationService.ts", to: "server/modules/listings/services/listingService.ts" },
        { from: "server/modules/listings/services/listingService.ts", to: "server/modules/moderation/services/assignmentService.ts" },
        { from: "server/modules/search/services/searchService.ts", to: "server/modules/listings/services/listingService.ts" },
      ],
      [],
    );
    expect(a.details["module-cycle"]).toEqual(["listings <-> moderation"]);
  });

  it("counts table uses outside the owner", () => {
    const a = analyze(
      [],
      [
        { file: "server/modules/search/services/searchService.ts", table: "properties", line: 3 },
        { file: "server/modules/listings/services/listingService.ts", table: "properties", line: 4 },
        { file: "server/kernel/services/scopeService.ts", table: "agent_applications", line: 9 },
      ],
    );
    expect(a.counts["table-ownership"]).toEqual({ search: 1, kernel: 1 });
  });
});

describe("baseline", () => {
  const zero = (): Counts => ({ "deep-import": {}, "kernel-imports-module": {}, "server-imports-app": {}, "table-ownership": {}, "module-cycle": {}, "properties-offer-column": {} });
  it("allows the same or lower counts, refuses any increase", () => {
    const base = { ...zero(), "deep-import": { listings: 10 } };
    expect(regressions({ ...zero(), "deep-import": { listings: 9 } }, base)).toEqual([]);
    expect(regressions({ ...zero(), "deep-import": { listings: 11, search: 1 } }, base)).toEqual(["deep-import / listings: 11 (baseline 10)", "deep-import / search: 1 (baseline 0)"]);
  });

  it("counts a read of an offer column of properties (OR-0c) against an empty baseline", () => {
    const a = analyze([], [], [{ file: "server/modules/search/services/searchService.ts", column: "price", line: 7 }]);
    expect(a.details["properties-offer-column"]).toEqual(["server/modules/search/services/searchService.ts:7 properties.price"]);
    expect(regressions(a.counts, zero())).toEqual(["properties-offer-column / search: 1 (baseline 0)"]);
    expect(newViolations(a.keys, undefined)).toEqual(["new properties-offer-column: server/modules/search/services/searchService.ts properties.price"]);
  });

  it("requires every test file in exactly one module's list", () => {
    const all = Object.values(TESTS).flat();
    expect(testAssignmentProblems(all)).toEqual([]);
    expect(testAssignmentProblems([...all, "server/new.test.ts"])).toEqual(["test not in any module's list (scripts/architecture/moduleMap.ts TESTS): server/new.test.ts"]);
  });
});

describe("allow-list", () => {
  const edge = { from: "server/modules/moderation/services/moderationService.ts", to: "server/modules/listings/services/listingService.ts" };
  const use = { file: "server/modules/search/services/searchService.ts", table: "properties", line: 3 };

  it("accepts exactly the violations it lists, whatever their line numbers", () => {
    const a = analyze([edge], [use]);
    expect(newViolations(a.keys, a.keys)).toEqual([]);
    const moved = analyze([edge], [{ ...use, line: 99 }]);
    expect(newViolations(moved.keys, a.keys)).toEqual([]);
  });

  it("fails on a new violation even when the count stays the same (one fixed, another added)", () => {
    const allowed = analyze([edge], []);
    const swapped = analyze([{ from: "server/modules/search/services/searchService.ts", to: "server/modules/listings/services/listingService.ts" }], []);
    expect(swapped.counts["deep-import"]).toEqual({ search: 1 });
    expect(regressions(swapped.counts, { "deep-import": { moderation: 1, search: 1 } } as never)).toEqual([]);
    expect(newViolations(swapped.keys, allowed.keys)).toEqual([expect.stringContaining("new deep-import: server/modules/search/services/searchService.ts")]);
  });

  it("fails on a new table-ownership site, and on one more use in a listed file and table", () => {
    const allowed = analyze([], [use]);
    expect(newViolations(analyze([], [use, { ...use, file: "server/modules/search/services/other.ts" }]).keys, allowed.keys)).toHaveLength(1);
    expect(newViolations(analyze([], [use, { ...use, line: 8 }]).keys, allowed.keys)).toEqual([expect.stringContaining("(2 uses, 1 allowed)")]);
  });

  it("fails on a new kernel → module import and on a cycle that grows or appears", () => {
    expect(newViolations(analyze([{ from: "server/kernel/services/auditService.ts", to: "server/modules/search/index.ts" }], []).keys, undefined)).toEqual([expect.stringContaining("new kernel-imports-module")]);
    const two = (extra: Edge[]) => analyze([{ from: "server/modules/search/a.ts", to: "server/modules/listings/index.ts" }, { from: "server/modules/listings/b.ts", to: "server/modules/search/index.ts" }, ...extra], []);
    const allowed = two([]);
    expect(allowed.counts["module-cycle"]).toEqual({ all: 1 });
    expect(newViolations(allowed.keys, allowed.keys)).toEqual([]);
    const grown = two([{ from: "server/modules/identity/c.ts", to: "server/modules/search/index.ts" }, { from: "server/modules/listings/d.ts", to: "server/modules/identity/index.ts" }]);
    expect(grown.counts["module-cycle"]).toEqual({ all: 1 }); // the count alone would not notice
    expect(newViolations(grown.keys, allowed.keys).filter((m) => m.startsWith("new module-cycle"))).toHaveLength(1);
  });

  it("an empty or missing allow-list allows nothing", () => {
    const a = analyze([edge], [use]);
    expect(newViolations(a.keys, undefined)).toHaveLength(2);
    expect(newViolations(a.keys, {})).toHaveLength(2);
  });
});
