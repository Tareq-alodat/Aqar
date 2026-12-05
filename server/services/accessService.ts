import type { Request, RequestHandler } from "express";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

/**
 * Cloudflare Access on staging (docs/deploy/staging.md). Cloudflare's edge already requires an
 * Access login; the app checks it again (defence in depth): every request must carry a valid
 * `Cf-Access-Jwt-Assertion` — signed by the team's keys (RS256), the application's AUD, the team
 * as issuer, not expired. The verified email is used by the dev quick login (super_admin only for
 * STAGING_ADMIN_EMAILS) and its audit entries.
 */

export interface AccessIdentity {
  /** Lower-cased. */
  email: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Locals {
      /** Set by `accessGate` on staging: the verified Cloudflare Access identity. */
      access?: AccessIdentity;
    }
  }
}

export interface AccessVerifier {
  verify(token: string): Promise<AccessIdentity | null>;
}

/** Verifies Access JWTs with the team's public keys (https://<team>.cloudflareaccess.com/cdn-cgi/access/certs, cached by jose). */
export function createAccessVerifier(o: { teamDomain: string; aud: string; keys?: JWTVerifyGetKey }): AccessVerifier {
  const issuer = `https://${o.teamDomain}`;
  const keys = o.keys ?? createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));
  return {
    async verify(token) {
      try {
        const { payload } = await jwtVerify(token, keys, { issuer, audience: o.aud, algorithms: ["RS256"] });
        const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
        return email ? { email } : null;
      } catch {
        return null;
      }
    },
  };
}

export const ACCESS_HEADER = "cf-access-jwt-assertion";

/** A request from this machine that did not come through Cloudflare (no Cloudflare headers): the deploy's health check. */
function isLocalDirect(req: Request): boolean {
  const peer = req.socket.remoteAddress ?? "";
  const loopback = peer === "127.0.0.1" || peer === "::1" || peer === "::ffff:127.0.0.1";
  return loopback && !req.headers["cf-ray"] && !req.headers["cf-connecting-ip"] && !req.headers[ACCESS_HEADER];
}

/**
 * The staging gate: 403 for every request without a valid Access JWT. Only GET /api/v1/health from
 * localhost (not through the tunnel) is exempt. Sets `res.locals.access`.
 */
export function accessGate(verifier: AccessVerifier): RequestHandler {
  return async (req, res, next) => {
    if (req.method === "GET" && req.path === "/api/v1/health" && isLocalDirect(req)) return next();
    const token = req.get(ACCESS_HEADER);
    const identity = token ? await verifier.verify(token) : null;
    if (!identity) {
      res.status(403).type("text/plain").set("Cache-Control", "no-store").send("Forbidden: Cloudflare Access login required.");
      return;
    }
    res.locals.access = identity;
    next();
  };
}
