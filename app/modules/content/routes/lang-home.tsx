import { data, redirect } from "react-router";
import { langParamsSchema } from "~/kernel/shared";
import { entryCountry, ENTRY_REDIRECT_HEADERS } from "~/kernel/index.server";
import type { Route } from "./+types/lang-home";

/** `/ar`, `/en` → that language's map of the visitor's country (SPEC §2.1 "Default country"): a temporary redirect. */
export async function loader({ params, request, context }: Route.LoaderArgs) {
  const parsed = langParamsSchema.safeParse(params);
  if (!parsed.success) throw data(null, { status: 404 });
  return redirect(`/${parsed.data.lang}/${await entryCountry(request, context)}/map`, { status: 302, headers: ENTRY_REDIRECT_HEADERS });
}
