import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRequestHandler } from "@react-router/express";
import compression from "compression";
import express, { type Express } from "express";
import type { Knex } from "knex";
import type { ServerBuild } from "react-router";
import { setDemoPhonesOnly } from "../../app/kernel/shared";
import type { AppEnv } from "../kernel";
import { registerModuleWiring } from "./wiring";
import { isLocalBaseUrl, type AuthSecrets, type Secrets, type StagingConfig } from "../kernel";
import { accessGate, createAccessVerifier, type AccessVerifier } from "../kernel";
import { UploadQuota, withQuota } from "../kernel";
import { createApiRouter } from "./api";
import { LocalDiskStorage } from "../kernel";
import { assertSeparateDirs, EncryptedDiskStorage } from "../kernel";
import { DEFAULT_SUBMISSIONS_PER_DAY } from "../../app/kernel/shared";
import { createGetLoadContext } from "./loadContext";
import { authenticate } from "../kernel";
import { originCheck } from "../kernel";
import { pageActionGate } from "../kernel";
import { requestLogger } from "../kernel";
import { createAuthCookies } from "../kernel";
import { createAuthService } from "../kernel";
import { checkDatabase } from "../kernel";
import { createLimiters, type Limiters } from "../kernel";
import { systemStatusSources, type SystemStatusSources } from "../kernel";

export interface ServerOptions {
  isProduction: boolean;
  port: number;
  publicBaseUrl: string;
  uploadDir: string;
  /** Private files (agent documents): encrypted, never served; outside uploadDir. Default ./private-uploads. */
  privateUploadDir?: string;
  db: Knex;
  authSecrets: AuthSecrets;
  phoneSecrets: () => Secrets;
  /** Rate limiters; tests pass their own (e.g. to lift the login limit). Defaults to SPEC §13 limits. */
  limiters?: Limiters;
  /** Listing submissions per user per rolling 24 h (default 10). */
  submissionsPerDay?: number;
  /** Vite's HMR websocket in development (tests turn it off). */
  hmr?: boolean;
  /** Request log lines (off in tests). */
  logRequests?: boolean;
  /** Dev quick login (SPEC §20): development only; refused in production. Default off. */
  devQuickLogin?: boolean;
  /** What the deployment is (server/kernel/appEnv.ts). Default: production with a production build, else development. */
  appEnv?: AppEnv;
  /**
   * Staging (docs/deploy/staging.md): every request behind Cloudflare Access, noindex, demo phones only,
   * the upload quota, and the quick login on the staging host for Access-verified testers.
   */
  staging?: StagingConfig;
  /** Access JWT verifier (tests pass one with local keys); default: the team's public keys. */
  accessVerifier?: AccessVerifier;
  /** The production build's folder (default `build`); tests pass their own, never the checkout's last build. */
  buildDir?: string;
  /** The "System status" card's files (SPEC §9); default: the working directory (the running release) and its `.status`. */
  systemStatus?: SystemStatusSources;
}

export interface AqarServer {
  app: Express;
  close(): Promise<void>;
}


/** The build the server loads must match the deployment: `npm run build` for production, `npm run build:staging` for staging. */
function assertBuildMode(appEnv: AppEnv, buildDir: string) {
  if (appEnv === "development") return;
  let mode: unknown;
  try {
    mode = (JSON.parse(readFileSync(path.join(buildDir, "build-mode.json"), "utf8")) as { mode?: unknown }).mode;
  } catch {
    throw new Error("Refusing to start: build/build-mode.json is missing (run npm run build or npm run build:staging).");
  }
  if (mode !== appEnv) throw new Error(`Refusing to start: this is a ${String(mode)} build but APP_ENV is ${appEnv}.`);
}

/**
 * The Express app: origin check, /api/v1, /uploads (dev), static files
 * (production) and the React Router handler.
 *
 * The React Router handler and its `getLoadContext` are created here for both
 * modes, so loaders always receive the services of *this* process: in
 * development the route modules come from Vite (`virtual:react-router/server-build`,
 * reloaded on change), in production from the build. There is no second
 * Express app loaded through Vite.
 */
