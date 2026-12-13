/**
 * Identity — isomorphic entry (docs/architecture/modules.md §1.2): the auth schemas and error codes (login,
 * registration, changing the password) and the dev quick-login types. No React and no server code; the server and
 * other modules may import this module's app side only from here.
 */
export * from "./devQuickLogin";
export * from "./schemas/auth";
export * from "./schemas/usersAdmin";
