import type { LucideIcon } from "lucide-react";
import { createContext, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type FocusEvent, type ReactNode } from "react";
import { Link, useLocation, type LinkProps } from "react-router";
import { IconButton } from "./Button";
import { cx, FOCUS_RING, type IconButtonTone } from "./classes";

/**
 * The menu (SPEC §14.3): one icon button that opens a panel of links and actions, for the phone header (language,
 * theme, back office, account, log in / out). A disclosure, not an ARIA `menu`: the button has `aria-expanded` and
 * `aria-controls`, the panel is plain content and Tab moves through it. Escape closes it and returns focus to the
 * button; so do a click outside, focus leaving the panel and any navigation (the panel is open for the location it
 * was opened on). Items are 44 px tall.
 */
const MenuContext = createContext<{ close: () => void }>({ close: () => undefined });

interface MenuProps {
  /** The trigger's accessible name and tooltip ("Menu"). */
  label: string;
  /** The trigger's icon (16–24 px lucide). */
  icon: LucideIcon;
  tone?: IconButtonTone;
  /** The panel's items: `MenuLink`, `MenuButton`, `MenuLabel`, `MenuSeparator`, or a form around a `MenuButton`. */
  children: ReactNode;
  className?: string;
}

export function Menu({ label, icon: Icon, tone = "default", children, className }: MenuProps) {
  const id = useId();
  const location = useLocation();
  // Open for one location: navigating (a link, a language switch) closes it without an effect.
  const [openAt, setOpenAt] = useState<string | null>(null);
  const open = openAt === location.key;
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => setOpenAt(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpenAt(null);
      trigger.current?.focus();
    };
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpenAt(null);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  // Focus moved to something outside the menu (Tab past the last item): close. A null target (a click on plain
  // panel text) is not leaving, and a browser that does not focus buttons on click must not close the panel early.
  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    const next = e.relatedTarget as Node | null;
    if (next && !root.current?.contains(next)) setOpenAt(null);
  };

  return (
    <div ref={root} onBlur={onBlur} className={cx("relative", className)}>
      <IconButton ref={trigger} label={label} tone={tone} aria-expanded={open} aria-controls={id} onClick={() => setOpenAt(open ? null : location.key)}>
        <Icon aria-hidden="true" className="size-6" strokeWidth={1.75} />
      </IconButton>
      {open && (
        <MenuContext.Provider value={{ close }}>
          <div id={id} className="absolute end-0 top-full z-50 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-aq-lg border border-border bg-card p-2 text-foreground shadow-lg">
            <ul className="flex flex-col gap-0.5">{children}</ul>
          </div>
        </MenuContext.Provider>
      )}
    </div>
  );
}

const ITEM = cx("flex min-h-11 w-full items-center gap-3 rounded-aq-sm px-3 py-2 text-start text-sm font-medium text-foreground hover:bg-surface", FOCUS_RING);

function ItemContent({ icon: Icon, children }: { icon?: LucideIcon | undefined; children: ReactNode }) {
  return (
    <>
      {Icon && <Icon aria-hidden="true" className="size-5 shrink-0 text-muted" strokeWidth={1.75} />}
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </>
  );
}

/** A link in the panel; following it closes the panel. */
export function MenuLink({ icon, children, className, onClick, ...rest }: LinkProps & { icon?: LucideIcon }) {
  const { close } = useContext(MenuContext);
  return (
    <li>
      <Link
        className={cx(ITEM, className)}
        onClick={(e) => {
          onClick?.(e);
          close();
        }}
        {...rest}
      >
        <ItemContent icon={icon}>{children}</ItemContent>
      </Link>
    </li>
  );
}

/**
 * An action in the panel (switch the theme, log out: usually the submit button of a form). It does not close the
 * panel itself: closing on click would remove a form's button before the browser submits it. Inside a form, put the
 * form in a `MenuItem` and give the button `bare` (the item is the form's, not the button's).
 */
export function MenuButton({ icon, children, className, type = "button", bare = false, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon?: LucideIcon; bare?: boolean }) {
  const button = (
    <button type={type} className={cx(ITEM, className)} {...rest}>
      <ItemContent icon={icon}>{children}</ItemContent>
    </button>
  );
  return bare ? button : <li>{button}</li>;
}

/** A list item holding something of its own (a form around a `MenuButton bare`). */
export function MenuItem({ children }: { children: ReactNode }) {
  return <li>{children}</li>;
}

/** A non-interactive row (who is signed in). */
export function MenuLabel({ children }: { children: ReactNode }) {
  return <li className="truncate px-3 py-2 text-xs font-medium text-muted">{children}</li>;
}

export function MenuSeparator() {
  return <li role="separator" className="my-1 border-t border-border" />;
}
