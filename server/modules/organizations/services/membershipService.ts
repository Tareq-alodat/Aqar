import type { Knex } from "knex";
import type { LicenseStatus, OrganizationErrorCode, OrganizationKind, OrganizationListQuery, RemoveMemberInput } from "../../../../app/modules/organizations/shared";
import { todayIn } from "../../../../app/modules/organizations/shared";
import { emit, notify, recordAudit, recordStatusChange, userDirectory, whereAreaInScope, type Actor } from "../../../kernel";
import { organizationLicense, organizationLicenses } from "./licenseService";
import { getAreaPath } from "../../geo";

/**
 * Organization members (SPEC §3.1, milestone 7h; the flat model approved 2026-12-13).
 *
 * - **No roles:** every active member has the same rights (the organization's listings, its commission terms and
 *   amounts, licence renewals, its subscription and seats). There is no owner and no ownership transfer.
 * - **Staff only:** the super_admin, or a supervisor whose scope contains the organization's office area, adds and
 *   removes members (an organization without an office area: the super_admin only). Never self-service, never by
 *   invitation. Out of scope is not found.
 * - **One function per action** for both entry points: the back-office "Organization members" screen and the
 *   reviewer linking an applicant at registration approval (`agentReviewService`).
 * - **Adding:** an active owner or agent with no active membership; they become `agent` (signed out once). Seats
 *   are limited by `org_seats` (SPEC §38, from 9c); a broker's organization has one member.
 * - **Removing:** a required reason; their listings of the organization move to the member the remover picks, or
 *   stay until the next member is added when nobody is left (listings module, through the domain events). They
 *   go back to `owner` (signed out once) and lose access at once.
 * - Both are recorded in `status_history` (entity `organization_member`) and `audit_log` (entity `organization`).
 */

type Db = Knex | Knex.Transaction;

export class OrganizationError extends Error {
  constructor(readonly code: OrganizationErrorCode) {
    super(code);
  }
}

export interface MembershipContext {
  ipHash?: string | null;
}

const isStaff = (actor: Actor) => actor.role === "super_admin" || actor.role === "supervisor";

interface OrganizationRow {
  id: number;
  kind: OrganizationKind;
  name_ar: string;
  name_en: string | null;
  office_admin_area_id: number | null;
}

const ORG_COLUMNS = ["o.id", "o.kind", "o.name_ar", "o.name_en", "o.office_admin_area_id"];

/** The organization if the actor is staff and it is in their scope (else not found). `lock` serializes membership changes. */
export async function scopedOrganization(db: Db, actor: Actor, id: number, lock = false): Promise<OrganizationRow> {
  if (!isStaff(actor)) throw new OrganizationError("not_found");
  const q = whereAreaInScope(db("organizations as o").where("o.id", id), actor, "o.office_admin_area_id").first(ORG_COLUMNS);
  if (lock) q.forUpdate();
  const row = (await q) as OrganizationRow | undefined;
  if (!row) throw new OrganizationError("not_found");
  return row;
}

/** The organization, locked, for a staff actor whose right was checked elsewhere (registration review). */
async function lockedOrganization(db: Knex.Transaction, actor: Actor, id: number): Promise<OrganizationRow> {
  if (!isStaff(actor)) throw new OrganizationError("not_found");
  const row = (await db("organizations as o").where("o.id", id).forUpdate().first(ORG_COLUMNS)) as OrganizationRow | undefined;
  if (!row) throw new OrganizationError("not_found");
  return row;
}

/** The organization a user is an active member of, or null. */
export async function activeOrganizationId(db: Db, userId: number): Promise<number | null> {
  const row = await db("organization_members").where({ user_id: userId }).whereNull("removed_at").first("organization_id");
  return (row?.organization_id as number | undefined) ?? null;
}

/** The organization's active members (user ids, by joining order). */
export async function activeMemberIds(db: Db, organizationId: number): Promise<number[]> {
  return (await db("organization_members").where({ organization_id: organizationId }).whereNull("removed_at").orderBy("joined_at").orderBy("id").pluck("user_id")) as number[];
}

