import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizePhone } from "../../app/kernel/shared/phone";
import { demoPhonesOnlyActive, isDemoPhone, setDemoPhonesOnly } from "../../app/kernel/shared/phoneDemo";
import { resolveAppEnv } from "./appEnv";
import { devQuickLoginEnabled, stagingConfig, stagingRequiresAccess, type Env } from "./env";
import { stagingProblems } from "./launchChecks";
import { stagingCaller } from "../modules/identity";
import { StorageQuotaError, UploadQuota, withQuota } from "./services/uploadQuota";

/** Staging (docs/deploy/staging.md): APP_ENV, the staging start-up checks, the quick-login caller, demo phones, the upload quota. */

describe("APP_ENV", () => {
  it("defaults from NODE_ENV and never becomes staging by accident", () => {
    expect(resolveAppEnv("production", undefined)).toBe("production");
    expect(resolveAppEnv("development", undefined)).toBe("development");
    expect(resolveAppEnv("test", undefined)).toBe("development");
    expect(resolveAppEnv("production", "staging")).toBe("staging");
    expect(() => resolveAppEnv("production", "prod")).toThrow(/APP_ENV/);
  });

  it("the development quick login is off on staging and production, whatever DEV_QUICK_LOGIN says", () => {
    const base = { DEV_QUICK_LOGIN: "true", PUBLIC_BASE_URL: "http://localhost:3000", STAGING_ADMIN_EMAILS: [] } as unknown as Env;
    expect(devQuickLoginEnabled({ ...base, NODE_ENV: "development" })).toBe(true);
    expect(devQuickLoginEnabled({ ...base, NODE_ENV: "development", APP_ENV: "staging" })).toBe(false);
    expect(devQuickLoginEnabled({ ...base, NODE_ENV: "development", APP_ENV: "production" })).toBe(false);
  });

  it("builds the staging settings only for a complete APP_ENV=staging", () => {
    const e = {
      NODE_ENV: "production",
      APP_ENV: "staging",
      STAGING_HOST: "staging.example.test",
      STAGING_ADMIN_EMAILS: ["admin@example.test"],
      CF_ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com",
      CF_ACCESS_AUD: "a".repeat(64),
      DEV_QUICK_LOGIN: "true",
      UPLOAD_QUOTA_MB: 100,
    } as unknown as Env;
    expect(stagingConfig(e)).toEqual({
      host: "staging.example.test",
      adminEmails: ["admin@example.test"],
      access: { teamDomain: "team.cloudflareaccess.com", aud: "a".repeat(64) },
      quickLogin: true,
      uploadQuotaBytes: 100 * 1024 * 1024,
    });
    expect(stagingConfig({ ...e, APP_ENV: "production" })).toBeNull();
    expect(stagingConfig({ ...e, CF_ACCESS_AUD: undefined })).toBeNull();
  });

  it("STAGING_REQUIRE_ACCESS: only an explicit false drops the Access settings", () => {
    const e = {
      NODE_ENV: "production",
      APP_ENV: "staging",
      STAGING_HOST: "staging.example.test",
      STAGING_ADMIN_EMAILS: [],
      CF_ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com",
      CF_ACCESS_AUD: "a".repeat(64),
    } as unknown as Env;
    expect(stagingRequiresAccess(e)).toBe(true);
    expect(stagingRequiresAccess({ ...e, STAGING_REQUIRE_ACCESS: "true" })).toBe(true);
    expect(stagingConfig({ ...e, STAGING_REQUIRE_ACCESS: "true" })?.access).toEqual({ teamDomain: "team.cloudflareaccess.com", aud: "a".repeat(64) });
    const off = { ...e, STAGING_REQUIRE_ACCESS: "false", CF_ACCESS_TEAM_DOMAIN: undefined, CF_ACCESS_AUD: undefined } as Env;
    expect(stagingRequiresAccess(off)).toBe(false);
    expect(stagingConfig(off)).toMatchObject({ host: "staging.example.test", access: null });
    // Set Access values are ignored when Access is off; the host is still required.
    expect(stagingConfig({ ...e, STAGING_REQUIRE_ACCESS: "false" })?.access).toBeNull();
    expect(stagingConfig({ ...off, STAGING_HOST: undefined })).toBeNull();
  });
});

describe("staging start-up checks", () => {
  const ok = {
    nodeEnv: "production",
    publicBaseUrl: "https://staging.example.test",
    host: "staging.example.test",
    accessTeamDomain: "team.cloudflareaccess.com",
    accessAud: "a".repeat(64),
    raw: {},
  };
  it("pass for a complete staging", () => expect(stagingProblems(ok)).toEqual([]));
  it("refuse a dev build, missing Access settings, another base URL and any email/WhatsApp provider", () => {
    const problems = stagingProblems({
      ...ok,
      nodeEnv: "development",
      publicBaseUrl: "https://aqar.example",
      accessAud: undefined,
      raw: { EMAIL_PROVIDER_API_KEY: "secret-value", WHATSAPP_ACCESS_TOKEN: "x" },
    }).join("\n");
    for (const s of ["NODE_ENV=production", "CF_ACCESS_AUD", "PUBLIC_BASE_URL", "EMAIL_PROVIDER_API_KEY", "WHATSAPP_ACCESS_TOKEN"]) expect(problems).toContain(s);
    expect(problems).not.toContain("secret-value");
  });
  it("with requireAccess false, no Access settings are needed but the host and base URL still are", () => {
    const noAccess = { ...ok, accessTeamDomain: undefined, accessAud: undefined };
    expect(stagingProblems({ ...noAccess, requireAccess: false })).toEqual([]);
    // Omitted or true: today's behaviour.
    expect(stagingProblems(noAccess).join("\n")).toMatch(/CF_ACCESS_TEAM_DOMAIN[\s\S]*CF_ACCESS_AUD/);
    expect(stagingProblems({ ...noAccess, requireAccess: true })).toHaveLength(2);
    const problems = stagingProblems({ ...noAccess, requireAccess: false, host: undefined }).join("\n");
    expect(problems).toContain("STAGING_HOST");
    expect(stagingProblems({ ...noAccess, requireAccess: false, publicBaseUrl: "https://aqar.example" }).join("\n")).toContain("PUBLIC_BASE_URL");
  });
});

