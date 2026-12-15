import type { ReactNode } from "react";
import { selectClasses } from "~/kernel";
import type { Locale } from "~/kernel/shared";

/** Shared bits of the reference-deal pages (SPEC §28.9): the area picker and the API call. */

export interface AreaOptionLite {
  id: number;
  parentId: number | null;
  level: string;
  nameAr: string;
  nameEn: string;
}

/** Areas grouped under their governorate (the governorate itself first), by name in the page's language. */
export function groupAreas(options: AreaOptionLite[], locale: Locale): Array<{ id: number; label: string; areas: Array<{ id: number; label: string }> }> {
  const byId = new Map(options.map((o) => [o.id, o]));
  const name = (o: AreaOptionLite) => (locale === "ar" ? o.nameAr : o.nameEn || o.nameAr);
  const top = (o: AreaOptionLite) => {
    let cur = o;
    while (cur.parentId !== null && byId.has(cur.parentId)) cur = byId.get(cur.parentId)!;
    return cur;
  };
  const groups = new Map<number, { id: number; label: string; areas: Array<{ id: number; label: string }> }>();
  for (const o of options) if (o.parentId === null) groups.set(o.id, { id: o.id, label: name(o), areas: [{ id: o.id, label: name(o) }] });
  for (const o of options) {
    if (o.parentId === null) continue;
    const parent = byId.get(o.parentId);
    const label = parent && parent.parentId !== null ? `${name(o)} – ${name(parent)}` : name(o);
    groups.get(top(o).id)?.areas.push({ id: o.id, label });
  }
  const collator = new Intl.Collator(locale);
  const out = [...groups.values()].sort((a, b) => collator.compare(a.label, b.label));
  for (const g of out) {
    const [first, ...rest] = g.areas;
    g.areas = [first!, ...rest.sort((a, b) => collator.compare(a.label, b.label))];
  }
  return out;
}

export function AreaSelect({
  id,
  name,
  value,
  onChange,
  groups,
  placeholder,
  invalid,
  required,
}: {
  id?: string;
  name: string;
  value: string;
  onChange: (v: string) => void;
  groups: ReturnType<typeof groupAreas>;
  placeholder: string;
  invalid?: boolean;
  required?: boolean;
}) {
  return (
    <select id={id} name={name} value={value} required={required} aria-invalid={invalid || undefined} onChange={(e) => onChange(e.target.value)} className={selectClasses("w-full")}>
      <option value="">{placeholder}</option>
      {groups.map((g) => (
        <optgroup key={g.id} label={g.label}>
          {g.areas.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

/** A labelled control (label above, optional error below). */
export function Field({ label, htmlFor, error, children }: { label: string; htmlFor: string; error?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {error && <p className="text-sm text-error-text">{error}</p>}
    </div>
  );
}

export interface ApiResult<T> {
  ok: boolean;
  status: number;
  body: T & { error?: string; fields?: Record<string, string> };
}

/** A JSON (or multipart) call to /api/v1/backoffice/reference-deals. */
export async function referenceApi<T = Record<string, unknown>>(path: string, init: { method?: string; json?: unknown; form?: FormData } = {}): Promise<ApiResult<T>> {
  const res = await fetch(`/api/v1/backoffice/reference-deals${path}`, {
    method: init.method ?? (init.json !== undefined || init.form ? "POST" : "GET"),
    credentials: "same-origin",
    headers: init.json !== undefined ? { "content-type": "application/json" } : undefined,
    body: init.form ?? (init.json !== undefined ? JSON.stringify(init.json) : undefined),
  });
  let body: ApiResult<T>["body"];
  try {
    body = (await res.json()) as ApiResult<T>["body"];
  } catch {
    body = { error: "failed" } as ApiResult<T>["body"];
  }
  return { ok: res.ok, status: res.status, body };
}