/**
 * Seats (SPEC §38): how many active members the organization may have, or null for no limit. The `org_seats`
 * entitlement and the entitlement service arrive with milestone 9c; until then there is no limit (SPEC §18).
 */
export async function organizationSeatLimit(_db: Db, _organizationId: number): Promise<number | null> {
  return null;
}

// ── Adding and removing ─────────────────────────────────────────────────────

export interface AddMemberOptions {
  /** The registration approval notifies the applicant itself (approved), so the "you were added" notice is skipped. */
  notifyUser?: boolean;
  /**
   * Registration approval only: the actor's right comes from deciding the application (its assignee or the
   * super_admin, checked by the review), so the organization's own office area need not be in their scope — the
   * applicant's office area may differ from the organization's (SPEC §3.1). Every other check still applies.
   */
  viaRegistrationReview?: boolean;
}

/**
 * Adds an existing user to an organization (SPEC §3.1), inside the caller's transaction. Checks the actor's scope,
 * the user (active owner or agent), one active membership, the broker rule and the seats; then the role, history,
 * audit, the listings of a dormant organization (domain event) and the user's notification.
 */
export async function addMember(trx: Knex.Transaction, actor: Actor, organizationId: number, userId: number, ctx: MembershipContext = {}, opts: AddMemberOptions = {}): Promise<{ membershipId: number }> {
  // The organization's row lock serializes adds and removes of one organization (seat counting).
  const org = opts.viaRegistrationReview ? await lockedOrganization(trx, actor, organizationId) : await scopedOrganization(trx, actor, organizationId, true);
  const account = await userDirectory().account(trx, userId, true);
  if (!account) throw new OrganizationError("user_not_found");
  if (account.status !== "active" || (account.role !== "owner" && account.role !== "agent")) throw new OrganizationError("user_not_eligible");
  const current = await activeOrganizationId(trx, userId);
  if (current === organizationId) throw new OrganizationError("already_member");
  if (current !== null) throw new OrganizationError("member_elsewhere");
  const members = await activeMemberIds(trx, organizationId);
  if (org.kind === "broker" && members.length >= 1) throw new OrganizationError("broker_single_member");
  const seats = await organizationSeatLimit(trx, organizationId);
  if (seats !== null && members.length >= seats) throw new OrganizationError("subscription_limit_reached");

  const [row] = await trx("organization_members").insert({ organization_id: organizationId, user_id: userId, added_by: actor.id }).returning("id");
  const membershipId = row.id as number;
  if (account.role === "owner") await userDirectory().setListerRole(trx, userId, "agent");
  await recordStatusChange(trx, { entityType: "organization_member", entityId: membershipId, from: null, to: "active", actorUserId: actor.id });
  await recordAudit(trx, {
    actorUserId: actor.id,
    action: "org_member_added",
    entityType: "organization",
    entityId: organizationId,
    after: { user_id: userId, membership_id: membershipId, role_before: account.role },
    ipHash: ctx.ipHash ?? null,
  });
  await emit(trx, "organization.member_added", { organizationId, userId, memberIds: [...members, userId], actorUserId: actor.id });
  if (opts.notifyUser !== false) {
    await notify(trx, userId, "org_member_added", { type: "organization", id: organizationId }, { companyNameAr: org.name_ar, companyNameEn: org.name_en });
  }
  return { membershipId };
}

/**
 * Removes a member (SPEC §3.1) with a required reason. `reassignTo`: the active member who takes over their listings
 * of the organization; required while other members remain, and must be null when nobody is left (the listings
 * then wait for the next member added).
 */
