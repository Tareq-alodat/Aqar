import { RuleTester } from "eslint";
import { describe, expect, it } from "vitest";
import rule, { checkSpacingToken } from "./spacing-scale";

RuleTester.describe = describe;
RuleTester.it = it;

describe("checkSpacingToken", () => {
  it.each(["p-[13px]", "gap-[7px]", "md:hover:px-[18px]", "-mt-[5px]", "!ms-[3px]", "space-x-[9px]", "top-[2.5px]"])("flags %s", (t) => {
    expect(checkSpacingToken(t)).not.toBeNull();
  });
  it.each(["p-3", "gap-2.5", "px-4", "h-[46px]", "w-[468px]", "min-h-[44px]", "p-[1rem]", "text-[13px]", "rounded-[12px]", "ring-[3px]", "border-[1.5px]"])("accepts %s", (t) => {
    expect(checkSpacingToken(t)).toBeNull();
  });
});

new RuleTester({ languageOptions: { ecmaVersion: 2023, sourceType: "module", parserOptions: { ecmaFeatures: { jsx: true } } } }).run("aqar/spacing-scale", rule, {
  valid: [{ code: `const a = <div className="p-3 gap-4 h-[46px]" />;` }, { code: `const a = cn("px-4", on && "py-2");` }],
  invalid: [
    { code: `const a = <div className="p-[13px]" />;`, errors: [{ messageId: "arbitrary" }] },
    { code: "const a = <div className={`flex ${x} gap-[7px]`} />;", errors: [{ messageId: "arbitrary" }] },
    { code: `const a = clsx("flex", "mt-[5px]");`, errors: [{ messageId: "arbitrary" }] },
  ],
});
