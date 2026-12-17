import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import ar from "../i18n/ar.json";
import en from "../i18n/en.json";
import {
  AI_MASTER_KILL_SWITCH,
  assertFeatureFlagKey,
  FEATURE_FLAG_KEYS,
  FEATURE_FLAGS,
  featureFlagChangeSchema,
  flagI18nKey,
  resolveFeatureFlag,
  type FeatureFlagContext,
  type FeatureFlagRow,
} from "./featureFlags";

/** Feature flags (SPEC §32, milestone 7f-flags): the registry, the resolution order and the form. */

const row = (key: string, level: FeatureFlagRow["level"], levelValue: string | null, enabled: boolean | null, killSwitch = false): FeatureFlagRow => ({ key, level, levelValue, enabled, killSwitch });
const prod: FeatureFlagContext = { environment: "production" };
const supervisorInJo: FeatureFlagContext = { environment: "production", country: "JO", user: { id: 42, role: "supervisor" } };

describe("the registry (SPEC §32.4)", () => {
  it("has every flag of §32.4, the AI master switch, and the switches that were env variables", () => {
    const spec324 = [
      "whatsapp", "social_publishing", "public_price_classification", "nearby_places", "alerts", "bulk_approve", "brokers", "remote_viewing_fee",
      "payments_live", "closed_prices", "price_trend", "listing_reports", "travel_times", "cost_calculator", "coming_soon", "similar_listings_v2",
      "behavior_events", "behavior_nudges", "behavior_staff_signals", "investor_interest", "suggested_for_you", "mmr_variety", "listing_quality",
      "decision_workspace", "shared_reports", "agent_chat",
    ];
    const added = ["ai.master_kill_switch", "listing_intake", "listing_assistant", "reference_deals", "price_indicator", "visited_badge", "nl_search", "heat_maps"];
    const or = ["best_fit_sort", "for_you", "where_to_live", "investment_analysis", "advertiser_insights", "or_reports", "data_coverage", "exchange_matching", "viewing_tours"];
    const ai = ["nl_search_ai", "listing_translation", "ai_explanations"];
    for (const k of [...spec324, ...added, ...or, ...ai]) expect(FEATURE_FLAG_KEYS, k).toContain(k);
    for (const k of [...or, "heat_maps"]) expect(FEATURE_FLAGS[k as keyof typeof FEATURE_FLAGS].kind, k).toBe("engine");
    for (const k of ai) expect(FEATURE_FLAGS[k as keyof typeof FEATURE_FLAGS].kind, k).toBe("ai");
  });

  it("is off in production (staging too) for every flag but bulk_approve, which 7d built and uses", () => {
    for (const k of FEATURE_FLAG_KEYS) {
      const d = FEATURE_FLAGS[k].defaults;
      if (k === "bulk_approve") expect(d).toEqual({ development: true, staging: true, production: true });
      // Staging tests the other markets: the default country is on there, still off in production (SPEC §2.1).
      else if (k === "default_country_by_region") expect(d).toEqual({ development: true, staging: true, production: false });
      else expect([k, d.production, d.staging]).toEqual([k, false, false]);
    }
  });

  it("every engine and AI flag is off in production; payments and the master switch are off even in development", () => {
    const engineAndAi = FEATURE_FLAG_KEYS.filter((k) => FEATURE_FLAGS[k].kind !== "feature");
    expect(engineAndAi.length).toBeGreaterThan(10);
    for (const k of engineAndAi) expect(FEATURE_FLAGS[k].defaults.production, k).toBe(false);
    expect(FEATURE_FLAGS.payments_live.defaults.development).toBe(false);
    expect(FEATURE_FLAGS[AI_MASTER_KILL_SWITCH].defaults.development).toBe(false);
    expect(FEATURE_FLAGS.agent_chat.kind).toBe("ai");
    expect(FEATURE_FLAGS.listing_assistant.kind).toBe("ai");
  });

  it("every flag has its name and description in Arabic and English", () => {
    const keys = (lang: typeof en) => (lang.admin.flags.keys as Record<string, { name: string; description: string }>);
    for (const k of FEATURE_FLAG_KEYS) {
      for (const lang of [en, ar] as const) {
        const entry = keys(lang)[flagI18nKey(k)];
        expect(entry?.name, `${k} name`).toBeTruthy();
        expect(entry?.description, `${k} description`).toBeTruthy();
      }
    }
    // And nothing extra (a renamed flag must not leave its old texts behind).
    expect(Object.keys(en.admin.flags.keys).sort()).toEqual(FEATURE_FLAG_KEYS.map(flagI18nKey).sort());
    expect(Object.keys(ar.admin.flags.keys).sort()).toEqual(FEATURE_FLAG_KEYS.map(flagI18nKey).sort());
  });
});

