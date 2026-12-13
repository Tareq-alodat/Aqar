/**
 * Identity module — server entry (SPEC §13, §20.2; docs/architecture/modules.md §1.2): the auth API
 * (`/api/v1/auth`) and the dev/staging quick login. Sessions, tokens, cookies, `authenticate` and `authService`
 * stay in the kernel (§8 decision 2). The composition root imports this module only from here.
 */
export { authRouter, type AuthApiDeps } from "./api/auth";
export { devQuickLoginRouter, type DevQuickLoginDeps } from "./api/devQuickLogin";
export { stagingCaller, type QuickLoginStaging } from "./services/devQuickLoginService";
export { activeSuperAdminIds, userRole } from "./services/staffLookup";
export { usersAdminRouter, type UsersAdminDeps } from "./api/usersAdmin";
export { getUserDetail, identityUserDirectory, searchUsers, setUserStatus, UserAdminError, USERS_PAGE_SIZE, type UserDetail, type UserRow } from "./services/userAdminService";
