import type { Knex } from "knex";
import { whereAreaInScope, type Actor } from "../../../kernel";

type Db = Knex | Knex.Transaction;

export interface OfficeCompany {
  id: number;
  nameAr: string;
  nameEn: string | null;
  officeAdminAreaId: number;
}

/**
 * Registered offices (companies with an office area, SPEC §3) the actor may see: the super_admin all, a supervisor
 * those in their scope. A partner office of the reference deals may link to one (SPEC §28.9). `ids` narrows to those.
 */
export async function officeCompaniesInScope(db: Db, actor: Actor, ids?: number[]): Promise<OfficeCompany[]> {
  const q = db("organizations as c").whereNotNull("c.office_admin_area_id").select("c.id", "c.name_ar", "c.name_en", "c.office_admin_area_id").orderBy([{ column: "c.name_ar" }, { column: "c.id" }]).limit(1000);
  if (ids) q.whereIn("c.id", ids);
  const rows = (await whereAreaInScope(q, actor, "c.office_admin_area_id")) as Array<{ id: number; name_ar: string; name_en: string | null; office_admin_area_id: number }>;
  return rows.map((r) => ({ id: r.id, nameAr: r.name_ar, nameEn: r.name_en, officeAdminAreaId: r.office_admin_area_id }));
}
