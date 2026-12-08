import { RuleTester } from "eslint";
import { describe, it } from "vitest";
import rule from "./no-raw-button";

RuleTester.describe = describe;
RuleTester.it = it;

new RuleTester({ languageOptions: { ecmaVersion: 2023, sourceType: "module", parserOptions: { ecmaFeatures: { jsx: true } } } }).run("aqar/no-raw-button", rule, {
  valid: [
    { code: `const a = <button type="button" onClick={f}>x</button>;` },
    { code: `const a = <Button className="shadow-lg">x</Button>;` },
    { code: `const a = <IconButton label="x" className="relative" />;` },
    { code: `const a = <div className="rounded-lg" />;` },
  ],
  invalid: [
    { code: `const a = <button type="button" className="rounded-lg px-3">x</button>;`, errors: [{ messageId: "raw" }] },
    { code: "const a = <button className={`p-2 ${on ? 'a' : 'b'}`}>x</button>;", errors: [{ messageId: "raw" }] },
    { code: `const a = <button style={{ top: 0 }}>x</button>;`, errors: [{ messageId: "raw" }] },
  ],
});
