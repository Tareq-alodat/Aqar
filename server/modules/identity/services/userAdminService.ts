import type { Knex } from "knex";
import { DEFAULT_COUNTRY, normalizePhone, type Role, type UserStatus } from "../../../../app/kernel/shared";
import { hashPhone, readStatusHistory, recordAudit, recordStatusChange, staffDirectory, type Actor, type DirectoryAccount, type Secrets, type UserDirectory } from "../../../kernel";

/**
 * The users screen (SPEC §3, §9; milestone 7g), super_admin only: find users, suspend / reactivate with a required
 * reason (status history entity `user`, audit `user_suspended` / `user_reactivated`). Suspending ends the account's
 * sessions (the `users_revoke_sessions` trigger) and login answers `account_suspended`.
 *
 * - Nobody suspends themselves or a super_admin.
 * - A supervisor with an active profile is deactivated on the supervisors screen first, which reassigns their work.
 * - A suspended lister's listings stay as they are (their supervisor handles them).
 *
 * The list shows names and emails (staff only, like the supervisors list); never a phone. Phone search matches the
 * HMAC (`users.phone_hash`) without decrypting.
 */

type Db = Knex | Knex.Transaction;

export class UserAdminError extends Error {
  constructor(readonly code: "forbidden" | "not_found" | "reason_required" | "no_change" | "cannot_suspend_self" | "cannot_suspend_super_admin" | "supervisor_active") {
    super(code);
  }
}

export interface UserSearch {
  q?: string | null;
  role?: Role | null;
  status?: UserStatus | null;
  page?: number | null;
}

export interface UserRow {
  id: number;
  name: string;
  email: string;
  role: Role;
  status: UserStatus;
  createdAt: string;
  lastLoginAt: string | null;
}

export const USERS_PAGE_SIZE = 50;

const assertSuperAdmin = (actor: Actor) => {
  if (actor.role !== "super_admin") throw new UserAdminError("forbidden");
};

const toRow = (r: Record<string, unknown>): UserRow => ({
  id: r.id as number,
  name: r.name as string,
  email: r.email as string,
  role: r.role as Role,
  status: r.status as UserStatus,
  createdAt: (r.created_at as Date).toISOString(),
  lastLoginAt: r.last_login_at ? (r.last_login_at as Date).toISOString() : null,
});

const COLUMNS = ["id", "name", "email", "role", "status", "created_at", "last_login_at"];
const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** A phone typed in the search box, as its hash (null: not a phone, or no keys). */
function phoneHashOf(q: string, secrets: (() => Secrets) | undefined): string | null {
  if (!secrets || !/^[+0-9٠-٩۰-۹ ()\-.]{6,}$/.test(q)) return null;
  try {
    return hashPhone(normalizePhone(q, DEFAULT_COUNTRY.toUpperCase()), secrets().phoneHashKey);
  } catch {
    return null;
  }
}

/** Users matching the search, newest first (super_admin). `q`: an id, part of a name or email, or a phone. */
export async function searchUsers(db: Knex, actor: Actor, search: UserSearch, secrets?: () => Secrets): Promise<{ users: UserRow[]; page: number; hasMore: boolean }> {
  assertSuperAdmin(actor);
  const page = Math.max(1, search.page ?? 1);
  const q = db("users");
  const text = search.q?.trim();
  if (text) {
    const hash = phoneHashOf(text, secrets);
    const like = `%${likeEscape(text.toLowerCase())}%`;
    q.where((w) => {
      w.whereRaw("lower(name) LIKE ?", [like]).orWhereRaw("lower(email) LIKE ?", [like]);
      if (/^\d{1,9}$/.test(text)) w.orWhere("id", Number(text));
      if (hash) w.orWhere("phone_hash", hash);
    });
  }
  if (search.role) q.where("role", search.role);
  if (search.status) q.where("status", search.status);
  const rows = await q.orderBy("id", "desc").offset((page - 1) * USERS_PAGE_SIZE).limit(USERS_PAGE_SIZE + 1).select(COLUMNS);
  return { users: rows.slice(0, USERS_PAGE_SIZE).map(toRow), page, hasMore: rows.length > USERS_PAGE_SIZE };
}

export interface UserDetail extends UserRow {
  /** Account status changes, newest first. */
  history: Array<{ from: string | null; to: string; actorUserId: number | null; actorName: string | null; reason: string | null; at: string }>;
  /** A supervisor whose profile is active: suspend only after deactivating them on the supervisors screen. */
  activeSupervisor: boolean;
}

