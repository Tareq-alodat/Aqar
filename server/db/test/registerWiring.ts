import { registerModuleWiring } from "../../app/wiring";

/**
 * Setup file for the DB tests (vitest.db.config.ts): they build routers and call services without `createServer`,
 * so the ports, domain event handlers, readiness checks and audit scopes are registered here, as `createServer` does.
 */
registerModuleWiring();
