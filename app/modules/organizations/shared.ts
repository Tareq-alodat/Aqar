/**
 * Organizations & licences — isomorphic entry (docs/architecture/modules.md §3.1): the licence rules and the
 * registration schemas. No React and no server code; the server may import this module's app side only from here.
 */
export * from "./license";
export * from "./schemas/agents";
export * from "./schemas/members";
