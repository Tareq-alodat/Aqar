import { describe, expect, it } from "vitest";
import { findTableUses, tableRulesApply } from "../scripts/architecture/tables";
import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import rule from "./table-ownership";

/** aqar/table-ownership: the scanner and the rule (docs/architecture/modules.md §3.2). */

describe("table scanner", () => {
  it("finds Knex calls, aliases and SQL, one per table and line", () => {
    const src = [
      'await db("properties").where({ id });',
      'trx("users as u").join("admin_areas as a", "a.id", "u.area");',
      "db.raw(`SELECT 1 FROM supervisor_profiles sp JOIN users u ON u.id = sp.user_id`);",
      'q.update("x"); // not a table',
      'db("propertiesX")',
    ].join("\n");
    expect(findTableUses(src)).toEqual([
      { table: "properties", line: 1 },
      { table: "users", line: 2 },
      { table: "admin_areas", line: 2 },
      { table: "supervisor_profiles", line: 3 },
      { table: "users", line: 3 },
    ]);
  });

  it("applies to server code and *.server.ts, not to migrations, seeds or tests", () => {
    expect(tableRulesApply("server/modules/search/services/searchService.ts")).toBe(true);
    expect(tableRulesApply("app/modules/listings/listing.server.ts")).toBe(true);
    expect(tableRulesApply("server/kernel/db/migrations/20261126000600_properties.ts")).toBe(false);
    expect(tableRulesApply("server/db/seeds/01_dev_data.ts")).toBe(false);
    expect(tableRulesApply("server/modules/search/api/search.db.test.ts")).toBe(false);
    expect(tableRulesApply("app/modules/search/components/MapView.tsx")).toBe(false);
  });
});

describe("aqar/table-ownership", () => {
  const lint = (filename: string, code: string) => {
    const linter = new Linter({ cwd: process.cwd() });
    return linter.verify(
      code,
      [{ files: ["**/*.ts"], languageOptions: { parser: tseslint.parser }, plugins: { aqar: { rules: { "table-ownership": rule } } }, rules: { "aqar/table-ownership": "warn" } }],
      { filename: `${process.cwd()}/${filename}` },
    );
  };

  it("warns when a module names another module's table, with the owner", () => {
    const messages = lint("server/modules/search/services/searchService.ts", 'export const q = (db: any) => db("properties").join("admin_areas", "a", "b");');
    expect(messages.map((m) => m.message)).toEqual([
      expect.stringContaining("`properties` belongs to the listings module, not search"),
      expect.stringContaining("`admin_areas` belongs to the geo module, not search"),
    ]);
  });

  it("allows a module's own tables and ignores migrations", () => {
    expect(lint("server/modules/listings/services/listingService.ts", 'export const q = (db: any) => db("properties");')).toEqual([]);
    expect(lint("server/db/migrations/x.ts", 'export const q = (db: any) => db("users");')).toEqual([]);
  });
});
