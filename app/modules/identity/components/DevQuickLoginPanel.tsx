import { useState } from "react";
import type { TFunction } from "~/kernel";
import { Button, useLocale, useT } from "~/kernel";
import { DEV_QUICK_LOGIN_PATH, type QuickLoginFact, type QuickLoginUser } from "~/modules/identity/devQuickLogin";
import type { Locale } from "~/kernel/shared";

/**
 * "Dev quick login" panel on /:lang/login — DEVELOPMENT ONLY (SPEC §20). Rendered only under
 * `import.meta.env.DEV` (so production builds drop this module) and only when the server
 * enabled it (DEV_QUICK_LOGIN=true): the loader then sends the seeded accounts.
 * `npm run check:client` fails if the production client build contains `data-dev-quick-login`
 * or the endpoint path.
 */

function factText(t: TFunction, locale: Locale, fact: QuickLoginFact): string {
  const pick = (ar: string | null, en: string | null) => (locale === "ar" ? ar ?? en : en ?? ar) ?? "";
  switch (fact.kind) {
    case "all_areas":
      return t("dev.quickLogin.facts.allAreas");
    case "title":
      return pick(fact.ar, fact.en);
    case "scope":
      return t("dev.quickLogin.facts.scope", { areas: (locale === "ar" ? fact.ar : fact.en).join(locale === "ar" ? "، " : ", ") });
    case "on_leave":
      return t("dev.quickLogin.facts.onLeave", { until: fact.until, backup: fact.backup ?? "—" });
    case "company":
      return pick(fact.ar, fact.en);
    case "licence":
      return t(`agents.license.dates.${fact.status.state}`, { expiresOn: fact.status.expiresOn ?? "", graceUntil: fact.status.graceUntil ?? "" });
    case "listings":
      return t("dev.quickLogin.facts.listings", fact);
    case "agent_application":
      return t("dev.quickLogin.facts.agentApplication", { status: t(`agents.statuses.${fact.status}`) });
    case "registered_as_agent":
      return t("dev.quickLogin.facts.registeredAsAgent");
    case "must_change_password":
      return t("dev.quickLogin.facts.mustChangePassword");
  }
}

export function DevQuickLoginPanel({ users, next }: { users: QuickLoginUser[]; next: string }) {
  const t = useT();
  const locale = useLocale();
  const [busyId, setBusyId] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);

  async function loginAs(id: number) {
    setBusyId(id);
    setFailed(false);
    try {
      const res = await fetch(`/api/v1${DEV_QUICK_LOGIN_PATH}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ userId: id }),
      });
      if (!res.ok) throw new Error(String(res.status));
      // A full load, so the root loader reads the new session cookies.
      window.location.assign(next);
    } catch {
      setFailed(true);
      setBusyId(null);
    }
  }

  // Styled as designed (UI-3, docs/design/2026-12-redesign/screens/Login-AR-*.html): a dashed warning panel below the
  // login card, one row per seeded account with its initial, name, e-mail, role and a "Sign in" button.
  return (
    <section
      data-dev-quick-login
      className="mx-auto mb-10 flex w-full max-w-[41.25rem] flex-col gap-3 rounded-[18px] border-[1.5px] border-dashed border-warning bg-accent-tint p-4 md:px-5"
      aria-labelledby="dev-quick-login-title"
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-warning bg-card px-2.5 text-xs font-semibold text-warning">
          <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
          <span className="text-foreground">{t("dev.quickLogin.badge")}</span>
        </span>
        <h2 id="dev-quick-login-title" className="text-base font-semibold">
          {t("dev.quickLogin.title")}
        </h2>
        <span className="grow" />
        <span className="text-xs text-foreground">{t("dev.quickLogin.note")}</span>
      </div>
      {failed && (
        <p role="alert" className="rounded-aq-sm border border-error/40 bg-card px-3 py-2 text-sm text-error-text">
          {t("dev.quickLogin.failed")}
        </p>
      )}
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {users.map((u) => {
          const line = u.facts.map((f) => factText(t, locale, f)).filter(Boolean).join(" · ");
          const initial = Array.from(u.name.trim())[0] ?? "?";
          return (
            <li key={u.id} className="flex min-w-0 items-center gap-3 rounded-aq-md border border-border bg-card px-3 py-2.5">
              <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-surface text-sm font-semibold">
                {initial}
              </span>
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-semibold">{u.name}</span>
                <span className="truncate text-start text-xs text-muted tabular-nums" dir="ltr">
                  {u.email}
                </span>
                {line && <span className="line-clamp-2 text-xs text-muted">{line}</span>}
              </div>
              <span className="inline-flex h-5.5 shrink-0 items-center gap-1.5 rounded-full border border-border bg-surface px-2 text-xs font-semibold">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-muted" />
                {t(`moderation.roles.${u.role}`)}
              </span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void loginAs(u.id)}
                disabled={busyId !== null}
                loading={busyId === u.id}
                aria-label={t("dev.quickLogin.loginAs", { name: u.name, email: u.email })}
                className="shrink-0"
              >
                {t("dev.quickLogin.login")}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
