import { registerEventHandler, registerStaffDirectory } from "../../kernel";
import { moderationStaffDirectory, onListingSubmitted } from "../../modules/moderation";

/**
 * Setup file for the DB tests (vitest.db.config.ts): they build routers and call services without `createServer`,
 * so the supervisor directory port (server/kernel/ports.ts) and the domain event handlers (server/kernel/events.ts)
 * are registered here, as `createServer` does.
 */
registerStaffDirectory(moderationStaffDirectory);
registerEventHandler("listing.submitted", onListingSubmitted);
