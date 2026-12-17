import type { Request, Response } from "express";
import type { Knex } from "knex";
import type { AppLoadContext } from "react-router";
import { requestMeta } from "../kernel";
import type { BackofficeDeps } from "../modules/moderation";
import type { AppEnv } from "../kernel";
import type { AccessIdentity } from "../kernel";
import type { QuickLoginStaging } from "../modules/identity";
import type { AuthCookies } from "../kernel";
import type { AuthService, RequestMeta, Session, SystemStatusSources } from "../kernel";
import type { AgentDeps } from "../modules/organizations";
import type { SubmissionDeps } from "../modules/listings";
import type { ViewConfig } from "../modules/listings";

/** Server services that page loaders/actions use (created once in server/app/createServer.ts). */
export interface AppServices {
  auth: AuthService;
  cookies: AuthCookies;
  /** Database for page loaders (map search SSR); public loaders use the same services as /api/v1. */
  db: Knex;
  /** View counting: visitor cookie settings (listing detail). */
  views: ViewConfig;
  /** Submit wizard: database, photo storage and phone keys (masking the lister's phone). */
  submission: SubmissionDeps;
  /** Back office (SPEC §9): database and the key for audit IP hashes. */
  backoffice: BackofficeDeps;
  /** Agent registration and licence renewal (SPEC §3): private documents, public logo storage, phone keys. */
  agents: AgentDeps;
  /** Origin of PUBLIC_BASE_URL (e.g. https://aqar.example), for absolute URLs such as canonical links. */
  publicOrigin: string;
  /** Dev quick login enabled (development only, DEV_QUICK_LOGIN=true; always false in production). */
  devQuickLogin: boolean;
  /** What the deployment is (server/kernel/appEnv.ts): staging shows the demo banner and disables calls. */
  appEnv: AppEnv;
  /** Staging quick login (host and super_admin emails), or null. */
  quickLoginStaging: QuickLoginStaging | null;
  /** Where the super_admin's "System status" card reads the deployed commit and the last parity check (SPEC §9). */
  systemStatus: SystemStatusSources;
}

declare module "react-router" {
  interface AppLoadContext {
    /** Signed-in session for this request (server only; pages get `ClientUser` from the root loader). */
    session: Session | null;
    services: AppServices;
    meta: RequestMeta;
    /** Staging: the verified Cloudflare Access identity (accessService.ts); null elsewhere. */
    access: AccessIdentity | null;
    /** The request's host name (staging quick login checks it is STAGING_HOST). */
    hostname: string;
  }
}

/**
 * `getLoadContext` for the React Router handler (server/app/createServer.ts). It
 * closes over this process's services, so loaders can never run without them.
 * `res.locals.session` is set by the `authenticate` middleware just before.
 */
export function createGetLoadContext(services: AppServices) {
  return (req: Request, res: Response): AppLoadContext => ({
    session: res.locals.session ?? null,
    services,
    meta: requestMeta(req),
    access: res.locals.access ?? null,
    hostname: req.hostname,
  });
}
