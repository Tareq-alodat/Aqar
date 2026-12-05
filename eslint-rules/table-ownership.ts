import type { Rule } from "eslint";
import path from "node:path";
import { areaOf, TABLE_OWNERS } from "../scripts/architecture/moduleMap";
import { findTableUses, tableRulesApply } from "../scripts/architecture/tables";

/**
 * aqar/table-ownership (docs/architecture/modules.md §3.2, §5): a file may name only its own module's tables
 * in Knex calls and SQL. Other modules' data goes through the owner's functions or read builders; kernel
 * tables through kernel functions. A warning until the last M-arch move, then an error. The same scanner
 * counts these in `npm run check:architecture`.
 */
const rule: Rule.RuleModule = {
  meta: {
    type: "problem",
    docs: { description: "A module reads and writes only its own tables (docs/architecture/modules.md)." },
    schema: [],
    messages: {
      foreign: "Table `{{table}}` belongs to the {{owner}} module, not {{area}}: use the owner's functions or read builders (docs/architecture/modules.md §3.2).",
    },
  },
  create(context) {
    const file = path.relative(context.cwd, context.filename).replace(/\\/g, "/");
    if (!tableRulesApply(file)) return {};
    const area = areaOf(file);
    if (!area || area === "tooling") return {};
    return {
      Program(node) {
        for (const use of findTableUses(context.sourceCode.text)) {
          const owner = TABLE_OWNERS.get(use.table);
          if (!owner || owner === area) continue;
          context.report({
            node,
            loc: { start: { line: use.line, column: 0 }, end: { line: use.line, column: 1 } },
            messageId: "foreign",
            data: { table: use.table, owner, area },
          });
        }
      },
    };
  },
};

export default rule;
