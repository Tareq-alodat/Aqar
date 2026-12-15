import type { Knex } from "knex";

/**
 * In-app notifications (milestone 7b; email joins in milestone 15 behind `notify`).
 * The text is built at display time from i18n (`notifications.<kind>`), in the
 * reader's language. `data` holds display values only — the listing id and
 * title, a reason, field keys — never phones, emails or other personal data.
 */

type Db = Knex | Knex.Transaction;

/**
 * A notification kind (`^[a-z_]+$`, the database's CHECK). Each module owns its kinds: it sends them with
 * `notify` and registers how they render (app/kernel/notifications/registry.ts, app/notificationKinds.ts), so a
 * new module never edits the kernel.
 */
export type NotificationKind = string;

/** Display values only (never personal data). The fields below are the ones in use; modules may add their own. */
export interface NotificationData {
  [key: string]: unknown;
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
  entity: { type: "listing" | "agent_application" | "company" | "organization" | "price_proposal" | "market_transaction_batch"; id: number } | null,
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