export async function removeMember(db: Knex, actor: Actor, organizationId: number, input: RemoveMemberInput, ctx: MembershipContext = {}): Promise<void> {
  const reason = input.reason.trim();
  if (!reason) throw new OrganizationError("reason_required");
  await db.transaction(async (trx) => {
    const org = await scopedOrganization(trx, actor, organizationId, true);
    const membership = await trx("organization_members").where({ organization_id: organizationId, user_id: input.userId }).whereNull("removed_at").forUpdate().first("id");
    if (!membership) throw new OrganizationError("not_member");
    const others = (await activeMemberIds(trx, organizationId)).filter((id) => id !== input.userId);
    if (others.length && input.reassignTo === null) throw new OrganizationError("reassign_required");
    if (input.reassignTo !== null && !others.includes(input.reassignTo)) throw new OrganizationError("reassign_invalid");

    await trx("organization_members").where({ id: membership.id }).update({ removed_at: trx.fn.now(), removed_by: actor.id, removal_reason: reason });
    const account = await userDirectory().account(trx, input.userId, true);
    if (account?.role === "agent") await userDirectory().setListerRole(trx, input.userId, "owner");
    await recordStatusChange(trx, { entityType: "organization_member", entityId: membership.id, from: "active", to: "removed", actorUserId: actor.id, reason });
    await recordAudit(trx, {
      actorUserId: actor.id,
      action: "org_member_removed",
      entityType: "organization",
      entityId: organizationId,
      before: { user_id: input.userId, membership_id: membership.id },
      after: { reassign_to: input.reassignTo, members_left: others.length },
      reason,
      ipHash: ctx.ipHash ?? null,
    });
    await emit(trx, "organization.member_removed", { organizationId, userId: input.userId, reassignTo: input.reassignTo, actorUserId: actor.id });
    await notify(trx, input.userId, "org_member_removed", { type: "organization", id: organizationId }, { companyNameAr: org.name_ar, companyNameEn: org.name_en });
  });
}

// ── Back office: Organization members ───────────────────────────────────────

export const ORGANIZATIONS_PAGE_SIZE = 50;

export interface OrganizationListItem {
  id: number;
  kind: OrganizationKind;
  nameAr: string;
  nameEn: string | null;
  licenseNumber: string | null;
  areaAr: string | null;
  areaEn: string | null;
  members: number;
  license: LicenseStatus;
}

/** Office area names by id (the geo module's area path; its last item is the area itself). */
async function officeAreaNames(db: Knex, ids: Array<number | null>): Promise<Map<number, { nameAr: string; nameEn: string }>> {
  const out = new Map<number, { nameAr: string; nameEn: string }>();
  for (const id of new Set(ids.filter((v): v is number => v !== null))) {
    const self = (await getAreaPath(db, id)).at(-1);
    if (self) out.set(id, { nameAr: self.name_ar, nameEn: self.name_en });
  }
  return out;
}

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Organizations in the actor's scope (by office area; without one: super_admin only), by name. `q`: name, licence number or id. */
export async function listOrganizations(db: Knex, actor: Actor, query: OrganizationListQuery, today = todayIn()) {
  if (!isStaff(actor)) throw new OrganizationError("not_found");
  const base = () => {
    const q = whereAreaInScope(db("organizations as o"), actor, "o.office_admin_area_id");
    const text = query.q?.trim();
    if (text) {
      const like = `%${likeEscape(text.toLowerCase())}%`;
      q.where((w) => {
        w.whereRaw("lower(o.name_ar) LIKE ?", [like]).orWhereRaw("lower(coalesce(o.name_en, '')) LIKE ?", [like]).orWhereRaw("lower(coalesce(o.license_number, '')) LIKE ?", [like]);
        if (/^\d{1,9}$/.test(text)) w.orWhere("o.id", Number(text));
      });
    }
    return q;
  };
  const rows = (await base()
    .orderBy("o.name_ar")
    .orderBy("o.id")
    .limit(ORGANIZATIONS_PAGE_SIZE)
    .offset((query.page - 1) * ORGANIZATIONS_PAGE_SIZE)
    .select(
      ...ORG_COLUMNS,
      "o.license_number",
      db.raw("(SELECT count(*)::int FROM organization_members m WHERE m.organization_id = o.id AND m.removed_at IS NULL) AS members"),
    )) as Array<OrganizationRow & { license_number: string | null; members: number }>;
  const total = await base().count({ n: "*" }).first();
  const licenses = await organizationLicenses(db, rows.map((r) => r.id), today);
  const areas = await officeAreaNames(db, rows.map((r) => r.office_admin_area_id));
  const items: OrganizationListItem[] = rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    nameAr: r.name_ar,
    nameEn: r.name_en,
    licenseNumber: r.license_number,
    areaAr: areas.get(r.office_admin_area_id ?? 0)?.nameAr ?? null,
    areaEn: areas.get(r.office_admin_area_id ?? 0)?.nameEn ?? null,
    members: r.members,
    license: licenses.get(r.id)!.status,
  }));
  return { items, total: Number(total?.n ?? 0), page: query.page, pageSize: ORGANIZATIONS_PAGE_SIZE };
}

