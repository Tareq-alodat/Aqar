import { createServer } from "./app/createServer";
import { getDb, loadFeatureFlags, startFeatureFlagRefresh } from "./kernel";
import { COMMISSION_TERMS_VERSION, isDraftTermsVersion } from "../app/modules/deals/shared";
import { activeCountriesLegalProblems, appEnv, devQuickLoginEnabled, devQuickLoginWarning, env, isProduction, requireAuthSecrets, requireSecrets, stagingConfig, stagingRequiresAccess } from "./kernel";
import { assertLaunchReady, assertStagingReady, productionEnvProblems } from "./kernel";
import { startAvailabilityScheduler } from "./modules/moderation";
import { activeSuperAdminIds } from "./modules/identity";
import { createIngestHttpClient, ingestStartupProblems, officialFetchers, startOfficialIngestScheduler, startReferenceReminderScheduler } from "./modules/intelligence";
import { EncryptedDiskStorage } from "./kernel";

// Auth keys are required: refuse to start without them (SPEC §13).
const authSecrets = requireAuthSecrets();
// Production launch guard (SPEC §20): reviewed terms and every active country's legal settings (in the database since 7g).
// The production guards key on APP_ENV (server/kernel/appEnv.ts): also refuses DEV_QUICK_LOGIN=true in production.
if (appEnv === "production") {
  const wrongBuild = productionEnvProblems(env.NODE_ENV);
  if (wrongBuild.length) throw new Error(`Refusing to start in production:\n- ${wrongBuild.join("\n- ")}`);
  assertLaunchReady({
    termsVersion: COMMISSION_TERMS_VERSION,
    termsIsDraft: isDraftTermsVersion(COMMISSION_TERMS_VERSION),
    legal: await activeCountriesLegalProblems(getDb()),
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
    requireAccess: stagingRequiresAccess(),
    raw: process.env,
  });
  if (!stagingRequiresAccess()) {
    console.warn(
      "WARNING: STAGING_REQUIRE_ACCESS=false: Cloudflare Access is off. The whole staging host, the quick login (super_admin included) and the demo back office are open to anyone with the link.",
    );
  }
}

console.log(isProduction ? `Starting (${appEnv})` : "Starting development server");
// The dev quick login stays off on a server reachable under a real domain (SPEC §20.2).
const quickLoginWarning = devQuickLoginWarning();
if (quickLoginWarning) console.warn(quickLoginWarning);
// Official statistics ingestion (SPEC §40.15): when it is on, refuse to start rather than fail every night (listing URL
// over https, download size cap, pdftotext installed).
if (env.OFFICIAL_STATS_INGEST === "true") {
  const problems = await ingestStartupProblems(env);
  if (problems.length) {
    console.error(`Refusing to start: OFFICIAL_STATS_INGEST=true but\n- ${problems.join("\n- ")}`);
    process.exit(1);
  }
}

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

// Feature flags (SPEC §32.2): read into memory before the first request, then refreshed every minute.
await loadFeatureFlags(getDb());
startFeatureFlagRefresh(getDb());

app.listen(env.PORT, () => {
  console.log(`Server is running on http://localhost:${env.PORT}`);
});

// Supervisor availability and office licence reminders: leaves starting, overdue reminders and reassignment, every 15 minutes
// (SPEC §4.2 B, §26). In-process; safe with several instances (advisory lock).
startAvailabilityScheduler(getDb());
// Reference-deal batches awaiting approval for 48 h (SPEC §28.9): every 15 minutes; each run does nothing while the
// `reference_deals` flag is off (flags change without a restart).
startReferenceReminderScheduler(getDb());

// Official market statistics (SPEC §40.15): a daily check per active source, behind OFFICIAL_STATS_INGEST (off by default).
// Rows it fetches stay pending until a super_admin approves them; a failure writes nothing and tells the super_admins.
if (env.OFFICIAL_STATS_INGEST === "true") {
  startOfficialIngestScheduler({
    db: getDb(),
    storage: new EncryptedDiskStorage(env.PRIVATE_UPLOAD_DIR, () => requireSecrets().encryptionKey),
    http: createIngestHttpClient({ maxBytes: env.OFFICIAL_STATS_MAX_DOWNLOAD_MB * 1024 * 1024 }),
    fetchers: officialFetchers(env),
    superAdminIds: () => activeSuperAdminIds(getDb()),
    log: (m) => console.log(m),
  });
}
