import express, { Router, type ErrorRequestHandler, type Request } from "express";
import type { Knex } from "knex";
import { authenticate } from "../kernel";
import { rateLimit } from "../kernel";
import type { Limiters } from "../kernel";
import type { SubmissionDeps } from "../modules/listings";
import type { ViewConfig } from "../modules/listings";
import { apiPasswordGate } from "../kernel";
import { agentsBackofficeRouter, agentsRouter, organizationsBackofficeRouter, type AgentDeps } from "../modules/organizations";
import { authRouter, usersAdminRouter, type AuthApiDeps } from "../modules/identity";
import { adminRouter } from "../kernel";
import { backofficeRouter, type BackofficeDeps } from "../modules/moderation";
import { devQuickLoginRouter, type DevQuickLoginDeps } from "../modules/identity";
import { StorageQuotaError } from "../kernel";
import { healthRouter, type HealthDeps } from "../kernel";
import { listingRouter, reportsBackofficeRouter } from "../modules/listings";
import { officialStatsRouter, referenceDealsRouter } from "../modules/intelligence";
import { DuplicateOfferError, myListingsRouter } from "../modules/listings";
import { searchRouter } from "../modules/search";

export interface ApiDeps extends HealthDeps {
  /** Auth routes and session resolution; omitted only in tests of other routers. */
  auth?: AuthApiDeps;
  limiters?: Limiters;
  /** Map search, listings and areas; omitted only in tests of other routers. */
  db?: Knex;
  /** View counting (listing detail); needed with `db`. */
  views?: ViewConfig;
  /** Submit wizard (storage, phone keys); omitted only in tests of other routers. */
  submission?: SubmissionDeps;
  /** Back office (supervisors, assignment); omitted only in tests of other routers. */
  backoffice?: BackofficeDeps;
  /** Agent registration and licence renewal (applicant side); needs `backoffice` for the audit IP key. */
  agents?: AgentDeps;
  /** Dev quick login (development only, SPEC §20). Without it the route is not registered at all (404). */
  devQuickLogin?: DevQuickLoginDeps;
}

/**
 * Endpoints with their own limit, not counted in the general one:
 * /map/points (60/min), /areas/suggest (120/min), /areas/at (120/min) and the listing view beacon (30/min).
 */
const hasOwnLimit = (req: Request) =>
  req.path === "/map/points" ||
  req.path.startsWith("/map/groups/") ||
  req.path === "/areas/suggest" ||
  req.path === "/areas/at" ||
  /^\/listings\/[^/]+\/view$/.test(req.path);

/** REST API mounted at /api/v1. */
export function createApiRouter(deps: ApiDeps): Router {
  const api = Router();
  // Limit first, so a flood costs no database work.
  if (deps.limiters) api.use(rateLimit(deps.limiters.api, { skip: hasOwnLimit }));
  api.use(express.json({ limit: "1mb" }));
  if (deps.auth) api.use(authenticate(deps.auth.service, deps.auth.cookies), apiPasswordGate);

  api.use("/health", healthRouter(deps));
  if (deps.auth) api.use("/auth", authRouter(deps.auth));
  if (deps.devQuickLogin) api.use(devQuickLoginRouter(deps.devQuickLogin));
  if (deps.db) api.use(searchRouter({ db: deps.db, limiters: deps.limiters }));
  if (deps.db && deps.views) api.use(listingRouter({ db: deps.db, views: deps.views, limiters: deps.limiters }));
  if (deps.submission) api.use(myListingsRouter({ ...deps.submission, limiters: deps.limiters }));
  if (deps.agents && deps.backoffice) api.use(agentsRouter({ ...deps.agents, limiters: deps.limiters, ipHashSecret: deps.backoffice.ipHashSecret }));
  // Agent registrations and licences: the organizations module's part of the back office, before the rest.
  if (deps.backoffice?.agents) {
    const { db, ipHashSecret, phoneSecrets, agents } = deps.backoffice;
    api.use("/backoffice", agentsBackofficeRouter({ db, ipHashSecret, phoneSecrets, agents }));
  }
  // Organizations and their members (milestone 7h): the back-office screen and the member's own organization.
  if (deps.backoffice) api.use(organizationsBackofficeRouter({ db: deps.backoffice.db, ipHashSecret: deps.backoffice.ipHashSecret }));
  // Administration (milestone 7g): countries and the audit browser (kernel), the users screen (identity).
  if (deps.backoffice) {
    const { db, ipHashSecret, phoneSecrets } = deps.backoffice;
    api.use("/backoffice", adminRouter({ db, ipHashSecret }));
    api.use("/backoffice", usersAdminRouter({ db, ipHashSecret, phoneSecrets }));
  }
  // Listing reports (SPEC §10, flag `listing_reports`): the listings module's part of the back office.
  if (deps.backoffice) api.use("/backoffice", reportsBackofficeRouter({ db: deps.backoffice.db, ipHashSecret: deps.backoffice.ipHashSecret }));
  // Official market statistics (SPEC §40.15): super_admin only; the intelligence module's part of the back office.
  if (deps.backoffice) api.use("/backoffice/official-stats", officialStatsRouter({ db: deps.backoffice.db }));
  // Reference deals from partner offices (SPEC §28.9, flag `reference_deals`): staff only; the scans in private storage.
  if (deps.backoffice?.agents) {
    const { db, ipHashSecret, phoneSecrets, agents } = deps.backoffice;
    api.use("/backoffice/reference-deals", referenceDealsRouter({ db, ipHashSecret, secrets: phoneSecrets, files: agents.files }));
  }
  if (deps.backoffice) api.use("/backoffice", backofficeRouter({ ...deps.backoffice, submission: deps.backoffice.submission ?? deps.submission }));

  api.use((_req, res) => {
    res.status(404).json({ error: "not_found" });
  });

  const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
    // Malformed JSON bodies are client errors.
    if ((err as { type?: string } | null)?.type === "entity.parse.failed") {
      res.status(400).json({ error: "invalid_json" });
      return;
    }
    // Staging upload quota (UPLOAD_QUOTA_MB): the upload is refused, nothing was written.
    if (err instanceof StorageQuotaError) {
      res.status(507).json({ error: "storage_quota_exceeded" });
      return;
    }
    // One active lister per property (SPEC §40.1a): whichever write path hit it, one fixed neutral answer.
    if (err instanceof DuplicateOfferError) {
      res.status(409).json({ error: "listing_duplicate_offer" });
      return;
    }
    // Never echo error details (they could contain request data) to clients.
    console.error("[api] unhandled error:", err instanceof Error ? err.message : "unknown");
    res.status(500).json({ error: "internal_error" });
  };
  api.use(errorHandler);

  return api;
}
