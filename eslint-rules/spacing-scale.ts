import type { Rule } from "eslint";
import type * as ESTree from "estree";

/**
 * The white-space rule (SPEC §14.11): every gap comes from the spacing scale (4 px base: 2, 4, 8, 12, 16, 20, 24,
 * 32, 40, 48, 64 = Tailwind 0.5 … 16), so spacing utilities never take an arbitrary pixel value (`p-[13px]`,
 * `gap-[7px]`). Sizes (`h-[46px]`, `w-[468px]`) are not spacing and are not checked.
 *
 * Checked like `aqar/no-physical-direction`: string literals and template text in `className` / `class` JSX
 * attributes and in class-helper calls (cn, clsx, cva, twMerge, classNames).
 */
const CLASS_HELPERS = new Set(["cn", "clsx", "cva", "twMerge", "classNames"]);

const SPACING = "(?:p|px|py|ps|pe|pt|pb|m|mx|my|ms|me|mt|mb|gap|gap-x|gap-y|space-x|space-y|inset|inset-x|inset-y|start|end|top|bottom|scroll-m[a-z]?|scroll-p[a-z]?)";
const ARBITRARY_PX = new RegExp(`^-?${SPACING}-\\[-?\\d*\\.?\\d+px\\]$`);

/** The utility of a class token without variants (`md:hover:`) and the important marker; null when it is fine. */
export function checkSpacingToken(token: string): string | null {
  const base = token.slice(token.lastIndexOf(":") + 1).replace(/^!/, "").replace(/!$/, "");
  return ARBITRARY_PX.test(base) ? base : null;
}

const rule: Rule.RuleModule = {
  meta: {
    type: "suggestion",
    schema: [],
    messages: { arbitrary: "`{{token}}`: spacing comes from the scale of SPEC §14.2 (2, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64 px): use a scale utility (e.g. `p-3`), not an arbitrary pixel value." },
  },
  create(context) {
    function checkText(node: ESTree.Node, text: string) {
      for (const token of text.split(/\s+/)) {
        const bad = token && checkSpacingToken(token);
        if (bad) context.report({ node, messageId: "arbitrary", data: { token: bad } });
      }
    }
    function checkStrings(root: ESTree.Node) {
      const stack: unknown[] = [root];
      while (stack.length) {
        const n = stack.pop() as (ESTree.Node & Record<string, unknown>) | undefined;
        if (!n || typeof n !== "object") continue;
        if (n !== root && n.type === "CallExpression" && n.callee.type === "Identifier" && CLASS_HELPERS.has(n.callee.name)) continue;
        if (n.type === "Literal" && typeof n.value === "string") {
          checkText(n, n.value);
          continue;
        }
        if (n.type === "TemplateElement") {
          checkText(n, n.value.cooked ?? n.value.raw);
          continue;
        }
        for (const [key, value] of Object.entries(n)) {
          if (key === "parent" || key === "loc" || key === "range") continue;
          if (Array.isArray(value)) stack.push(...value);
          else if (value && typeof value === "object" && "type" in value) stack.push(value);
        }
      }
    }
    return {
      JSXAttribute(node: ESTree.Node) {
        const attr = node as unknown as { name: { type: string; name: unknown }; value: ESTree.Node | null };
        if (attr.name.type === "JSXIdentifier" && (attr.name.name === "className" || attr.name.name === "class") && attr.value) checkStrings(attr.value);
      },
      CallExpression(node) {
        if (node.callee.type === "Identifier" && CLASS_HELPERS.has(node.callee.name)) for (const arg of node.arguments) checkStrings(arg);
      },
    };
  },
};

export default rule;