export interface OrganizationMemberView {
  userId: number;
  name: string;
  email: string;
  joinedAt: string;
  addedBy: string | null;
}

export interface FormerMemberView {
  userId: number;
  name: string;
  joinedAt: string;
  removedAt: string;
  removedBy: string | null;
  reason: string;
}

export interface OrganizationDetail {
  id: number;
  kind: OrganizationKind;
  nameAr: string;
  nameEn: string | null;
  licenseNumber: string | null;
  officeArea: { nameAr: string; nameEn: string } | null;
  license: LicenseStatus;
  members: OrganizationMemberView[];
  /** The last 20 removed members, newest first (staff only). */
  formerMembers: FormerMemberView[];
  /** Null: no limit (before 9c). */
  seatLimit: number | null;
}

/** One organization with its members and licence (staff in scope). */
export async function getOrganization(db: Knex, actor: Actor, id: number, today = todayIn()): Promise<OrganizationDetail> {
  const org = await scopedOrganization(db, actor, id);
  const [extra, license, rows, formerRows, seatLimit] = await Promise.all([
    db("organizations").where({ id }).first("license_number"),
    organizationLicense(db, id, today),
    db("organization_members").where({ organization_id: id }).whereNull("removed_at").orderBy("joined_at").orderBy("id").select("user_id", "joined_at", "added_by"),
    db("organization_members").where({ organization_id: id }).whereNotNull("removed_at").orderBy("removed_at", "desc").orderBy("id", "desc").limit(20).select("user_id", "joined_at", "removed_at", "removed_by", "removal_reason"),
    organizationSeatLimit(db, id),
  ]);
  const members = rows as Array<{ user_id: number; joined_at: Date; added_by: number | null }>;
  const former = formerRows as Array<{ user_id: number; joined_at: Date; removed_at: Date; removed_by: number | null; removal_reason: string }>;
  const area = (await officeAreaNames(db, [org.office_admin_area_id])).get(org.office_admin_area_id ?? 0) ?? null;
  const directory = userDirectory();
  const accounts = await Promise.all(members.map((m) => directory.account(db, m.user_id)));
  const names = await directory.displayNames(db, [...new Set([...members.map((m) => m.added_by), ...former.flatMap((f) => [f.user_id, f.removed_by])].filter((v): v is number => v !== null))]);
  return {
    id: org.id,
    kind: org.kind,
    nameAr: org.name_ar,
    nameEn: org.name_en,
    licenseNumber: extra?.license_number ?? null,
    officeArea: area,
    license: license!.status,
    members: members.map((m, i) => ({
      userId: m.user_id,
      name: accounts[i]?.name ?? "",
      email: accounts[i]?.email ?? "",
      joinedAt: m.joined_at.toISOString(),
      addedBy: m.added_by === null ? null : (names.get(m.added_by) ?? null),
    })),
    formerMembers: former.map((f) => ({
      userId: f.user_id,
      name: names.get(f.user_id) ?? "",
      joinedAt: f.joined_at.toISOString(),
      removedAt: f.removed_at.toISOString(),
      removedBy: f.removed_by === null ? null : (names.get(f.removed_by) ?? null),
      reason: f.removal_reason,
    })),
    seatLimit,
  };
}

