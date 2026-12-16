import { redirect } from "react-router";
import { DEFAULT_LOCALE } from "~/kernel/shared";
import { entryCountry, ENTRY_REDIRECT_HEADERS } from "~/kernel/index.server";
import type { Route } from "./+types/home";

/** `/` → the map of the visitor's country (SPEC §2.1 "Default country"): a temporary redirect, Arabic first. */
export async function loader({ request, context }: Route.LoaderArgs) {
  return redirect(`/${DEFAULT_LOCALE}/${await entryCountry(request, context)}/map`, { status: 302, headers: ENTRY_REDIRECT_HEADERS });
}
