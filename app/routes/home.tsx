import { redirect } from "react-router";
import { DEFAULT_COUNTRY } from "~/kernel/shared/countries";
import { DEFAULT_LOCALE } from "~/kernel/shared/locales";

export function loader() {
  return redirect(`/${DEFAULT_LOCALE}/${DEFAULT_COUNTRY}/map`);
}