describe("flags never control security settings (SPEC §32.3, §13)", () => {
  it("no flag is about sign-in, sessions, passwords, origin checks, rate limits, the dev quick login, privacy or staging", () => {
    const security = /quick_login|login|auth|session|password|token|csrf|origin|rate_limit|secret|encrypt|privacy|phone_reveal|exact_location|staging|scope|role/;
    for (const k of FEATURE_FLAG_KEYS) expect(k, k).not.toMatch(security);
  });

  it("the auth, session and privacy code never reads a flag", () => {
    const guarded = ["server/kernel/middleware", "server/modules/identity", "server/kernel/services/authService.ts", "server/kernel/services/tokenService.ts", "server/kernel/services/authCookies.ts", "server/kernel/services/rateLimitService.ts", "server/kernel/services/scopeService.ts", "server/kernel/env.ts", "server/kernel/launchChecks.ts"];
    const files: string[] = [];
    const walk = (p: string) => {
      if (statSync(p).isDirectory()) for (const n of readdirSync(p)) walk(join(p, n));
      else if (/\.tsx?$/.test(p) && !/\.test\.tsx?$/.test(p)) files.push(p);
    };
    for (const g of guarded) walk(g);
    expect(files.length).toBeGreaterThan(5);
    for (const f of files) expect(readFileSync(f, "utf8"), f).not.toMatch(/isFeatureEnabled|resolveFeatureFlag|featureFlagService/);
    // The dev quick login stays an environment switch with its startup guard.
    expect(readFileSync("server/kernel/env.ts", "utf8")).toMatch(/DEV_QUICK_LOGIN/);
  });
});

describe("an unknown key fails (SPEC §32.1)", () => {
  it("throws when resolved or asserted, and the form refuses it", () => {
    expect(() => resolveFeatureFlag("no_such_flag", [], prod)).toThrow(/Unknown feature flag/);
    expect(() => assertFeatureFlagKey("alert")).toThrow(/Unknown feature flag/);
    const r = featureFlagChangeSchema.safeParse({ key: "no_such_flag", level: "global", value: "on", reason: "x" });
    expect(r.success).toBe(false);
  });

  it("every flag key named in the code is in the registry", () => {
    // Literal keys passed to the readers (`isFeatureEnabled("…")`, `useFeatureFlag("…")`, `resolveFeatureFlag("…")`).
    const roots = ["app", "server"];
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) {
          if (name !== "node_modules" && !name.startsWith(".")) walk(p);
        } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(p);
      }
    };
    for (const r of roots) walk(r);
    const used = new Set<string>();
    for (const f of files) for (const m of readFileSync(f, "utf8").matchAll(/(?:isFeatureEnabled|useFeatureFlag|resolveFeatureFlag)\(\s*"([^"]+)"/g)) used.add(m[1]!);
    expect(used.size).toBeGreaterThan(0);
    for (const k of used) expect(FEATURE_FLAG_KEYS, k).toContain(k);
  });
});

