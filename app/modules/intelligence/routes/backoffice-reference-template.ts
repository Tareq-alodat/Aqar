import { data } from "react-router";
import { getT } from "~/kernel";
import { langParamsSchema } from "~/kernel/shared";
import { BACKOFFICE_HEADERS, requireStaff } from "~/kernel/index.server";
import { referenceDealsEnabled, referenceTemplateDownload } from "~/modules/intelligence/index.server";
import type { Route } from "./+types/backoffice-reference-template";

/** The Excel template with the form's columns and drop-down lists (SPEC §28.9), in the page's language. Staff only. */
export async function loader({ params, request, context }: Route.LoaderArgs) {
  const lang = langParamsSchema.safeParse(params);
  if (!lang.success || !referenceDealsEnabled({ user: context.session?.user })) throw data(null, { status: 404, headers: BACKOFFICE_HEADERS });
  await requireStaff(context, request);
  const bytes = await referenceTemplateDownload(context.services.backoffice.db, lang.data.lang, getT(lang.data.lang));
  return new Response(new Uint8Array(bytes), {
    headers: {
      ...BACKOFFICE_HEADERS,
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="reference-deals-${lang.data.lang}.xlsx"`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
