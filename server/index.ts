import { createServer } from "./app/createServer";
import { getDb } from "./kernel";
import { COMMISSION_TERMS_VERSION, isDraftTermsVersion } from "../app/modules/deals/shared";
import { appEnv, companyLegalFromEnv, devQuickLoginEnabled, devQuickLoginWarning, env, isProduction, requireAuthSecrets, requireSecrets, stagingConfig } from "./kernel";
import { assertLaunchReady, assertStagingReady, productionEnvProblems } from "./kernel";
import { startAvailabilityScheduler } from "./modules/moderation";
import { activeSuperAdminIds } from "./modules/identity";
import { dlsMonthlyFetcher, startOfficialIngestScheduler } from "./modules/intelligence";
import { EncryptedDiskStorage } from "./kernel";

// Auth keys are required: refuse to start without them (SPEC §13).
const authSecrets = requireAuthSecrets();
// Production launch guard (SPEC §20): reviewed terms and the company's legal details.
// The production guards key on APP_ENV (server/kernel/appEnv.ts): also refuses DEV_QUICK_LOGIN=true in production.
if (appEnv === "production") {
  const wrongBuild = productionEnvProblems(env.NODE_ENV);
  if (wrongBuild.length) throw new Error(`Refusing to start in production:\n- ${wrongBuild.join("\n- ")}`);
  assertLaunchReady({
    termsVersion: COMMISSION_TERMS_VERSION,
    termsIsDraft: isDraftTermsVersion(COMMISSION_TERMS_VERSION),
    company: companyLegalFromEnv(),
    devQuickLogin: env.DEV_QUICK_LOGIN === "true",
  });
}
// Staging (docs/deploy/staging.md): behind Cloudflare Access on its own host, no outgoing email or WhatsApp.
if (appEnv === "staging") {
  assertStagingReady({
    nodeEnv: env.NODE_ENV,
    publicBaseUrl: env.PUBLIC_BASE_URL,
    host: env.STAGING_HOST,
    accessTeamDomain: env.CF_ACCESS_TEAM_DOMAIN,
    accessAud: env.CF_ACCESS_AUD,
    raw: process.env,
  });
}

console.log(isProduction ? `Starting (${appEnv})` : "Starting development server");
// The dev quick login stays off on a server reachable under a real domain (SPEC §20.2).
const quickLoginWarning = devQuickLoginWarning();
if (quickLoginWarning) console.warn(quickLoginWarning);
const { app } = await createServer({
  isProduction,
  port: env.PORT,
  publicBaseUrl: env.PUBLIC_BASE_URL,
  uploadDir: env.UPLOAD_DIR,
  privateUploadDir: env.PRIVATE_UPLOAD_DIR,
  db: getDb(),
  authSecrets,
  phoneSecrets: requireSecrets,
  submissionsPerDay: env.SUBMISSIONS_PER_DAY,
  devQuickLogin: devQuickLoginEnabled(),
  appEnv,
  staging: stagingConfig() ?? undefined,
});

app.listen(env.PORT, () => {
  console.log(`Server is running on http://localhost:${env.PORT}`);
});

// Supervisor availability and office licence reminders: leaves starting, overdue reminders and reassignment, every 15 minutes
// (SPEC §4.2 B, §26). In-process; safe with several instances (advisory lock).
startAvailabilityScheduler(getDb());

// Official market statistics (SPEC §40.15): a daily check per active source, behind OFFICIAL_STATS_INGEST (off by default).
// Rows it fetches stay pending until a super_admin approves them; a failure writes nothing and tells the super_admins.
if (env.OFFICIAL_STATS_INGEST === "true") {
  startOfficialIngestScheduler({
    db: getDb(),
    storage: new EncryptedDiskStorage(env.PRIVATE_UPLOAD_DIR, () => requireSecrets().encryptionKey),
    http: {
      async get(url) {
        const res = await fetch(url, { signal: AbortSignal.timeout(60_000), headers: { "user-agent": "AqarestOfficialStats/1.0" } });
        const bytes = Buffer.from(await res.arrayBuffer());
        return { status: res.status, bytes, text: () => bytes.toString("utf8") };
      },
    },
    fetchers: [dlsMonthlyFetcher({ listingUrl: env.OFFICIAL_DLS_LISTING_URL })],
    superAdminIds: () => activeSuperAdminIds(getDb()),
    log: (m) => console.log(m),
  });
}
