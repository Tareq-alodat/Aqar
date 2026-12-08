import { Moon, Sun } from "lucide-react";
import { useFetcher } from "react-router";
import { HEADER_ICON_CONTROL } from "~/kernel/components/layout/headerStyles";
import { useT } from "~/kernel/i18n/useT";
import { useRootData } from "../../rootData";
import { DEFAULT_THEME, themeSchema } from "~/kernel/shared/schemas/theme";

export function ThemeToggle() {
  const t = useT();
  const fetcher = useFetcher();
  const data = useRootData();
  const pending = themeSchema.safeParse(fetcher.formData?.get("theme"));
  const current = pending.success ? pending.data : (data?.theme ?? DEFAULT_THEME);
  const next = current === "dark" ? "light" : "dark";
  const label = t(next === "light" ? "header.switchToLight" : "header.switchToDark");

  return (
    <fetcher.Form method="post" action="/theme">
      <input type="hidden" name="theme" value={next} />
      <button
        type="submit"
        aria-label={label}
        title={label}
        className={HEADER_ICON_CONTROL}
      >
        {current === "dark" ? <Sun aria-hidden="true" className="size-5" strokeWidth={1.75} /> : <Moon aria-hidden="true" className="size-5" strokeWidth={1.75} />}
      </button>
    </fetcher.Form>
  );
}
