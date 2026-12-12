import css from "@eslint/css";
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import { tailwind4 } from "tailwind-csstree";
import tseslint from "typescript-eslint";
import noPhysicalDirection from "./eslint-rules/no-physical-direction";
import noRawButton from "./eslint-rules/no-raw-button";
import spacingScale from "./eslint-rules/spacing-scale";
import tableOwnership from "./eslint-rules/table-ownership";
import { SERVER_ONLY_IMPORT_REGEX } from "./scripts/serverOnly";

const aqar = { rules: { "no-physical-direction": noPhysicalDirection, "no-raw-button": noRawButton, "spacing-scale": spacingScale, "table-ownership": tableOwnership } };

/**
 * css/prefer-logical-properties also flags block-axis and size properties and
 * viewport units (width, top, margin-top, vh…). Those don't change between RTL
 * and LTR, so only left/right ones are enforced (CLAUDE.md rule 7).
 */
const CSS_ALLOWED_PHYSICAL_PROPERTIES = [
  "top", "bottom", "width", "height", "min-width", "max-width", "min-height", "max-height",
  "margin-top", "margin-bottom", "padding-top", "padding-bottom",
  "scroll-margin-top", "scroll-margin-bottom", "scroll-padding-top", "scroll-padding-bottom",
  "border-top", "border-top-color", "border-top-style", "border-top-width",
  "border-bottom", "border-bottom-color", "border-bottom-style", "border-bottom-width",
  "contain-intrinsic-width", "contain-intrinsic-height",
  "overflow-x", "overflow-y", "overscroll-behavior-x", "overscroll-behavior-y",
];
const CSS_ALLOWED_PHYSICAL_UNITS = ["vh", "vw", "dvh", "dvw", "lvh", "lvw", "svh", "svw", "cqh", "cqw"];

export default defineConfig(
  globalIgnores(["build/", ".react-router/", "node_modules/", "coverage/", "uploads/", "tmp/"]),
  // An `eslint-disable` comment that no longer suppresses anything fails lint, so stale ones are removed.
  { linterOptions: { reportUnusedDisableDirectives: "error" } },
  {
    // JS/TS presets are scoped so they never run against CSS files.
    files: ["**/*.{ts,tsx}"],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: "module",
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/consistent-type-imports": "error",
    },
  },
  {
    ...reactHooks.configs.flat.recommended,
    files: ["app/**/*.{ts,tsx}"],
    // The preset's warnings are errors: a new hook-dependency gap fails lint (a deliberate one says why in an
    // `eslint-disable-line` comment).
    rules: {
      ...reactHooks.configs.flat.recommended.rules,
      "react-hooks/exhaustive-deps": "error",
      "react-hooks/incompatible-library": "error",
      "react-hooks/unsupported-syntax": "error",
    },
  },
  {
    // Modules own their tables (docs/architecture/modules.md §3.2): a warning until the last M-arch move,
    // then an error. `npm run check:architecture` counts them against docs/architecture/violations.json.
    files: ["server/**/*.ts", "app/**/*.server.{ts,tsx}"],
    plugins: { aqar },
    rules: { "aqar/table-ownership": "warn" },
  },
  {
    // RTL: CLAUDE.md rule 7 — logical utilities only (ps-/pe-/ms-/me-/start-/end-/text-start).
    files: ["app/**/*.{ts,tsx}"],
    plugins: { aqar },
    rules: { "aqar/no-physical-direction": "error" },
  },
  {
    // The white-space rule (SPEC §14.11): no arbitrary pixel values in spacing classes. An error since UI-1d-iii
    // (the screens are on the primitives).
    files: ["app/**/*.{ts,tsx}"],
    plugins: { aqar },
    rules: { "aqar/spacing-scale": "error" },
  },
  {
    // UI-1d: in the screens already moved onto the primitives a `<button>` with its own styling is an error.
    // UI-1d-i: the public screens. UI-1d-ii: the listing wizard (all of `listings`), the account pages and the agent forms,
    // login/register/password. UI-1d-iii: the back office. Then all route modules of the app kernel and the composition root.
    files: [
      "app/modules/search/**/*.tsx",
      "app/modules/listings/**/*.tsx",
      "app/modules/content/**/*.tsx",
      "app/modules/identity/**/*.tsx",
      "app/modules/organizations/**/*.tsx",
      "app/modules/moderation/**/*.tsx",
      "app/kernel/routes/**/*.tsx",
      "app/kernel/components/backoffice/**/*.tsx",
      "app/routes/**/*.tsx",
    ],
    plugins: { aqar },
    rules: { "aqar/no-raw-button": "error" },
  },
  {
    // Server-only code stays out of the browser bundle: app modules reach server/, server-only
    // packages and Node builtins only through `*.server.ts(x)` modules, used from loaders/actions
    // (scripts/serverOnly.ts; the build guard catches anything that slips through).
    files: ["app/**/*.{ts,tsx}"],
    ignores: ["app/**/*.server.{ts,tsx}", "app/**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { regex: "(^|/)server/", message: "Import server code through a *.server.ts module (loaders/actions only)." },
            { regex: SERVER_ONLY_IMPORT_REGEX, message: "Server-only package: use it from a *.server.ts module (loaders/actions only)." },
            { regex: "^node:", message: "Node builtins are server-only: use them from a *.server.ts module." },
          ],
        },
      ],
    },
  },
  {
    // RTL in CSS: physical utilities in `@apply`, and physical CSS properties
    // (margin-left, left, text-align: right, …) via css/prefer-logical-properties.
    // `tolerant` lets Tailwind's @apply syntax (`!mr-2`, `[margin-left:3px]`) parse.
    files: ["app/**/*.css"],
    plugins: { css, aqar },
    language: "css/css",
    languageOptions: { customSyntax: tailwind4, tolerant: true },
    rules: {
      "aqar/no-physical-direction": "error",
      "css/prefer-logical-properties": [
        "error",
        { allowProperties: CSS_ALLOWED_PHYSICAL_PROPERTIES, allowUnits: CSS_ALLOWED_PHYSICAL_UNITS },
      ],
    },
  },
);
