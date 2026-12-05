import { redirect } from "react-router";
import { DEFAULT_COUNTRY } from "~/kernel/shared";
import { DEFAULT_LOCALE } from "~/kernel/shared";

export function loader() {
  return redirect(`/${DEFAULT_LOCALE}/${DEFAULT_COUNTRY}/map`);
}
