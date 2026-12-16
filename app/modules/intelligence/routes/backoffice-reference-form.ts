import { data } from "react-router";
import { getT } from "~/kernel";
import { langParamsSchema } from "~/kernel/shared";
import { auditContext, BACKOFFICE_HEADERS, requireStaff } from "~/kernel/index.server";
import { formDownloadQuerySchema } from "~/modules/intelligence/shared";
import { referenceDealsEnabled, referenceFormDownload } from "~/modules/intelligence/index.server";
import type { Route } from "./+types/backoffice-reference-form";

/**
 * The printable Word form (SPEC §28.9): a download for supervisors and the super_admin. Each download takes the next
 * printed form number (audited). The office, when given, must be in the actor's scope. Never cached.
 */
export async function loader({ params, request, context }: Route.LoaderArgs) {
  if (!langParamsSchema.safeParse(params).success || !referenceDealsEnabled({ user: context.session?.user })) throw data(null, { status: 404, headers: BACKOFFICE_HEADERS });
  const staff = await requireStaff(context, request);
  const q = formDownloadQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!q.success) throw data(null, { status: 400, headers: BACKOFFICE_HEADERS });
  const { db, phoneSecrets } = context.services.backoffice;
  let result;
  try {
    result = await referenceFormDownload(db, { id: staff.id, role: staff.role }, q.data, getT(q.data.lang), phoneSecrets, auditContext(context));
  } catch (error) {
    if ((error as { code?: string }).code === "not_found") throw data(null, { status: 404, headers: BACKOFFICE_HEADERS });
    throw error;
  }
  return new Response(new Uint8Array(result.data), {
    headers: {
      ...BACKOFFICE_HEADERS,
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": `attachment; filename="${result.formNumber}-${q.data.lang}.docx"`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
