import "dotenv/config";
import { z } from "zod";
import type { PartialCompanyLegal } from "../../app/kernel/shared/companyLegal";
import { APP_ENVS, resolveAppEnv, type AppEnv } from "./appEnv";

/** A base64 string that decodes to exactly 32 bytes (AES-256 key / HMAC key). */
const key32 = z
  .string()
  .refine((v) => Buffer.from(v, "base64").length === 32, "must be 32 bytes, base64-encoded");

/** `KEY=` in a .env file means "not set". */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === "" ? undefined : v), schema.optional());

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  // Port the Node app listens on (Caddy proxies to it in production).
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: optional(z.string().min(1)),
  // Separate database for `npm run test:db`; never the dev or production database.
  DATABASE_URL_TEST: optional(z.string().min(1)),
  UPLOAD_DIR: z.string().min(1).default("./uploads"),
  /** Private files (SPEC §13): encrypted, never served by URL; outside UPLOAD_DIR (checked at startup). */
  PRIVATE_UPLOAD_DIR: z.string().min(1).default("./private-uploads"),
  /** Scheduled fetching of official market statistics (SPEC §40.15); off by default, becomes a 7f flag later. */
  OFFICIAL_STATS_INGEST: z.enum(["true", "false"]).default("false"),
  /** The page that links the DLS monthly report PDFs (portal.jordan.gov.jo/OD/files/<id>.pdf); required when the ingest is on. */
  OFFICIAL_DLS_LISTING_URL: optional(z.url()),
  /** DoS PxWeb API root (…/Databank/api/v1/en/DOS_Database): CPI rents and building licences; each fetcher runs only when its URL is set. */
  OFFICIAL_DOS_PXWEB_URL: optional(z.url()),
  /** CBJ monthly statistical bulletin list page (the loans-and-advances rate workbook). */
  OFFICIAL_CBJ_BULLETIN_URL: optional(z.url()),
  /** CBJ residential property price index list page. */
  OFFICIAL_CBJ_RPI_URL: optional(z.url()),
  /** Size cap of one download by the scheduled ingestion, in MB (checked at startup when the ingest is on). */
  OFFICIAL_STATS_MAX_DOWNLOAD_MB: z.coerce.number().positive().max(500).default(25),
  /** Listing intake steps in the submit wizard (SPEC §7, phase 1). Unset: on in development, off elsewhere; becomes a 7f flag later. */
  LISTING_INTAKE: optional(z.enum(["true", "false"])),
  /** "Report a problem with this listing" and the supervisors' report queue (SPEC §10, flag `listing_reports`). Unset: on in development, off elsewhere. */
  LISTING_REPORTS: optional(z.enum(["true", "false"])),
  /**
   * Listing assistant (SPEC §37.3, listing intake phase 2): free-text extraction in the submit wizard. Unset: on in
   * development, off elsewhere; becomes a 7f flag later. Off anyway without LLM_API_KEY (SPEC §16, §37).
   */
  LISTING_ASSISTANT: optional(z.enum(["true", "false"])),
  /** The LLM provider's key (SPEC §0 approved exception, §37): no key, no LLM feature, whatever the flags say. */
  LLM_API_KEY: optional(z.string().trim().min(10).max(400)),
  /**
   * `mock`: an offline, rule-based stand-in for the LLM, so the assistant can be tried and tested in development
   * without a key or network. Honoured only with APP_ENV=development; ignored elsewhere.
   */
  LLM_PROVIDER: optional(z.enum(["anthropic", "mock"])),
  /** A small model (SPEC §37 common rules). */
  LLM_MODEL: z.string().trim().min(3).max(100).default("claude-haiku-5-5"),
  /** Monthly LLM spend cap in USD (SPEC §37): reaching it switches the LLM features off until the next month. */
  LLM_MONTHLY_COST_CAP_USD: z.coerce.number().min(0).max(100_000).default(20),
  /** The model's prices per million tokens (input, output) in USD, for the cost cap. */
  LLM_PRICE_INPUT_PER_MTOK: z.coerce.number().min(0).max(1000).default(0.1),
  LLM_PRICE_OUTPUT_PER_MTOK: z.coerce.number().min(0).max(1000).default(0.5),
  /** Listing-assistant extractions per lister per rolling 24 h (SPEC §37.3 daily limit). */
  LISTING_ASSISTANT_DAILY_LIMIT: z.coerce.number().int().min(1).max(1000).default(10),
  /** Listing submissions allowed per user per rolling 24 h (SPEC §7). */
  SUBMISSIONS_PER_DAY: z.coerce.number().int().min(1).max(1000).default(10),
  // Optional at startup so the app can boot without them; services that need them call requireSecrets().
  ENCRYPTION_KEY: optional(key32),
  PHONE_HASH_KEY: optional(key32),
  // Auth (SPEC §13). Optional here so tests and scripts can import env; the server requires them at startup.
  JWT_SECRET: optional(key32),
  REFRESH_TOKEN_SECRET: optional(key32),
  // Public origin of the site: CSRF origin check and Secure cookies (https).
  PUBLIC_BASE_URL: z.url().default("http://localhost:3000"),
  // Operating company's legal details (footer, invoices). Required in production (server/kernel/launchChecks.ts).
  COMPANY_LEGAL_NAME_AR: optional(z.string().trim().min(2).max(200)),
  COMPANY_LEGAL_NAME_EN: optional(z.string().trim().min(2).max(200)),
  COMPANY_CR_NUMBER: optional(z.string().trim().regex(/^[0-9A-Za-z/-]{1,40}$/, "letters, digits, / or - only")),
  COMPANY_TAX_NUMBER: optional(z.string().trim().regex(/^[0-9]{5,20}$/, "digits only")),
  COMPANY_SALES_TAX_REGISTERED: optional(z.enum(["true", "false"])),
  COMPANY_DLS_LICENSE_NUMBER: optional(z.string().trim().regex(/^[0-9A-Za-z/-]{1,40}$/, "letters, digits, / or - only")),
  // Development only: the "Dev quick login" panel on /:lang/login (one click per seeded @aqar.test user).
  // Never a feature flag. Ignored outside development; the server refuses to start in production when "true".
  DEV_QUICK_LOGIN: optional(z.enum(["true", "false"])),
  // What the deployment is (SPEC §0, server/kernel/appEnv.ts): development | staging | production. Unset: production
  // when NODE_ENV=production, else development. Staging runs the production build (NODE_ENV=production).
  APP_ENV: optional(z.enum(APP_ENVS)),
  // Staging (SPEC §0, docs/deploy/staging.md): the public host (e.g. staging.aqarest.com), the Cloudflare Access
  // team domain and application AUD tag (every request must carry a valid Access JWT), the emails that may use
  // the super_admin demo account in the quick login (comma-separated, case-insensitive), and an upload quota.
  STAGING_HOST: optional(z.string().trim().toLowerCase().regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/, "a host name")),
  STAGING_ADMIN_EMAILS: optional(z.string()).transform((v) =>
    (v ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  ),
  /**
   * Staging only: "false" switches Cloudflare Access off — no Access settings needed at startup, no Access check on
   * any request, and the quick login offers every demo account (super_admin included) to anyone who reaches the host.
   * Unset or "true" (the default): CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD are required and every request needs a
   * valid Access JWT. An explicit, reversible opt-out (docs/deploy/staging.md).
   */
  STAGING_REQUIRE_ACCESS: optional(z.enum(["true", "false"])),
  CF_ACCESS_TEAM_DOMAIN: optional(z.string().trim().toLowerCase().regex(/^[a-z0-9-]+\.cloudflareaccess\.com$/, "<team>.cloudflareaccess.com")),
  CF_ACCESS_AUD: optional(z.string().trim().regex(/^[0-9a-f]{64}$/, "the Access application AUD tag")),
  /** Total size limit for UPLOAD_DIR + PRIVATE_UPLOAD_DIR in MB (staging); a warning is logged at 80 %. */
  UPLOAD_QUOTA_MB: optional(z.coerce.number().int().positive()),
  // Development seed photos (npm run db:seed): Pixabay key (optional; else Openverse, else placeholders),
  // and SEED_PHOTOS=placeholder to skip the network entirely.
  PIXABAY_API_KEY: optional(z.string().trim().min(10).max(100)),
  SEED_PHOTOS: optional(z.enum(["auto", "placeholder"])),
  // Basemap styles (SPEC §1): OpenFreeMap, no API key. Empty means the default below.
  MAP_STYLE_URL_DARK: optional(z.url()).transform((v) => v ?? "https://tiles.openfreemap.org/styles/dark"),
  MAP_STYLE_URL_LIGHT: optional(z.url()).transform((v) => v ?? "https://tiles.openfreemap.org/styles/positron"),
});

