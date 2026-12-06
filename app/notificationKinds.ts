import { agentsNotificationKinds } from "~/modules/organizations/components/notificationKinds";
import { moderationNotificationKinds } from "~/components/backoffice/notificationKinds";
import { registerNotificationKinds } from "~/kernel";

/**
 * Composition root: every module's notification kinds, registered with the kernel (loaded by app/root.tsx on the
 * server and in the browser). A new module adds its kinds here, never in the kernel.
 */
registerNotificationKinds({ ...moderationNotificationKinds, ...agentsNotificationKinds });
