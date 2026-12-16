import type { Knex } from "knex";
import {
  CLIENT_FLAG_KEYS,
  FEATURE_FLAG_KEYS,
  FEATURE_FLAGS,
  FLAG_ENVIRONMENTS,
  assertFeatureFlagKey,
  isFeatureFlagKey,
  resolveFeatureFlag,
  type ClientFeatureFlags,
  type FeatureFlagContext,
  type FeatureFlagDefinition,
  type FeatureFlagKey,
  type FeatureFlagRow,
  type FlagEnvironment,
  type FlagLevel,
  type FlagResolution,
  type FlagTarget,
} from "../../../app/kernel/shared/featureFlags";
import { currentAppEnv } from "../appEnv";
import { userDirectory } from "../ports";
import { recordAudit } from "./auditService";
import type { Actor } from "./scopeService";

/**
 * Feature flags (SPEC §32, milestone 7f-flags), the server side: the table read **into memory**, refreshed **every
 * minute** and at once in the process that made a change; no external service (§32.2). Reads are synchronous, so a
 * loader, a router or a job asks `isFeatureEnabled(key, { country, user })` without a query.
 *
 * Until the first load (and in unit tests) the snapshot is empty and every flag has its code default for the
 * current APP_ENV. Only the super_admin changes a flag, with a required reason; every change is audited
 * (`feature_flag_changed`, entity `feature_flag`, the row id, before/after).
 */

type Db = Knex | Knex.Transaction;

export const FEATURE_FLAG_REFRESH_MS = 60_000;

// On `globalThis`, like the ports: the build and Vite's dev server each load their own copy of the kernel.
const STORE = Symbol.for("aqar.kernel.featureFlags");
interface Snapshot {
  rows: FeatureFlagRow[];
  loadedAt: Date | null;
}
type Store = { [STORE]?: Snapshot };
const snapshot = (): Snapshot => ((globalThis as Store)[STORE] ??= { rows: [], loadedAt: null });

interface DbRow {
  id: number;
  key: string;
  level: FlagLevel;
  level_value: string | null;
  enabled: boolean | null;
  kill_switch: boolean;
  reason: string;
  updated_by: number;
  updated_at: Date;
}

const toRow = (r: DbRow): FeatureFlagRow => ({ key: r.key, level: r.level, levelValue: r.level_value, enabled: r.enabled, killSwitch: r.kill_switch });

/** Reads the whole table into memory (a handful of rows). Rows of keys no longer in the registry are ignored. */
export async function loadFeatureFlags(db: Db): Promise<void> {
  const rows = (await db("feature_flags").select("id", "key", "level", "level_value", "enabled", "kill_switch")) as DbRow[];
  const s = snapshot();
  s.rows = rows.filter((r) => isFeatureFlagKey(r.key)).map(toRow);
  s.loadedAt = new Date();
}

/** The refresh loop (started in server/index.ts, not in tests). A failed refresh keeps the last snapshot. */
export function startFeatureFlagRefresh(db: Knex, opts: { intervalMs?: number; log?: (m: string) => void } = {}): () => void {
  const log = opts.log ?? ((m: string) => console.error(m));
  const timer = setInterval(() => {
    loadFeatureFlags(db).catch((error: unknown) => log(`feature flags: refresh failed, keeping the last values: ${error instanceof Error ? error.message : String(error)}`));
  }, opts.intervalMs ?? FEATURE_FLAG_REFRESH_MS);
  timer.unref();
  return () => clearInterval(timer);
}

/** Tests: replace the in-memory rows (no database), or empty them (every flag back to its code default). */
export function setFeatureFlagRowsForTests(rows: FeatureFlagRow[] = []): void {
  for (const r of rows) assertFeatureFlagKey(r.key);
  const s = snapshot();
  s.rows = rows;
  s.loadedAt = rows.length ? new Date() : null;
}