describe("staging quick-login caller", () => {
  const staging = { host: "staging.example.test", adminEmails: ["t.admin@example.test"] };
  it("needs the staging host and a verified Access email", () => {
    expect(stagingCaller(staging, "other.example.test", { email: "t.admin@example.test" })).toBeNull();
    expect(stagingCaller(staging, "staging.example.test", null)).toBeNull();
  });
  it("allows the super_admin only for the listed emails, case-insensitively", () => {
    expect(stagingCaller(staging, "Staging.Example.Test", { email: "T.Admin@Example.test" })).toEqual({ allowSuperAdmin: true, accessEmail: "t.admin@example.test" });
    expect(stagingCaller(staging, "staging.example.test", { email: "friend@example.test" })).toEqual({ allowSuperAdmin: false, accessEmail: "friend@example.test" });
  });
  it("requireAccess true behaves like the default", () => {
    const required = { ...staging, requireAccess: true };
    expect(stagingCaller(required, "staging.example.test", null)).toBeNull();
    expect(stagingCaller(required, "staging.example.test", { email: "friend@example.test" })).toEqual({ allowSuperAdmin: false, accessEmail: "friend@example.test" });
  });
  it("with Access not required: every account for anyone on the staging host, marked as such", () => {
    const open = { ...staging, requireAccess: false };
    expect(stagingCaller(open, "Staging.Example.Test", undefined)).toEqual({ allowSuperAdmin: true, accessEmail: null, accessDisabled: true });
    expect(stagingCaller(open, "other.example.test", undefined)).toBeNull();
  });
});

describe("demo phones", () => {
  afterEach(() => setDemoPhonesOnly(false));
  it("the demo range is +962 79 000 XXXX", () => {
    expect(isDemoPhone("+962790001001")).toBe(true);
    expect(isDemoPhone("+962791234567")).toBe(false);
  });
  it("on staging only demo numbers are accepted (any format)", () => {
    setDemoPhonesOnly(true);
    expect(demoPhonesOnlyActive()).toBe(true);
    expect(normalizePhone("079 000 1234", "JO")).toBe("+962790001234");
    expect(normalizePhone("٠٧٩٠٠٠١٢٣٤", "JO")).toBe("+962790001234");
    expect(() => normalizePhone("0791234567", "JO")).toThrow();
    expect(() => normalizePhone("+96265000001", "JO")).toThrow();
    // Numbers from other countries too: staging keeps the demo range only.
    expect(() => normalizePhone("9876 5432", "KW")).toThrow();
    expect(() => normalizePhone("+44 7911 123456", "GB")).toThrow();
    setDemoPhonesOnly(false);
    expect(normalizePhone("0791234567", "JO")).toBe("+962791234567");
  });
});

describe("upload quota", () => {
  const setup = (existing: number) => {
    const dir = mkdtempSync(path.join(tmpdir(), "aqar-quota-"));
    mkdirSync(path.join(dir, "a"), { recursive: true });
    if (existing) writeFileSync(path.join(dir, "a", "f.bin"), Buffer.alloc(existing));
    return dir;
  };

  it("refuses an upload past the limit and counts what it allows", async () => {
    const quota = new UploadQuota([setup(500)], 1000, () => {});
    await quota.reserve(400);
    await expect(quota.reserve(200)).rejects.toBeInstanceOf(StorageQuotaError);
    expect(await quota.usage()).toBe(900);
  });

  it("warns once when crossing 80 %", async () => {
    const warn = vi.fn();
    const quota = new UploadQuota([setup(0)], 1000, warn);
    await quota.reserve(700);
    expect(warn).not.toHaveBeenCalled();
    await quota.reserve(150);
    await quota.reserve(10);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toMatch(/85 %/);
  });

  it("wraps a storage: the file is not written when the quota refuses", async () => {
    const put = vi.fn(async (_key: string, _data: Buffer, _type: string) => "/uploads/x.webp");
    const storage = withQuota({ put, deleteUrl: async () => {} }, new UploadQuota([setup(0)], 100, () => {}));
    expect(await storage.put("x.webp", Buffer.alloc(60), "image/webp")).toBe("/uploads/x.webp");
    await expect(storage.put("y.webp", Buffer.alloc(60), "image/webp")).rejects.toBeInstanceOf(StorageQuotaError);
    expect(put).toHaveBeenCalledTimes(1);
  });
});
