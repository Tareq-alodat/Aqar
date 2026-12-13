import { z } from "zod";
import { ADDRESS_VISIBILITIES, reasonSchema, TENURE_KINDS } from "../../../kernel/shared";

/**
 * The address-field settings form (SPEC §2.3, milestone 7g): one row per catalog field, sent as `f.<key>.<prop>`
 * fields, plus the reason. Rules (locked levels, forced visibilities, no widening over typed values) are the service's.
 */
const row = z.object({
  active: z.boolean(),
  position: z.coerce.number({ error: "invalid_input" }).int().min(0).max(99),
  isRequired: z.boolean(),
  visibility: z.enum(ADDRESS_VISIBILITIES, { error: "invalid_input" }),
  mapMinZoom: z.preprocess((v) => (v === "" || v === undefined ? null : v), z.coerce.number({ error: "invalid_input" }).int().min(0).max(22).nullable()),
});

export function parseAddressSettingsForm(form: FormData, keys: string[]) {
  const rows = keys.map((key) =>
    row.safeParse({
      active: form.get(`f.${key}.active`) === "on",
      position: form.get(`f.${key}.position`) ?? "0",
      isRequired: form.get(`f.${key}.isRequired`) === "on",
      visibility: form.get(`f.${key}.visibility`) ?? "admin_only",
      mapMinZoom: form.get(`f.${key}.mapMinZoom`) ?? "",
    }),
  );
  const reason = reasonSchema.safeParse(form.get("reason") ?? "");
  if (!reason.success) return { ok: false as const, field: "reason" as const };
  if (rows.some((r) => !r.success)) return { ok: false as const, field: "fields" as const };
  return { ok: true as const, reason: reason.data, rows: rows.map((r, i) => ({ key: keys[i]!, ...r.data! })) };
}

export const tenureOptionsFormSchema = z.object({ options: z.array(z.enum(TENURE_KINDS, { error: "invalid_input" })).max(TENURE_KINDS.length), reason: reasonSchema });
