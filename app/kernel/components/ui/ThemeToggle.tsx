import { Moon, Sun } from "lucide-react";
import { useFetcher } from "react-router";
import { HEADER_ICON_CONTROL } from "~/kernel/components/layout/headerStyles";
import { MenuButton, MenuItem } from "./Menu";
import { useT } from "~/kernel/i18n/useT";
import { useRootData } from "../../rootData";
import { DEFAULT_THEME, themeSchema } from "~/kernel/shared/schemas/theme";

/** The theme switch: an icon button on the header bar (`bar`), or a row of the phone menu with its label (`menu`). */
export function ThemeToggle({ variant = "bar" }: { variant?: "bar" | "menu" }) {
  const t = useT();
  const fetcher = useFetcher();
  const data = useRootData();
  const pending = themeSchema.safeParse(fetcher.formData?.get("theme"));
  const current = pending.success ? pending.data : (data?.theme ?? DEFAULT_THEME);
  const next = current === "dark" ? "light" : "dark";
  const label = t(next === "light" ? "header.switchToLight" : "header.switchToDark");

  const Icon = current === "dark" ? Sun : Moon;

  if (variant === "menu") {
    return (
      <MenuItem>
        <fetcher.Form method="post" action="/theme">
          <input type="hidden" name="theme" value={next} />
          <MenuButton bare type="submit" icon={Icon}>
            {label}
          </MenuButton>
        </fetcher.Form>
      </MenuItem>
    );
  }

  return (
    <fetcher.Form method="post" action="/theme">
      <input type="hidden" name="theme" value={next} />
      <button
        type="submit"
        aria-label={label}
        title={label}
        className={HEADER_ICON_CONTROL}
      >
        <Icon aria-hidden="true" className="size-5" strokeWidth={1.75} />
      </button>
    </fetcher.Form>
  );
}
