import { describe, expect, it } from "vitest";
import { analyze, regressions, testAssignmentProblems, type Counts } from "./check";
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
  const zero = (): Counts => ({ "deep-import": {}, "kernel-imports-module": {}, "server-imports-app": {}, "table-ownership": {}, "module-cycle": {} });
  it("allows the same or lower counts, refuses any increase", () => {
    const base = { ...zero(), "deep-import": { listings: 10 } };
    expect(regressions({ ...zero(), "deep-import": { listings: 9 } }, base)).toEqual([]);
    expect(regressions({ ...zero(), "deep-import": { listings: 11, search: 1 } }, base)).toEqual(["deep-import / listings: 11 (baseline 10)", "deep-import / search: 1 (baseline 0)"]);
  });

  it("requires every test file in exactly one module's list", () => {
    const all = Object.values(TESTS).flat();
    expect(testAssignmentProblems(all)).toEqual([]);
    expect(testAssignmentProblems([...all, "server/new.test.ts"])).toEqual(["test not in any module's list (scripts/architecture/moduleMap.ts TESTS): server/new.test.ts"]);
  });
});
