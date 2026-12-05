import { createServer } from "./createServer";
import { getDb } from "./db/knex";
import { COMMISSION_TERMS_VERSION } from "../app/shared/terms";
import { companyLegalFromEnv, devQuickLoginEnabled, devQuickLoginWarning, env, isProduction, requireAuthSecrets, requireSecrets } from "./env";
import { assertLaunchReady } from "./launchChecks";
import { startAvailabilityScheduler } from "./services/availabilityService";

// Auth keys are required: refuse to start without them (SPEC §13).
const authSecrets = requireAuthSecrets();
// Production launch guard (SPEC §20): reviewed terms and the company's legal details.
// Also refuses DEV_QUICK_LOGIN=true in production.
if (isProduction) assertLaunchReady({ termsVersion: COMMISSION_TERMS_VERSION, company: companyLegalFromEnv(), devQuickLogin: env.DEV_QUICK_LOGIN === "true" });

if (!isProduction) console.log("Starting development server");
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
});

app.listen(env.PORT, () => {
  console.log(`Server is running on http://localhost:${env.PORT}`);
});

// Supervisor availability and office licence reminders: leaves starting, overdue reminders and reassignment, every 15 minutes
// (SPEC §4.2 B, §26). In-process; safe with several instances (advisory lock).
startAvailabilityScheduler(getDb());
