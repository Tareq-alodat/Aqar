import { data, redirect } from "react-router";
import { themeFormSchema } from "~/kernel/shared/schemas/theme";
import { themeCookie } from "~/kernel/utils/theme.server";
import { isDocumentSubmission, sameOriginReturnPath } from "~/kernel/utils/documentSubmission.server";
import type { Route } from "./+types/theme";

/**
 * POST /theme: stores the theme cookie. The header's fetcher gets `{ ok: true }`; a plain form submission (JavaScript
 * off, or a click before hydration) is sent back (303) to the page it came from, so it never ends on the JSON.
 */
export async function action({ request, context }: Route.ActionArgs) {
  const form = await request.formData();
  const parsed = themeFormSchema.safeParse({ theme: form.get("theme") });
  if (!parsed.success) return data({ ok: false }, { status: 400 });
  const headers = { "Set-Cookie": await themeCookie.serialize(parsed.data.theme) };
  if (isDocumentSubmission(request)) {
    return redirect(sameOriginReturnPath(request, context.services?.publicOrigin), { status: 303, headers });
  }
  return data({ ok: true }, { headers });
}
