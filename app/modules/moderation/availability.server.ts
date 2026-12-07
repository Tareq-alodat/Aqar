import { data, type AppLoadContext } from "react-router";
import type { LeaveResult } from "~/modules/moderation/components/availability";
import { auditContext, BACKOFFICE_HEADERS } from "~/kernel/index.server";
import { idParamSchema, issueCodes, leaveSchema } from "~/modules/moderation/schemas/backoffice";
import type { Actor } from "../../../server/kernel";
import { AvailabilityError, cancelLeave, recordLeave } from "../../../server/modules/moderation/services/availabilityService";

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