export async function getUserDetail(db: Knex, actor: Actor, id: number): Promise<UserDetail> {
  assertSuperAdmin(actor);
  const row = await db("users").where({ id }).first(COLUMNS);
  if (!row) throw new UserAdminError("not_found");
  const history = await readStatusHistory(db, "user", id);
  const names = await userDisplayNames(db, [...new Set(history.map((h) => h.actorUserId).filter((v): v is number => v !== null))]);
  return {
    ...toRow(row),
    activeSupervisor: row.role === "supervisor" && (await staffDirectory().isActiveSupervisor(db, id)),
    history: history.map((h) => ({ ...h, actorName: h.actorUserId === null ? null : (names.get(h.actorUserId) ?? null) })),
  };
}

/** Suspends or reactivates an account (super_admin, reason required). */
export async function setUserStatus(db: Knex, actor: Actor, id: number, status: UserStatus, reason: string, ctx: { ipHash?: string | null } = {}): Promise<UserRow> {
  assertSuperAdmin(actor);
  const why = reason.trim();
  if (!why) throw new UserAdminError("reason_required");
  return db.transaction(async (trx) => {
    const row = await trx("users").where({ id }).forUpdate().first(COLUMNS);
    if (!row) throw new UserAdminError("not_found");
    if (row.status === status) throw new UserAdminError("no_change");
    if (status === "suspended") {
      if (id === actor.id) throw new UserAdminError("cannot_suspend_self");
      if (row.role === "super_admin") throw new UserAdminError("cannot_suspend_super_admin");
      if (row.role === "supervisor" && (await staffDirectory().isActiveSupervisor(trx, id))) throw new UserAdminError("supervisor_active");
    }
    // The trigger revokes the account's refresh tokens on any status change (suspend and reactivate alike).
    await trx("users").where({ id }).update({ status });
    await recordStatusChange(trx, { entityType: "user", entityId: id, from: row.status, to: status, actorUserId: actor.id, reason: why });
    await recordAudit(trx, {
      actorUserId: actor.id,
      action: status === "suspended" ? "user_suspended" : "user_reactivated",
      entityType: "user",
      entityId: id,
      before: { status: row.status },
      after: { status },
      reason: why,
      ipHash: ctx.ipHash ?? null,
    });
    return toRow({ ...row, status });
  });
}

/** Display names by id (staff views only). */
export async function userDisplayNames(db: Db, ids: number[]): Promise<Map<number, string>> {
  if (!ids.length) return new Map();
  const rows = (await db("users").whereIn("id", ids).select("id", "name")) as Array<{ id: number; name: string }>;
  return new Map(rows.map((r) => [r.id, r.name]));
}

const ACCOUNT_COLUMNS = ["id", "name", "email", "role", "status"];

/** One account (organization members, SPEC §3.1), optionally locked. */
async function directoryAccount(db: Db, id: number, lock = false): Promise<DirectoryAccount | null> {
  const q = db("users").where({ id }).first(ACCOUNT_COLUMNS);
  if (lock) q.forUpdate();
  return ((await q) as DirectoryAccount | undefined) ?? null;
}

/** A lister joins (`agent`) or leaves (`owner`) an organization; the role change signs them out once (trigger). */
async function setListerRole(trx: Knex.Transaction, id: number, role: "owner" | "agent"): Promise<void> {
  await trx("users").where({ id }).whereIn("role", ["owner", "agent"]).update({ role, updated_at: trx.fn.now() });
}

/** Active owners and agents for the organization members picker (staff only): an id, part of a name or an email. */
async function findListers(db: Db, q: string, limit: number): Promise<DirectoryAccount[]> {
  const text = q.trim();
  if (!text) return [];
  const like = `%${likeEscape(text.toLowerCase())}%`;
  return (await db("users")
    .whereIn("role", ["owner", "agent"])
    .where("status", "active")
    .where((w) => {
      w.whereRaw("lower(name) LIKE ?", [like]).orWhereRaw("lower(email) LIKE ?", [like]);
      if (/^\d{1,9}$/.test(text)) w.orWhere("id", Number(text));
    })
    .orderBy("id")
    .limit(Math.min(50, Math.max(1, limit)))
    .select(ACCOUNT_COLUMNS)) as DirectoryAccount[];
}

/** Identity's implementation of the kernel's user directory port (server/kernel/ports.ts). */
export const identityUserDirectory: UserDirectory = { displayNames: userDisplayNames, account: directoryAccount, setListerRole, findListers };
