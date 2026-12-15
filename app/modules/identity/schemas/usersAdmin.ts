import { z } from "zod";
import { emptyToNull, reasonSchema, ROLES, USER_STATUSES } from "../../../kernel/shared";

/** The users screen (SPEC §9, milestone 7g): search filters and the suspend / reactivate form (reason required). */
export const userSearchSchema = z.object({
  q: z.preprocess(emptyToNull, z.string().trim().max(120, { error: "invalid_input" }).nullable()).default(null),
  role: z.preprocess(emptyToNull, z.enum(ROLES, { error: "invalid_input" }).nullable()).default(null),
  status: z.preprocess(emptyToNull, z.enum(USER_STATUSES, { error: "invalid_input" }).nullable()).default(null),
  page: z.preprocess(emptyToNull, z.coerce.number().int().min(1).max(10_000).nullable()).default(null),
});
export type UserSearchInput = z.infer<typeof userSearchSchema>;

export const userStatusSchema = z.object({
  status: z.enum(USER_STATUSES, { error: "invalid_input" }),
  reason: reasonSchema,
});

/** HTTP status per users-screen error code. */
export const USER_ADMIN_ERROR_STATUS: Record<string, number> = {
  forbidden: 403,
  not_found: 404,
  reason_required: 400,
  no_change: 409,
  cannot_suspend_self: 409,
  cannot_suspend_super_admin: 409,
  supervisor_active: 409,
};