export type Env = z.infer<typeof envSchema>;

export const env: Env = envSchema.parse(process.env);
/** Production *build and runtime* (NODE_ENV): static files, the built server, trust proxy. Staging is this too. */
export const isProduction = env.NODE_ENV === "production";
/** What the deployment is (APP_ENV, server/kernel/appEnv.ts): the production guards key on this. */
export const appEnv: AppEnv = resolveAppEnv(env.NODE_ENV, env.APP_ENV);

export interface Secrets {
  encryptionKey: Buffer;
  phoneHashKey: Buffer;
}

/** Phone encryption/hash keys from env; throws (without echoing values) if missing. */
export function requireSecrets(): Secrets {
  if (!env.ENCRYPTION_KEY || !env.PHONE_HASH_KEY) {
    throw new Error("ENCRYPTION_KEY and PHONE_HASH_KEY must be set (32 bytes, base64). See .env.example.");
  }
  return {
    encryptionKey: Buffer.from(env.ENCRYPTION_KEY, "base64"),
    phoneHashKey: Buffer.from(env.PHONE_HASH_KEY, "base64"),
  };
}

export interface AuthSecrets {
  /** HS256 key for access tokens. */
  jwtSecret: Buffer;
  /** HMAC key for refresh-token and IP hashes. */
  refreshTokenSecret: Buffer;
}

