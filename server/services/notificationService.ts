import type { Knex } from "knex";

/**
 * In-app notifications (milestone 7b; email joins in milestone 15 behind `notify`).
 * The text is built at display time from i18n (`notifications.<kind>`), in the
 * reader's language. `data` holds display values only — the listing id and
 * title, a reason, field keys — never phones, emails or other personal data.
 */

type Db = Knex | Knex.Transaction;

export const NOTIFICATION_KINDS = [
  "listing_published",
  "listing_rejected",
  "listing_returned",
  // Staff (milestone 7b-2): a review past its deadline; a listing reassigned to them because it was overdue.
  "review_overdue",
  "review_reassigned",
  // Agent registration and office licences (milestone 7c). Applicant: the decision on their
  // registration or renewal. Staff: an application assigned to them, or the applicant's answer.
  // Agents: the office licence expires soon or is in its grace period (every 2 days).
  "agent_application_approved",
  "agent_application_rejected",
  "agent_application_info_requested",
  "license_renewal_approved",
  "license_renewal_rejected",
  "license_renewal_info_requested",
  "agent_application_assigned",
  "agent_application_answered",
  "license_expiring",
  "license_grace",
  // Milestone 7d. Lister: staff edited their listing; staff propose a new price for a published listing.
  // Staff: the lister accepted or declined the proposal.
  "listing_edited_by_staff",
  "price_proposal",
  "price_proposal_accepted",
  "price_proposal_declined",
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export interface NotificationData {
  listingId?: number;
  titleAr?: string | null;
  titleEn?: string | null;
  reason?: string;
  fields?: string[];
  /** Agent applications and licences: the office name (display only), dates, and whether it is a renewal. */
  applicationId?: number;
  companyNameAr?: string | null;
  companyNameEn?: string | null;
  applicationKind?: "registration" | "renewal";
  expiresOn?: string;
  graceUntil?: string;
}

export interface NotificationView {
  id: number;
  kind: NotificationKind;
  entityType: string | null;
  entityId: number | null;
  data: NotificationData;
  read: boolean;
  createdAt: string;
}

/** The one way to notify a user; call it inside the transaction of the action it reports. */
export async function notify(
  db: Db,
  userId: number,
  kind: NotificationKind,
  entity: { type: "listing" | "agent_application" | "company" | "price_proposal"; id: number } | null,
  data: NotificationData,
): Promise<void> {
  await db("notifications").insert({
    user_id: userId,
    kind,
    entity_type: entity?.type ?? null,
    entity_id: entity?.id ?? null,
    data: JSON.stringify(data),
  });
}

const PAGE_SIZE = 30;

/** The user's notifications, newest first (only their own). */
export async function listNotifications(db: Db, userId: number, page = 1): Promise<{ items: NotificationView[]; total: number; pageSize: number }> {
  const [rows, total] = await Promise.all([
    db("notifications")
      .where({ user_id: userId })
      .orderBy([
        { column: "created_at", order: "desc" },
        { column: "id", order: "desc" },
      ])
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE)
      .select("id", "kind", "entity_type", "entity_id", "data", "read_at", "created_at"),
    db("notifications").where({ user_id: userId }).count({ n: "*" }).first(),
  ]);
  return {
    items: rows.map((r: { id: string | number; kind: NotificationKind; entity_type: string | null; entity_id: string | number | null; data: NotificationData; read_at: Date | null; created_at: Date }) => ({
      id: Number(r.id),
      kind: r.kind,
      entityType: r.entity_type,
      entityId: r.entity_id === null ? null : Number(r.entity_id),
      data: r.data ?? {},
      read: r.read_at !== null,
      createdAt: r.created_at.toISOString(),
    })),
    total: Number(total?.n ?? 0),
    pageSize: PAGE_SIZE,
  };
}

export async function unreadCount(db: Db, userId: number): Promise<number> {
  const r = await db("notifications").where({ user_id: userId }).whereNull("read_at").count({ n: "*" }).first();
  return Number(r?.n ?? 0);
}

/** Marks the user's notifications read: the given ids (only theirs), or all of them. Returns how many changed. */
export async function markRead(db: Db, userId: number, ids: number[] | "all"): Promise<number> {
  const q = db("notifications").where({ user_id: userId }).whereNull("read_at");
  if (ids !== "all") q.whereIn("id", ids);
  return q.update({ read_at: db.fn.now() });
}
