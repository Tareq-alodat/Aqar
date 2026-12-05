/**
 * Notification services for page loaders/actions (the header bell in the root loader and
 * `/:lang/account/notifications`). Route modules reach `server/` only through `.server`
 * modules like this one, so it never enters the client bundle (lint rule + build guard,
 * `scripts/serverOnly.ts`).
 */
export { listNotifications, markRead, unreadCount, type NotificationView } from "../../../server/kernel/services/notificationService";
