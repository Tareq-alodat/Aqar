import { Home, KeyRound, Search } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Chip, Segmented, Skeleton, StatusDot, TextField } from "~/kernel";

/**
 * `/:lang/dev/ui` — the UI kit (SPEC §14.10, UI-1a): every primitive and state in both themes and both
 * directions on one page. Development only: the route is registered by `app/routes.ts` outside production builds,
 * and `npm run check:client` fails if it is in the production build. Not user-facing, so its sample texts are not
 * in the locale files.
 */
export function meta() {
  return [{ title: "UI kit | Aqarest" }, { name: "robots", content: "noindex" }];
}

const RULES = [
  "Every gap comes from the scale 2, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64 (Tailwind 0.5 … 16): no arbitrary pixel values in spacing classes.",
  "Cards and rows breathe: card gap 10–12, component padding 12–16, section gap 20–24, gutters 24 (16 on mobile). Never tightened to fit more.",
  "One primary thing per view: one primary button, one selected state, one emphasised figure per card (the price, in ink).",
  "Dense screens are the exception, by role: the back office is compact on purpose; the public screens are comfortable.",
  "Logical properties only, so /ar and /en have the same rhythm.",
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-sm font-semibold text-muted">{title}</h3>
      {children}
    </section>
  );
}

function Kit({ rtl }: { rtl: boolean }) {
  const [seg, setSeg] = useState("sale");
  const [on, setOn] = useState(true);
  const [loading, setLoading] = useState(false);
  const word = (ar: string, en: string) => (rtl ? ar : en);
  return (
    <div className="flex flex-col gap-6">
      <Section title="Buttons: 36 / 44 / 52, variants, loading (one primary per view; amber only for Add listing)">
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm">{word("صغير 36", "Small 36")}</Button>
          <Button size="md">{word("متوسط 44", "Medium 44")}</Button>
          <Button size="lg">{word("كبير 52", "Large 52")}</Button>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="secondary">{word("ثانوي", "Secondary")}</Button>
          <Button variant="ghost">{word("نصي", "Ghost")}</Button>
          <Button variant="danger">{word("حذف", "Delete")}</Button>
          <Button variant="accent">{word("أضف إعلانك", "Add listing")}</Button>
          <Button disabled>{word("معطّل", "Disabled")}</Button>
          <Button loading={loading} onClick={() => setLoading((v) => !v)}>
            {word("تحميل", "Loading")}
          </Button>
        </div>
      </Section>
      <Section title="Chips and the segmented control: selected = check + tint">
        <div className="flex flex-wrap items-center gap-2">
          <Chip selected={on} onClick={() => setOn((v) => !v)}>
            {word("للبيع", "For sale")}
          </Chip>
          <Chip>{word("للإيجار", "For rent")}</Chip>
          <Chip selected value="3+">
            {word("غرف", "Beds")}
          </Chip>
        </div>
        <Segmented
          label="Listing type"
          value={seg}
          onChange={setSeg}
          options={[
            { value: "sale", label: word("بيع", "Sale") },
            { value: "rent", label: word("إيجار", "Rent") },
            { value: "exchange", label: word("بدل", "Exchange") },
          ]}
        />
      </Section>
      <Section title="Inputs: 46 px, radius 12, 1.5 px input-border; focus ring + halo; error with icon and text">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label={word("الاسم", "Name")} name="kit-a" hint={word("كما في الهوية", "As on your ID")} />
          <TextField label={word("البريد الإلكتروني", "Email")} name="kit-b" dir="ltr" defaultValue="name@example.com" error={word("بريد غير صالح", "Enter a valid email")} />
          <TextField label={word("معطّل", "Disabled")} name="kit-c" disabled />
        </div>
      </Section>
      <Section title="Badges and status: icon + label, dot + text">
        <div className="flex flex-wrap items-center gap-2">
          <Badge icon={Home} tone="primary">
            {word("للبيع", "For sale")}
          </Badge>
          <Badge icon={KeyRound} tone="rent">
            {word("للإيجار", "For rent")}
          </Badge>
          <Badge icon={Search} tone="neutral">
            {word("3 شقق", "3 apartments")}
          </Badge>
          <Badge tone="success">{word("موثّق", "Verified")}</Badge>
          <Badge tone="warning">{word("قيد المراجعة", "In review")}</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <StatusDot tone="success">{word("منشور", "Published")}</StatusDot>
          <StatusDot tone="warning">{word("قيد المراجعة", "Pending")}</StatusDot>
          <StatusDot tone="error">{word("مرفوض", "Rejected")}</StatusDot>
          <StatusDot tone="neutral">{word("مسودة", "Draft")}</StatusDot>
        </div>
      </Section>
      <Section title="Skeleton: 1.4 s shimmer, off under reduced motion">
        <div aria-busy="true" className="flex flex-col gap-2">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-4 w-1/3" />
        </div>
      </Section>
      <Section title="Radii (xs 6, sm 10, md 12, lg 16, xl 22) and shadows (sm, md, lg)">
        <div className="flex flex-wrap gap-3">
          {(["rounded-aq-xs", "rounded-aq-sm", "rounded-aq-md", "rounded-aq-lg", "rounded-aq-xl"] as const).map((r) => (
            <div key={r} className={`size-14 border border-border bg-card ${r}`} />
          ))}
          {(["shadow-sm", "shadow-md", "shadow-lg"] as const).map((s) => (
            <div key={s} className={`size-14 rounded-aq-md bg-card ${s}`} />
          ))}
        </div>
      </Section>
    </div>
  );
}

export default function DevUiKit() {
  return (
    <div data-dev-ui-kit className="mx-auto flex w-full max-w-7xl flex-col gap-8 px-4 py-8 md:px-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold">UI kit (development only)</h1>
        <p className="text-sm text-muted">Primitives of SPEC §14.10 in light and dark, RTL and LTR. Not in the production build.</p>
      </header>
      <section className="flex flex-col gap-2 rounded-aq-lg border border-border bg-card p-4">
        <h2 className="text-lg font-semibold">The white-space rule (§14.11)</h2>
        <ul className="flex list-disc flex-col gap-1 ps-5 text-sm">
          {RULES.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      </section>
      <div className="grid gap-6 lg:grid-cols-2">
        {([["ar", "rtl", "light"], ["ar", "rtl", "dark"], ["en", "ltr", "light"], ["en", "ltr", "dark"]] as const).map(([lang, dir, theme]) => (
          <div key={`${lang}-${theme}`} data-kit-panel={`${lang}-${theme}`} dir={dir} lang={lang} className={`${theme} flex flex-col gap-4 rounded-aq-lg border border-border bg-background p-6 text-foreground`}>
            <h2 className="text-lg font-semibold">{`${lang.toUpperCase()} · ${theme}`}</h2>
            <Kit rtl={dir === "rtl"} />
          </div>
        ))}
      </div>
    </div>
  );
}
