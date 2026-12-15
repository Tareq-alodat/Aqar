/**
 * Production launch guard (SPEC §20): the server refuses to start in
 * production while the active terms are a draft, any active country's legal
 * settings are incomplete (`country_legal_settings`, read from the database
 * since milestone 7g: `activeCountriesLegalProblems`), or the dev quick login
 * is switched on. Messages name the setting, never a value.
 */

export interface LaunchInput {
  termsVersion: string;
  /**
   * The active terms version is a draft. Decided by the deals module's rule (app/modules/deals/terms.ts
   * `isDraftTermsVersion`) in the composition root: the kernel imports no module (docs/architecture/modules.md §3.3).
   */
  termsIsDraft: boolean;
  /** Active countries whose legal record is incomplete, with the missing items (`activeCountriesLegalProblems`). */
  legal: Array<{ code: string; missing: string[] }>;
  /** DEV_QUICK_LOGIN=true in the environment: development only, never in production. */
  devQuickLogin?: boolean;
}

export function launchProblems(input: LaunchInput): string[] {
  const problems: string[] = [];
  if (input.devQuickLogin) problems.push("DEV_QUICK_LOGIN is true; the dev quick login is development only. Set it to false (or remove it).");
  if (input.termsIsDraft) {
    problems.push(`The active commission terms version (${input.termsVersion}) is a draft; publish the reviewed terms first.`);
  }
  for (const { code, missing } of input.legal) {
    problems.push(`The legal settings of ${code} (an active country) are incomplete: ${missing.join(", ")}. Complete them on the back office's countries screen.`);
  }
  return problems;
}

/** Throws (listing every problem) unless the server may start in production. */
export function assertLaunchReady(input: LaunchInput): void {
  const problems = launchProblems(input);
  if (problems.length) throw new Error(`Refusing to start in production:\n- ${problems.join("\n- ")}`);
}

/**
 * Staging guard (SPEC §0, docs/deploy/staging.md): the server refuses to start as staging unless the
 * whole site can be put behind Cloudflare Access on its own host (the Access settings are not needed when
 * STAGING_REQUIRE_ACCESS=false, `requireAccess: false`; the host and PUBLIC_BASE_URL still are), and refuses any outgoing email or
 * WhatsApp settings (staging notifications are in-app only). `raw` is process.env (provider keys
 * are not in the env schema yet). Messages name settings, never values.
 */
export function stagingProblems(input: {
  nodeEnv: string;
  publicBaseUrl: string;
  host: string | undefined;
  accessTeamDomain: string | undefined;
  accessAud: string | undefined;
  /** False only for an explicit STAGING_REQUIRE_ACCESS=false; omitted means required (today's behaviour). */
  requireAccess?: boolean;
  raw: Record<string, string | undefined>;
}): string[] {
  const problems: string[] = [];
  if (input.nodeEnv !== "production") problems.push("APP_ENV=staging runs the staging build: set NODE_ENV=production (npm run build:staging).");
  if (!input.host) problems.push("STAGING_HOST is not set (e.g. staging.example.com).");
  const requireAccess = input.requireAccess ?? true;
  if (requireAccess && !input.accessTeamDomain) problems.push("CF_ACCESS_TEAM_DOMAIN is not set: every staging request must carry a valid Cloudflare Access JWT.");
  if (requireAccess && !input.accessAud) problems.push("CF_ACCESS_AUD is not set (the Access application's AUD tag).");
  if (input.host && new URL(input.publicBaseUrl).hostname !== input.host) problems.push("PUBLIC_BASE_URL must be https://<STAGING_HOST>.");
  for (const name of OUTGOING_MESSAGE_ENV) {
    if (input.raw[name]) problems.push(`${name} is set: staging sends no email or WhatsApp (notifications are in-app only).`);
  }
  return problems;
}

/** Outgoing-message providers (SPEC §16): never configured on staging. */
export const OUTGOING_MESSAGE_ENV = ["EMAIL_PROVIDER_API_KEY", "EMAIL_FROM", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_APP_SECRET"] as const;

export function assertStagingReady(input: Parameters<typeof stagingProblems>[0]): void {
  const problems = stagingProblems(input);
  if (problems.length) throw new Error(`Refusing to start as staging:\n- ${problems.join("\n- ")}`);
}

/** APP_ENV=production must run the production build. */
export function productionEnvProblems(nodeEnv: string): string[] {
  return nodeEnv === "production" ? [] : ["APP_ENV=production needs NODE_ENV=production (the production build)."];
}
