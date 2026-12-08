import type { Rule } from "eslint";
import type * as ESTree from "estree";

/**
 * A button with its own styling is a primitive's job (SPEC §14.3, UI-1d): in the folders this rule is switched on for
 * (`eslint.config.ts`), every `<button>` with a `className` or `style` is an error. Use `Button`, `IconButton`,
 * `TextButton`, `Chip` or `Segmented` from `~/kernel`, which carry the size, focus ring and colours. A real exception
 * (a photo thumbnail that is itself the control) says why with `eslint-disable-next-line aqar/no-raw-button -- reason`.
 */
const rule: Rule.RuleModule = {
  meta: {
    type: "problem",
    schema: [],
    messages: { raw: "A raw <button> with its own styling: use Button, IconButton, TextButton, Chip or Segmented from ~/kernel (SPEC §14.3)." },
  },
  create(context) {
    return {
      JSXOpeningElement(node: ESTree.Node) {
        const el = node as unknown as { name: { type: string; name?: string }; attributes: Array<{ type: string; name?: { name?: string } }> };
        if (el.name.type !== "JSXIdentifier" || el.name.name !== "button") return;
        const styled = el.attributes.some((a) => a.type === "JSXAttribute" && (a.name?.name === "className" || a.name?.name === "class" || a.name?.name === "style"));
        if (styled) context.report({ node, messageId: "raw" });
      },
    };
  },
};

export default rule;
