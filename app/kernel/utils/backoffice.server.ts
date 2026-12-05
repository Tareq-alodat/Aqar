import { data, redirect, type AppLoadContext } from "react-router";
import type { StaffRole } from "~/kernel/shared/constants";
import { localeFromPathname } from "~/kernel/shared/locales";
import type { LeaveResult } from "~/components/backoffice/availability";
import { idParamSchema, issueCodes, leaveSchema } from "~/shared/schemas/backoffice";
import { AvailabilityError, cancelLeave, recordLeave } from "../../../server/services/availabilityService";
import { getStaffAccess, type Actor } from "../../../server/kernel/services/scopeService";
import { hashIp } from "../../../server/kernel/services/tokenService";
import { changePasswordPath, requireUser } from "./auth.server";

/**
 * Back-office pages (SPEC §9). Loaders and actions stay thin over the same
 * services as `/api/v1/backoffice`. Everything here is private: never cached,
 * never indexed.
 */

export const BACKOFFICE_HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };

/**
 * The signed-in staff member (super_admin, or a supervisor with an active
 * profile), optionally limited to `roles`; 403 otherwise. Users who must
 * change a one-time password are redirected to do that first.
 */
export async function requireStaff(context: AppLoadContext, request: Request, ...roles: StaffRole[]): Promise<Actor & { name: string }> {
  const user = requireUser(context, request);
  const access = await getStaffAccess(context.services.backoffice.db, user);
  if (access === "password") throw redirect(changePasswordPath(localeFromPathname(new URL(request.url).pathname)));
  if (access !== "ok") throw data(null, { status: 403, headers: BACKOFFICE_HEADERS });
  if (roles.length && !(roles as string[]).includes(user.role)) throw data(null, { status: 403, headers: BACKOFFICE_HEADERS });
  return { id: user.id, role: user.role, name: user.name };
}

/** Audit context for a page action: the hashed client IP. */
export function auditContext(context: AppLoadContext) {
  return { ipHash: hashIp(context.meta.ip, context.services.backoffice.ipHashSecret) };
}

/**
 * Page actions for leave (SPEC §4.2 B1), shared by the supervisor page (super_admin) and
 * "My availability" (the supervisor): `leave` records it, `cancelLeave` cancels one.
 */
export async function leaveAction(
  context: AppLoadContext,
  staff: Actor,
  supervisorId: number,
  intent: "leave" | "cancelLeave",
  form: FormData,
): Promise<{ status: number; body: LeaveResult }> {
  const { db } = context.services.backoffice;
  const ctx = auditContext(context);
  try {
    if (intent === "leave") {
      const input = leaveSchema.safeParse({ startsOn: form.get("startsOn"), endsOn: form.get("endsOn"), backupId: form.get("backupId") });
      if (!input.success) return { status: 400, body: { intent, ok: false, fields: issueCodes(input.error) } };
      const r = await recordLeave(db, staff, supervisorId, input.data, ctx);
      return { status: 200, body: { intent, ok: true, moved: r.moved } };
    }
    const leaveId = idParamSchema.safeParse(form.get("leaveId"));
    if (!leaveId.success) return { status: 400, body: { intent, ok: false, error: "invalid_input" } };
    await cancelLeave(db, staff, leaveId.data, ctx);
    return { status: 200, body: { intent, ok: true } };
  } catch (error) {
    if (error instanceof AvailabilityError) {
      if (error.code === "not_found") throw data(null, { status: 404, headers: BACKOFFICE_HEADERS });
      return { status: error.code === "forbidden" ? 403 : error.code === "leave_overlap" || error.code === "already_in_state" ? 409 : 400, body: { intent, ok: false, error: error.code } };
    }
    throw error;
  }
}

/** A positive integer route param, or 404. */
export function idParam(value: string | undefined): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0 || id > 2_147_483_647) throw data(null, { status: 404, headers: BACKOFFICE_HEADERS });
  return id;
}