/** Who and where (the environment comes from APP_ENV). */
export interface FlagReadContext {
  country?: string | null | undefined;
  user?: { id: number; role: string } | null | undefined;
}

const fullContext = (ctx: FlagReadContext = {}, environment: FlagEnvironment = currentAppEnv()): FeatureFlagContext => ({ environment, country: ctx.country, user: ctx.user });

/** Whether a flag is on for this context (§32.1). Throws on an unknown key. */
export function isFeatureEnabled(key: FeatureFlagKey, ctx?: FlagReadContext): boolean {
  return resolveFeatureFlag(key, snapshot().rows, fullContext(ctx)).enabled;
}

/** The booleans the root loader sends to the browser (registry entries with `client: true`). */
export function clientFeatureFlags(ctx?: FlagReadContext): ClientFeatureFlags {
  const out: ClientFeatureFlags = {};
  for (const key of CLIENT_FLAG_KEYS) out[key] = isFeatureEnabled(key, ctx);
  return out;
}

// ── The back-office screen (super_admin) ───────────────────────────────────────────────────────────────────────────

export class FeatureFlagError extends Error {
  constructor(readonly code: "forbidden" | "unknown_flag" | "reason_required" | "no_change" | "not_found" | "invalid_input") {
    super(code);
  }
}

const assertSuperAdmin = (actor: Actor) => {
  if (actor.role !== "super_admin") throw new FeatureFlagError("forbidden");
};

export interface FeatureFlagValueView {
  id: number;
  level: FlagLevel;
  levelValue: string | null;
  enabled: boolean | null;
  killSwitch: boolean;
  reason: string;
  updatedBy: number;
  updatedAt: string;
}

export interface FeatureFlagView {
  key: FeatureFlagKey;
  definition: FeatureFlagDefinition;
  killSwitch: boolean;
  /** The values set in the table (global row included), most specific level first. */
  values: FeatureFlagValueView[];
  /** What the flag resolves to per environment with no user or country (the screen's summary). */
  effective: Record<FlagEnvironment, FlagResolution>;
  /** What it resolves to in this process right now (its own APP_ENV, no user or country). */
  current: FlagResolution;
}

const LEVEL_ORDER: Record<FlagLevel, number> = { user: 0, user_group: 1, country: 2, environment: 3, global: 4 };

/** Every registered flag with its values (read from the table, not the snapshot, so the screen is never stale). */
export async function listFeatureFlags(db: Db, actor: Actor): Promise<FeatureFlagView[]> {
  assertSuperAdmin(actor);
  const rows = ((await db("feature_flags").orderBy("id").select("*")) as DbRow[]).filter((r) => isFeatureFlagKey(r.key));
  const all = rows.map(toRow);
  const env = currentAppEnv();
  return FEATURE_FLAG_KEYS.map((key) => {
    const own = rows.filter((r) => r.key === key).sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || String(a.level_value).localeCompare(String(b.level_value)));
    const effective = Object.fromEntries(FLAG_ENVIRONMENTS.map((e) => [e, resolveFeatureFlag(key, all, { environment: e })])) as Record<FlagEnvironment, FlagResolution>;
    return {
      key,
      definition: FEATURE_FLAGS[key],
      killSwitch: own.some((r) => r.kill_switch),
      values: own.map((r) => ({ id: r.id, level: r.level, levelValue: r.level_value, enabled: r.enabled, killSwitch: r.kill_switch, reason: r.reason, updatedBy: r.updated_by, updatedAt: r.updated_at.toISOString() })),
      effective,
      current: effective[env],
    };
  });
}

const auditValues = (key: string, target: FlagTarget, r: { enabled: boolean | null; kill_switch: boolean } | undefined) => ({
  key,
  level: target.level,
  level_value: target.levelValue,
  enabled: r ? r.enabled : null,
  kill_switch: r ? r.kill_switch : false,
});