/** Auth keys from env; throws (without echoing values) if missing. The server calls it at startup. */
export function requireAuthSecrets(): AuthSecrets {
  if (!env.JWT_SECRET || !env.REFRESH_TOKEN_SECRET) {
    throw new Error("JWT_SECRET and REFRESH_TOKEN_SECRET must be set (32 bytes, base64). See .env.example.");
  }
  if (env.JWT_SECRET === env.REFRESH_TOKEN_SECRET) {
    throw new Error("JWT_SECRET and REFRESH_TOKEN_SECRET must be different keys.");
  }
  return {
    jwtSecret: Buffer.from(env.JWT_SECRET, "base64"),
    refreshTokenSecret: Buffer.from(env.REFRESH_TOKEN_SECRET, "base64"),
  };
}

/** Whether a base URL points at this machine (localhost or 127.0.0.1), whatever the port or scheme. */
export function isLocalBaseUrl(url: string): boolean {
  const host = new URL(url).hostname;
  return host === "localhost" || host === "127.0.0.1";
}

/**
 * Dev quick login (development only): on only when NODE_ENV is not production AND DEV_QUICK_LOGIN=true
 * AND PUBLIC_BASE_URL is a localhost / 127.0.0.1 address — so a server reachable under a real domain
 * never has it, whatever NODE_ENV says. In production it is always off (and server/kernel/launchChecks.ts
 * refuses to start if the variable is "true").
 */
export function devQuickLoginEnabled(e: Env = env): boolean {
  return resolveAppEnv(e.NODE_ENV, e.APP_ENV) === "development" && e.NODE_ENV !== "production" && e.DEV_QUICK_LOGIN === "true" && isLocalBaseUrl(e.PUBLIC_BASE_URL);
}

/** Staging settings, when APP_ENV=staging (null otherwise). Startup refuses an incomplete staging (launchChecks.ts). */
export interface StagingConfig {
  host: string;
  adminEmails: string[];
  /** Cloudflare Access; null when STAGING_REQUIRE_ACCESS=false (no gate, the host is open to anyone with the link). */
  access: { teamDomain: string; aud: string } | null;
  /** The quick login is on (DEV_QUICK_LOGIN=true); each request still needs the staging host (and a valid Access JWT unless Access is off). */
  quickLogin: boolean;
  uploadQuotaBytes: number | null;
}

/** Whether staging requires Cloudflare Access: true unless STAGING_REQUIRE_ACCESS is explicitly "false". */
export function stagingRequiresAccess(e: Env = env): boolean {
  return e.STAGING_REQUIRE_ACCESS !== "false";
}

export function stagingConfig(e: Env = env): StagingConfig | null {
  if (resolveAppEnv(e.NODE_ENV, e.APP_ENV) !== "staging" || !e.STAGING_HOST) return null;
  let access: StagingConfig["access"] = null;
  if (stagingRequiresAccess(e)) {
    if (!e.CF_ACCESS_TEAM_DOMAIN || !e.CF_ACCESS_AUD) return null;
    access = { teamDomain: e.CF_ACCESS_TEAM_DOMAIN, aud: e.CF_ACCESS_AUD };
  }
  return {
    host: e.STAGING_HOST,
    adminEmails: e.STAGING_ADMIN_EMAILS,
    access,
    quickLogin: e.DEV_QUICK_LOGIN === "true",
    uploadQuotaBytes: e.UPLOAD_QUOTA_MB ? e.UPLOAD_QUOTA_MB * 1024 * 1024 : null,
  };
}

/** Startup warning when DEV_QUICK_LOGIN=true is ignored because PUBLIC_BASE_URL is not local (null otherwise). */
export function devQuickLoginWarning(e: Env = env): string | null {
  if (resolveAppEnv(e.NODE_ENV, e.APP_ENV) !== "development" || e.NODE_ENV === "production") return null;
  if (e.DEV_QUICK_LOGIN !== "true" || isLocalBaseUrl(e.PUBLIC_BASE_URL)) return null;
  return "WARNING: DEV_QUICK_LOGIN=true is ignored: PUBLIC_BASE_URL is not a localhost or 127.0.0.1 address. The dev quick login is off and its endpoint is not registered.";
}

/** The company's legal details that are set (any may be missing outside production). */
export function companyLegalFromEnv(e: Env = env): PartialCompanyLegal {
  const out: PartialCompanyLegal = {};
  if (e.COMPANY_LEGAL_NAME_AR) out.nameAr = e.COMPANY_LEGAL_NAME_AR;
  if (e.COMPANY_LEGAL_NAME_EN) out.nameEn = e.COMPANY_LEGAL_NAME_EN;
  if (e.COMPANY_CR_NUMBER) out.commercialRegistrationNumber = e.COMPANY_CR_NUMBER;
  if (e.COMPANY_TAX_NUMBER) out.taxNumber = e.COMPANY_TAX_NUMBER;
  if (e.COMPANY_SALES_TAX_REGISTERED) out.salesTaxRegistered = e.COMPANY_SALES_TAX_REGISTERED === "true";
  if (e.COMPANY_DLS_LICENSE_NUMBER) out.dlsLicenseNumber = e.COMPANY_DLS_LICENSE_NUMBER;
  return out;
}