export interface MemberCandidate {
  id: number;
  name: string;
  email: string;
  role: "owner" | "agent";
  /** `eligible`: can be added; `member_here` / `member_elsewhere`: already an active member. */
  state: "eligible" | "member_here" | "member_elsewhere";
}

/** Users the actor could add to the organization (staff in scope): active owners and agents matching `q`. */
export async function memberCandidates(db: Knex, actor: Actor, organizationId: number, q: string): Promise<MemberCandidate[]> {
  await scopedOrganization(db, actor, organizationId);
  const found = await userDirectory().findListers(db, q, 20);
  if (!found.length) return [];
  const memberships = (await db("organization_members").whereIn("user_id", found.map((u) => u.id)).whereNull("removed_at").select("user_id", "organization_id")) as Array<{ user_id: number; organization_id: number }>;
  const orgOf = new Map(memberships.map((m) => [m.user_id, m.organization_id]));
  return found.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role as "owner" | "agent",
    state: !orgOf.has(u.id) ? "eligible" : orgOf.get(u.id) === organizationId ? "member_here" : "member_elsewhere",
  }));
}

// ── Account: the member's own organization ──────────────────────────────────

export interface MyOrganization {
  id: number;
  kind: OrganizationKind;
  nameAr: string;
  nameEn: string | null;
  logoUrl: string | null;
  isVerified: boolean;
  licenseNumber: string | null;
  license: LicenseStatus;
  /** Names and joining dates only: never a member's phone or email. */
  members: Array<{ name: string; joinedAt: string; isMe: boolean }>;
}

/** The signed-in member's organization (read-only), or null when they are not an active member. */
export async function getMyOrganization(db: Knex, userId: number, today = todayIn()): Promise<MyOrganization | null> {
  const organizationId = await activeOrganizationId(db, userId);
  if (organizationId === null) return null;
  const [org, license, rows] = await Promise.all([
    db("organizations").where({ id: organizationId }).first("id", "kind", "name_ar", "name_en", "logo_url", "is_verified", "license_number"),
    organizationLicense(db, organizationId, today),
    db("organization_members").where({ organization_id: organizationId }).whereNull("removed_at").orderBy("joined_at").orderBy("id").select("user_id", "joined_at"),
  ]);
  const members = rows as Array<{ user_id: number; joined_at: Date }>;
  const names = await userDirectory().displayNames(db, members.map((m) => m.user_id));
  return {
    id: org.id,
    kind: org.kind,
    nameAr: org.name_ar,
    nameEn: org.name_en,
    logoUrl: org.logo_url,
    isVerified: Boolean(org.is_verified),
    licenseNumber: org.license_number,
    license: license!.status,
    members: members.map((m) => ({ name: names.get(m.user_id) ?? "", joinedAt: m.joined_at.toISOString(), isMe: m.user_id === userId })),
  };
}

/** Public display of listers' organizations (SPEC §3.1, §10): name, logo, verified badge; by id. */
export async function organizationCards(db: Db, ids: number[]): Promise<Map<number, { nameAr: string; nameEn: string | null; logoUrl: string | null; verified: boolean }>> {
  if (!ids.length) return new Map();
  const rows = (await db("organizations").whereIn("id", [...new Set(ids)]).select("id", "name_ar", "name_en", "logo_url", "is_verified")) as Array<{ id: number; name_ar: string; name_en: string | null; logo_url: string | null; is_verified: boolean }>;
  return new Map(rows.map((r) => [r.id, { nameAr: r.name_ar, nameEn: r.name_en, logoUrl: r.logo_url, verified: Boolean(r.is_verified) }]));
}
