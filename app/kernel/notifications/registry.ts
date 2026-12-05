import type { TFunction } from "../i18n";
import type { Locale } from "../shared/locales";
import type { NotificationLike } from "./describe";

/**
 * Notification kinds (docs/architecture/modules.md §3.3): each module registers its own kinds — where they lead
 * and how their requested fields are labelled — and their texts live in i18n (`notifications.kinds.<kind>`,
 * both languages). The composition root (app/notificationKinds.ts) registers every module's kinds, so a new
 * module never edits the kernel.
 */
export interface NotificationKindDef {
  /** The page a notification of this kind opens, or null. `id` is the listing or application id (or the entity id). */
  link?(n: NotificationLike, ctx: { locale: Locale; t: TFunction; id: number | null | undefined }): { to: string; label: string } | null;
  /** The i18n key of a requested field's label (`data.fields`). */
  fieldLabelKey?(field: string): string;
}

const kinds = new Map<string, NotificationKindDef>();

/** Adds (or, on a dev reload, replaces) kinds. */
export function registerNotificationKinds(defs: Record<string, NotificationKindDef>): void {
  for (const [kind, def] of Object.entries(defs)) {
    if (!/^[a-z_]+$/.test(kind)) throw new Error(`invalid notification kind "${kind}"`);
    kinds.set(kind, def);
  }
}

export function notificationKind(kind: string): NotificationKindDef | undefined {
  return kinds.get(kind);
}

export function registeredNotificationKinds(): string[] {
  return [...kinds.keys()].sort();
}