export async function createServer(o: ServerOptions): Promise<AqarServer> {
  const appEnv: AppEnv = o.appEnv ?? (o.isProduction ? "production" : "development");
  if (o.staging && appEnv !== "staging") throw new Error("Staging settings need APP_ENV=staging.");
  if (appEnv === "staging" && !o.staging) throw new Error("APP_ENV=staging needs its settings (STAGING_HOST, and CF_ACCESS_TEAM_DOMAIN + CF_ACCESS_AUD unless STAGING_REQUIRE_ACCESS=false).");
  // Second line of defence after server/kernel/launchChecks.ts: never in production.
  if (o.isProduction && o.devQuickLogin) throw new Error("Refusing to start: the dev quick login is development only.");
  if (appEnv === "production" && o.staging?.quickLogin) throw new Error("Refusing to start: the dev quick login is not allowed in production.");
  // Staging: only demo phone numbers anywhere (app/kernel/shared/phone.ts), in this process.
  setDemoPhonesOnly(appEnv === "staging");
  // Ports, domain events, readiness checks and audit scopes (server/app/wiring.ts): the kernel reaches modules only through these.
  registerModuleWiring();
  // Only on a local base URL, whatever NODE_ENV says (SPEC §20.2); otherwise off, with a warning.
  const localBase = isLocalBaseUrl(o.publicBaseUrl);
  if (o.devQuickLogin && !localBase) {
    console.warn("WARNING: dev quick login requested but PUBLIC_BASE_URL is not a localhost or 127.0.0.1 address: it is off and its endpoint is not registered.");
  }
  const devQuickLogin = appEnv === "development" && !o.isProduction && o.devQuickLogin === true && localBase;
  // Staging quick login: per request it still needs the staging host and a verified Access email (devQuickLogin.ts).
  const stagingQuickLogin = appEnv === "staging" && o.staging?.quickLogin === true;
  const publicOrigin = new URL(o.publicBaseUrl).origin;
  const cookies = createAuthCookies({ secure: publicOrigin.startsWith("https:") });
  const limiters = o.limiters ?? createLimiters();
  const auth = createAuthService({ db: o.db, secrets: o.authSecrets, limiters, phoneSecrets: o.phoneSecrets, devQuickLogin: devQuickLogin || stagingQuickLogin });
  // Staging upload quota: UPLOAD_DIR + PRIVATE_UPLOAD_DIR together (uploadQuota.ts).
  const privateDir = o.privateUploadDir ?? "./private-uploads";
  const quota = o.staging?.uploadQuotaBytes ? new UploadQuota([o.uploadDir, privateDir], o.staging.uploadQuotaBytes) : null;
  const guard = <T extends { put(key: string, data: Buffer, ...rest: never[]): Promise<unknown> }>(storage: T): T => (quota ? withQuota(storage, quota) : storage);
  const views = { secret: o.authSecrets.refreshTokenSecret, secure: publicOrigin.startsWith("https:") };
  // Listing photos on the VPS disk under UPLOAD_DIR, served at /uploads (SPEC §0).
  const submission = {
    db: o.db,
    storage: guard(new LocalDiskStorage(o.uploadDir)),
    phoneSecrets: o.phoneSecrets,
    submissionsPerDay: o.submissionsPerDay ?? DEFAULT_SUBMISSIONS_PER_DAY,
  };
  // Agent registration (SPEC §3): documents in private storage, encrypted with ENCRYPTION_KEY and never
  // served by a URL; the logo goes to public storage only once approved.
  assertSeparateDirs(o.uploadDir, privateDir);
  const agents = {
    db: o.db,
    files: guard(new EncryptedDiskStorage(privateDir, () => o.phoneSecrets().encryptionKey)),
    publicStorage: submission.storage,
    phoneSecrets: o.phoneSecrets,
  };
  // Back office: audit entries carry an IP hash keyed like the refresh-token IP hashes.
  const backoffice = { db: o.db, ipHashSecret: o.authSecrets.refreshTokenSecret, phoneSecrets: o.phoneSecrets, agents };
  const quickLoginStaging = stagingQuickLogin ? { host: o.staging!.host, adminEmails: o.staging!.adminEmails, requireAccess: o.staging!.access !== null } : null;
  const systemStatus = o.systemStatus ?? systemStatusSources();
  const services = { auth, cookies, db: o.db, views, publicOrigin, submission, backoffice, agents, devQuickLogin, appEnv, quickLoginStaging, systemStatus };
  // Compute the dummy password hash now rather than on the first failed login.
  auth.warmUp().catch(() => console.error("[auth] could not prepare the dummy password hash"));

  const allowedOrigins = o.isProduction
    ? [publicOrigin]
    : [publicOrigin, `http://localhost:${o.port}`, `http://127.0.0.1:${o.port}`];

  const app = express();
  app.disable("x-powered-by");
  // Caddy (production) or cloudflared (staging) runs on the same host: trust it for the client IP (rate limits).
  if (o.isProduction) app.set("trust proxy", "loopback");
  if (o.staging) {
    // Every request needs a valid Cloudflare Access JWT (only the local health check is exempt). With
    // STAGING_REQUIRE_ACCESS=false (access: null) there is no gate at all: res.locals.access stays unset.
    if (o.staging.access) app.use(accessGate(o.accessVerifier ?? createAccessVerifier(o.staging.access)));
    // Never indexed: a header on every response, and robots.txt disallows everything.
    app.use((_req, res, next) => {
      res.set("X-Robots-Tag", "noindex, nofollow");
      next();
    });
    app.get("/robots.txt", (_req, res) => {
      res.type("text/plain").send("User-agent: *\nDisallow: /\n");
    });
  }
  app.use(compression());
  // Request log lines never contain the visitor's location ("near me", map centre).
  if (o.logRequests ?? true) app.use(requestLogger(o.isProduction));
  // CSRF: state-changing requests (API and page forms) must come from our own origin.
  app.use(originCheck(allowedOrigins));

  app.use(
    "/api/v1",
    createApiRouter({
      isProduction: o.isProduction,
      checkDatabase,
      auth: { service: auth, cookies },
      limiters,
      db: o.db,
      views,
      submission,
      backoffice,
      agents,
      ...(devQuickLogin || quickLoginStaging
        ? {
            devQuickLogin: {
              db: o.db,
              auth,
              cookies,
              ipHashSecret: o.authSecrets.refreshTokenSecret,
              limiter: limiters.devQuickLogin,
              ...(quickLoginStaging ? { staging: quickLoginStaging } : {}),
            },
          }
        : {}),
    }),
  );

  // Caddy serves /uploads in production (SPEC §0); in development and on staging (tunnel straight to the app) the app does.
  if (!o.isProduction || o.staging) app.use("/uploads", express.static(path.resolve(o.uploadDir), { maxAge: "1h" }));

  const getLoadContext = createGetLoadContext(services);
  // Pages: resolve the session after static files, so assets cost no database query.
  const pageAuth = authenticate(auth, cookies);

  if (o.isProduction) {
    const buildDir = path.resolve(o.buildDir ?? "build");
    app.use("/assets", express.static(path.join(buildDir, "client/assets"), { immutable: true, maxAge: "1y" }));
    app.use(express.static(path.join(buildDir, "client"), { maxAge: "1h" }));
    // A staging build never runs as production, nor a production build as staging (build/build-mode.json, vite.config.ts).
    assertBuildMode(appEnv, buildDir);
    const build = (await import(pathToFileURL(path.join(buildDir, "server/index.js")).href)) as ServerBuild;
    app.use(pageAuth, pageActionGate, createRequestHandler({ build, getLoadContext }));
    return { app, close: async () => {} };
  }

  const vite = await import("vite");
  // A staging config on the dev build (tests, local checks): Vite must accept the staging host.
  const viteDevServer = await vite.createServer({
    server: { middlewareMode: true, hmr: o.hmr ?? true, ...(o.staging ? { allowedHosts: [o.staging.host] } : {}) },
  });
  app.use(viteDevServer.middlewares);
  const handler = createRequestHandler({
    build: () => viteDevServer.ssrLoadModule("virtual:react-router/server-build") as Promise<ServerBuild>,
    getLoadContext,
  });
  app.use(pageAuth, pageActionGate, async (req, res, next) => {
    try {
      await handler(req, res, next);
    } catch (error) {
      if (error instanceof Error) viteDevServer.ssrFixStacktrace(error);
      next(error);
    }
  });
  return { app, close: () => viteDevServer.close() };
}