describe("resolution order (SPEC §32.1)", () => {
  it("falls back to the code default for the environment", () => {
    expect(resolveFeatureFlag("listing_reports", [], { environment: "development" })).toEqual({ enabled: true, source: "default" });
    expect(resolveFeatureFlag("listing_reports", [], prod)).toEqual({ enabled: false, source: "default" });
    expect(resolveFeatureFlag("bulk_approve", [], prod)).toEqual({ enabled: true, source: "default" });
  });

  it("a flag whose milestone is not built is off everywhere, whatever is set (the one gate for NOT_YET parts)", () => {
    const on = [row("alerts", "global", null, true), row("alerts", "user", "42", true)];
    for (const environment of ["development", "staging", "production"] as const) {
      expect(resolveFeatureFlag("alerts", on, { ...supervisorInJo, environment })).toEqual({ enabled: false, source: "not_built" });
    }
    const unbuilt = FEATURE_FLAG_KEYS.filter((k) => !FEATURE_FLAGS[k].built);
    expect(unbuilt).toEqual(expect.arrayContaining(["alerts", "closed_prices", "price_indicator", "visited_badge", "nl_search", "heat_maps", "agent_chat"]));
    for (const k of unbuilt) expect(resolveFeatureFlag(k, [row(k, "global", null, true)], { environment: "development" }).enabled, k).toBe(false);
  });

  it("most specific wins: user → user group → country → environment → global → default", () => {
    const rows = [
      row("listing_reports", "global", null, true),
      row("listing_reports", "environment", "production", false),
      row("listing_reports", "country", "JO", true),
      row("listing_reports", "user_group", "role:supervisor", false),
      row("listing_reports", "user", "42", true),
    ];
    expect(resolveFeatureFlag("listing_reports", rows, supervisorInJo)).toEqual({ enabled: true, source: "user" });
    expect(resolveFeatureFlag("listing_reports", rows.slice(0, 4), supervisorInJo)).toEqual({ enabled: false, source: "user_group" });
    expect(resolveFeatureFlag("listing_reports", rows.slice(0, 3), supervisorInJo)).toEqual({ enabled: true, source: "country" });
    expect(resolveFeatureFlag("listing_reports", rows.slice(0, 2), supervisorInJo)).toEqual({ enabled: false, source: "environment" });
    expect(resolveFeatureFlag("listing_reports", rows.slice(0, 1), supervisorInJo)).toEqual({ enabled: true, source: "global" });
  });

  it("a level is skipped when the context does not match it or does not say", () => {
    const rows = [row("listing_reports", "global", null, true), row("listing_reports", "user", "7", false), row("listing_reports", "user_group", "role:owner", false), row("listing_reports", "country", "KW", false), row("listing_reports", "environment", "staging", false)];
    expect(resolveFeatureFlag("listing_reports", rows, supervisorInJo)).toEqual({ enabled: true, source: "global" });
    // No user or country given: only environment, global and the default apply.
    expect(resolveFeatureFlag("listing_reports", [row("listing_reports", "country", "JO", true)], prod)).toEqual({ enabled: false, source: "default" });
    // Country codes compare in upper case.
    expect(resolveFeatureFlag("listing_reports", [row("listing_reports", "country", "JO", true)], { environment: "production", country: "jo" }).enabled).toBe(true);
  });

  it("the kill switch turns the flag off everywhere, over every level", () => {
    const rows = [row("listing_reports", "global", null, null, true), row("listing_reports", "user", "42", true), row("listing_reports", "country", "JO", true)];
    expect(resolveFeatureFlag("listing_reports", rows, supervisorInJo)).toEqual({ enabled: false, source: "kill_switch" });
    expect(resolveFeatureFlag("bulk_approve", [row("bulk_approve", "global", null, true, true)], prod)).toEqual({ enabled: false, source: "kill_switch" });
    // Another flag's kill switch changes nothing.
    expect(resolveFeatureFlag("bulk_approve", rows, prod).enabled).toBe(true);
  });

  it("ai.master_kill_switch on turns every AI flag off, and only AI flags", () => {
    // listing_assistant is the built AI flag; the others (agent_chat, …) are off anyway until built.
    const rows = [row("listing_assistant", "user", "42", true), row("listing_reports", "global", null, true), row(AI_MASTER_KILL_SWITCH, "global", null, true)];
    expect(resolveFeatureFlag("listing_assistant", rows, supervisorInJo)).toEqual({ enabled: false, source: "ai_master_kill_switch" });
    expect(resolveFeatureFlag("listing_reports", rows, supervisorInJo).enabled).toBe(true);
    // Master switch off (or only on in another environment): the AI flag follows its own values.
    const off = [...rows.slice(0, 2), row(AI_MASTER_KILL_SWITCH, "environment", "staging", true)];
    expect(resolveFeatureFlag("listing_assistant", off, supervisorInJo)).toEqual({ enabled: true, source: "user" });
    expect(resolveFeatureFlag("listing_assistant", [row("listing_assistant", "global", null, true), ...off.slice(2)], { environment: "staging" }).enabled).toBe(false);
    for (const k of FEATURE_FLAG_KEYS.filter((key) => FEATURE_FLAGS[key].kind === "ai")) {
      expect(resolveFeatureFlag(k, [row(k, "global", null, true), row(AI_MASTER_KILL_SWITCH, "global", null, true)], prod).enabled, k).toBe(false);
    }
  });
});

describe("the change form", () => {
  const ok = (input: Record<string, unknown>) => featureFlagChangeSchema.safeParse({ key: "listing_reports", value: "on", reason: "Testing", ...input });

  it("checks the value against the level", () => {
    expect(ok({ level: "global", levelValue: "" }).data).toMatchObject({ level: "global", levelValue: null });
    expect(ok({ level: "global", levelValue: "JO" }).success).toBe(false);
    expect(ok({ level: "environment", levelValue: "staging" }).success).toBe(true);
    expect(ok({ level: "environment", levelValue: "qa" }).success).toBe(false);
    expect(ok({ level: "country", levelValue: "jo" }).data).toMatchObject({ levelValue: "JO" });
    expect(ok({ level: "country", levelValue: "FR" }).success).toBe(false);
    expect(ok({ level: "user_group", levelValue: "role:supervisor" }).success).toBe(true);
    expect(ok({ level: "user_group", levelValue: "role:admin" }).success).toBe(false);
    expect(ok({ level: "user", levelValue: "17" }).success).toBe(true);
    expect(ok({ level: "user", levelValue: "0" }).success).toBe(false);
    expect(ok({ level: "user", levelValue: "abc" }).success).toBe(false);
  });

  it("requires a reason", () => {
    const r = ok({ level: "global", reason: "  " });
    expect(r.success).toBe(false);
    expect(r.error?.issues.some((i) => i.path[0] === "reason")).toBe(true);
  });
});
