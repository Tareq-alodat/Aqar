import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { Knex } from "knex";
import { z } from "zod";

/**
 * The super_admin's "System status" card on the back-office home (SPEC §9): which commit is deployed and when, the
 * latest migration applied, and the last parity / contract check (SPEC §40.1a). Read-only, so each deploy can be
 * checked from the browser. Only the fields below ever leave this file: no paths, no environment values, no log
 * lines, no row ids. Anything missing or unreadable is `null` (the card shows "unknown" / "not reported yet").
 *
 * Sources, all written outside the app at deploy time (deploy/deploy.sh, deploy/parity.sh):
 * - `<release>/.deploy-info.json` `{ commit, deployedAt }`, written by deploy.sh when it switches to the release;
 *   for a release deployed by an older deploy.sh, `<release>/.deployed-sha` and that file's time.
 * - `knex_migrations` (the runtime role has SELECT on it, deploy/lib.sh), so it works before any status file exists.
 * - `<status dir>/parity.json`, written by parity.sh after every run (hourly and after each deploy).
 */
export interface SystemStatusSources {
  /** The running release's folder (the server's working directory). */
  releaseDir: string;
  /** Where parity.sh writes parity.json (default `<release>/.status`, a link to the data folder on the server). */
  statusDir: string;
}

export interface SystemStatus {
  deploy: { commit: string; deployedAt: string | null } | null;
  migration: { name: string; appliedAt: string } | null;
  parity: ParityStatus | null;
}

const count = z.number().int().nonnegative();
const parityFileSchema = z.object({
  result: z.enum(["ok", "mismatch", "error"]),
  checkedAt: z.iso.datetime(),
  properties: count.optional(),
  listings: count.optional(),
  tables: count.optional(),
  listingMismatches: count.optional(),
  listingIdMismatches: count.optional(),
});
export type ParityStatus = z.infer<typeof parityFileSchema>;

const deployFileSchema = z.object({ commit: z.string().regex(/^[0-9a-f]{7,40}$/), deployedAt: z.iso.datetime() });
const SHA = /^[0-9a-f]{7,40}$/;
const SHORT = 7;

export function systemStatusSources(releaseDir = process.cwd()): SystemStatusSources {
  return { releaseDir, statusDir: path.join(releaseDir, ".status") };
}

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as unknown;
  } catch {
    return null;
  }
}

async function readDeploy(releaseDir: string): Promise<SystemStatus["deploy"]> {
  const info = deployFileSchema.safeParse(await readJson(path.join(releaseDir, ".deploy-info.json")));
  if (info.success) return { commit: info.data.commit.slice(0, SHORT), deployedAt: new Date(info.data.deployedAt).toISOString() };
  // A release from an older deploy.sh: the commit file it always wrote, and when it was written.
  const file = path.join(releaseDir, ".deployed-sha");
  try {
    const sha = (await readFile(file, "utf8")).trim();
    if (!SHA.test(sha)) return null;
    return { commit: sha.slice(0, SHORT), deployedAt: (await stat(file)).mtime.toISOString() };
  } catch {
    return null;
  }
}

async function readMigration(db: Knex): Promise<SystemStatus["migration"]> {
  try {
    const row = (await db("knex_migrations").orderBy("id", "desc").first("name", "migration_time")) as { name: string; migration_time: Date } | undefined;
    if (!row) return null;
    return { name: row.name.replace(/\.(ts|js)$/, ""), appliedAt: new Date(row.migration_time).toISOString() };
  } catch {
    // No SELECT on knex_migrations (a server whose grants predate this card): show "unknown", never the error.
    return null;
  }
}

async function readParity(statusDir: string): Promise<ParityStatus | null> {
  const parsed = parityFileSchema.safeParse(await readJson(path.join(statusDir, "parity.json")));
  return parsed.success ? { ...parsed.data, checkedAt: new Date(parsed.data.checkedAt).toISOString() } : null;
}

/** The card's data. The caller has checked that the viewer is the super_admin. */
export async function readSystemStatus(db: Knex, sources: SystemStatusSources): Promise<SystemStatus> {
  const [deploy, migration, parity] = await Promise.all([readDeploy(sources.releaseDir), readMigration(db), readParity(sources.statusDir)]);
  return { deploy, migration, parity };
}
