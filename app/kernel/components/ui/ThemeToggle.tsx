import { Moon, Sun } from "lucide-react";
import { useFetcher } from "react-router";
import { HEADER_ICON_CONTROL, HEADER_MENU_ACTION } from "~/kernel/components/layout/headerStyles";
import { useT } from "~/kernel/i18n/useT";
import { useRootData } from "../../rootData";
import { DEFAULT_THEME, themeSchema } from "~/kernel/shared/schemas/theme";

/**
 * Light / dark switch (cookie `theme`, POST `/theme`). In the header it is an icon button; `labelled` (the mobile menu)
 * shows the theme's name beside the icon in a full-width row.
 */
export function ThemeToggle({ labelled = false }: { labelled?: boolean }) {
  const t = useT();
  const fetcher = useFetcher();
  const data = useRootData();
  const pending = themeSchema.safeParse(fetcher.formData?.get("theme"));
  const current = pending.success ? pending.data : (data?.theme ?? DEFAULT_THEME);
  const next = current === "dark" ? "light" : "dark";
  const label = t(next === "light" ? "header.switchToLight" : "header.switchToDark");
  const icon = current === "dark" ? <Sun aria-hidden="true" className="size-5" strokeWidth={1.75} /> : <Moon aria-hidden="true" className="size-5" strokeWidth={1.75} />;

  return (
    <fetcher.Form method="post" action="/theme" className={labelled ? "w-full" : undefined}>
      <input type="hidden" name="theme" value={next} />
      {labelled ? (
        <button type="submit" aria-label={label} className={`${HEADER_MENU_ACTION} justify-between`}>
          <span>{t(next === "light" ? "header.lightMode" : "header.darkMode")}</span>
          {icon}
        </button>
      ) : (
        <button type="submit" aria-label={label} title={label} className={HEADER_ICON_CONTROL}>
          {icon}
        </button>
      )}
    </fetcher.Form>
  );
}
