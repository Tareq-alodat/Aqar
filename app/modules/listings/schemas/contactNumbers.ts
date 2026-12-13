import { z } from "zod";
import { emptyToNull, idParamSchema, reasonSchema } from "../../../kernel/shared";

/** The contact-numbers screen (SPEC §8, §9; milestone 7g): add or edit one fallback number, reason required. */
export const contactNumberFormSchema = z.object({
  id: z.preprocess(emptyToNull, idParamSchema.nullable()),
  phone: z.string({ error: "phone_invalid" }).trim().min(4, { error: "phone_invalid" }).max(30, { error: "phone_invalid" }),
  whatsapp: z.preprocess((v) => v === "on" || v === "true", z.boolean()),
  label: z.preprocess(emptyToNull, z.string().trim().max(80, { error: "invalid_input" }).nullable()),
  scope: z.enum(["global", "country", "admin_area", "property"], { error: "invalid_input" }),
  adminAreaId: z.preprocess(emptyToNull, idParamSchema.nullable()),
  propertyId: z.preprocess(emptyToNull, idParamSchema.nullable()),
  isActive: z.preprocess((v) => v === undefined || v === "on" || v === "true", z.boolean()),
  reason: reasonSchema,
});
export type ContactNumberForm = z.infer<typeof contactNumberFormSchema>;
