import { registerStaffDirectory } from "../../kernel";
import { moderationStaffDirectory } from "../../modules/moderation";

/**
 * Setup file for the DB tests (vitest.db.config.ts): they build routers and call services without `createServer`,
 * so the supervisor directory port (server/kernel/ports.ts) is registered here, as `createServer` does.
 */
registerStaffDirectory(moderationStaffDirectory);
