import { z } from "zod";

/**
 * Back-office schema pieces shared by every module's staff screens (SPEC §9): ids, the required reason, the
 * reassignment input and the field → error-code map. Module-specific schemas stay in their modules.
 */

/** An empty form field → null. */
export const emptyToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

/** A required reason for a staff action (audited). */
export const reasonSchema = z.string({ error: "reason_required" }).trim().min(1, { error: "reason_required" }).max(500, { error: "reason_required" });

/** A positive database id (route param or form field). */
export const idParamSchema = z.coerce.number({ error: "invalid_input" }).int({ error: "invalid_input" }).positive({ error: "invalid_input" }).max(2_147_483_647, { error: "invalid_input" });

/** Reassign a listing or an application (super_admin): a supervisor id, or null for the super_admin's queue. */
export const reassignSchema = z.object({
  supervisorId: z.preprocess(emptyToNull, idParamSchema.nullable()),
  reason: reasonSchema,
});
export type ReassignInput = z.infer<typeof reassignSchema>;

/** First error code per field from a failed parse (unknown messages → `invalid_input`). */
export function issueCodes(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = String(issue.path[0] ?? "form");
    if (!out[field]) out[field] = /^[a-z_]+$/.test(issue.message) ? issue.message : "invalid_input";
  }
  return out;
}