const findRow = (trx: Db, key: string, target: FlagTarget) => {
  const q = trx("feature_flags").where({ key, level: target.level });
  return (target.levelValue === null ? q.whereNull("level_value") : q.where({ level_value: target.levelValue })).forUpdate().first() as Promise<DbRow | undefined>;
};

async function writeChange(
  db: Knex,
  actor: Actor,
  key: FeatureFlagKey,
  target: FlagTarget,
  next: (row: DbRow | undefined) => { enabled: boolean | null; kill_switch: boolean } | null,
  reason: string,
  ctx: { ipHash?: string | null },
): Promise<void> {
  assertSuperAdmin(actor);
  if (!isFeatureFlagKey(key)) throw new FeatureFlagError("unknown_flag");
  const why = reason.trim();
  if (!why) throw new FeatureFlagError("reason_required");
  await db.transaction(async (trx) => {
    if (target.level === "user") {
      // `users` belongs to identity: through the kernel's user-directory port.
      if (!(await userDirectory().account(trx, Number(target.levelValue)))) throw new FeatureFlagError("not_found");
    }
    const row = await findRow(trx, key, target);
    const after = next(row);
    const unchanged = after === null ? !row : row !== undefined && row.enabled === after.enabled && row.kill_switch === after.kill_switch;
    if (unchanged) throw new FeatureFlagError("no_change");
    let id: number;
    if (after === null) {
      id = row!.id;
      await trx("feature_flags").where({ id }).delete();
    } else if (row) {
      id = row.id;
      await trx("feature_flags").where({ id }).update({ ...after, reason: why, updated_by: actor.id, updated_at: trx.fn.now() });
    } else {
      const [inserted] = await trx("feature_flags").insert({ key, level: target.level, level_value: target.levelValue, ...after, reason: why, updated_by: actor.id }).returning("id");
      id = Number((inserted as { id: number }).id);
    }
    await recordAudit(trx, {
      actorUserId: actor.id,
      action: "feature_flag_changed",
      entityType: "feature_flag",
      entityId: id,
      before: auditValues(key, target, row),
      after: auditValues(key, target, after ?? undefined),
      reason: why,
      ipHash: ctx.ipHash ?? null,
    });
  });
  // At once in this process; the others pick it up within a minute (§32.2).
  await loadFeatureFlags(db);
}

/**
 * Sets a flag's value at one level (`on` / `off`) or removes it (`clear`). On the global row a kill switch stays as
 * it is: clearing the value of a killed flag keeps the row for the kill switch.
 */
export async function setFeatureFlag(db: Knex, actor: Actor, change: { key: FeatureFlagKey; level: FlagLevel; levelValue: string | null; value: "on" | "off" | "clear" }, reason: string, ctx: { ipHash?: string | null } = {}): Promise<void> {
  const target: FlagTarget = { level: change.level, levelValue: change.levelValue };
  await writeChange(
    db,
    actor,
    change.key,
    target,
    (row) => {
      const kill = row?.kill_switch ?? false;
      if (change.value === "clear") {
        if (!row || row.enabled === null) return row ? { enabled: null, kill_switch: kill } : null;
        return kill ? { enabled: null, kill_switch: true } : null;
      }
      return { enabled: change.value === "on", kill_switch: kill };
    },
    reason,
    ctx,
  );
}

/** Turns a flag's kill switch on or off (on the global row; §32.1: off everywhere, over every level). */
export async function setKillSwitch(db: Knex, actor: Actor, key: FeatureFlagKey, on: boolean, reason: string, ctx: { ipHash?: string | null } = {}): Promise<void> {
  await writeChange(
    db,
    actor,
    key,
    { level: "global", levelValue: null },
    (row) => {
      if (on) return { enabled: row?.enabled ?? null, kill_switch: true };
      if (!row) return null;
      return row.enabled === null ? null : { enabled: row.enabled, kill_switch: false };
    },
    reason,
    ctx,
  );
}
