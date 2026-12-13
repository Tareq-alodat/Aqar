/** The users screen's server side (SPEC §9, milestone 7g): the same services as `/api/v1/backoffice/users`. */
export { getUserDetail, searchUsers, setUserStatus, UserAdminError, USERS_PAGE_SIZE, type UserDetail, type UserRow } from "../../../server/modules/identity";
