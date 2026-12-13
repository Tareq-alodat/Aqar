import { agentsNotificationKinds } from "~/modules/organizations";
import { intelligenceNotificationKinds } from "~/modules/intelligence";
import { listingsNotificationKinds } from "~/modules/listings/shared";
import { moderationNotificationKinds } from "~/modules/moderation";
import { registerNotificationKinds } from "~/kernel";

/**
 * Composition root: every module's notification kinds, registered with the kernel (loaded by app/root.tsx on the
 * server and in the browser). A new module adds its kinds here, never in the kernel.
 */
registerNotificationKinds({ ...moderationNotificationKinds, ...agentsNotificationKinds, ...intelligenceNotificationKinds, ...listingsNotificationKinds });
