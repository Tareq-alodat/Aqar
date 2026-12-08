import { useState } from "react";
import type { TFunction } from "~/kernel";
import { useLocale, useT } from "~/kernel";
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

  return (
    <section data-dev-quick-login className="mx-auto mb-10 w-full max-w-3xl rounded-2xl border-2 border-dashed border-accent bg-surface p-5" aria-labelledby="dev-quick-login-title">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <span className="rounded bg-accent px-2 py-0.5 text-xs font-bold tracking-wide text-on-accent">{t("dev.quickLogin.badge")}</span>
        <h2 id="dev-quick-login-title" className="text-lg font-bold">
          {t("dev.quickLogin.title")}
        </h2>
      </div>
      <p className="mb-4 text-sm text-muted">{t("dev.quickLogin.note")}</p>
      {failed && (
        <p role="alert" className="mb-3 rounded-lg border border-error/40 bg-error/10 px-3 py-2 text-sm text-error-text">
          {t("dev.quickLogin.failed")}
        </p>
      )}
      <ul className="grid gap-2 sm:grid-cols-2">
        {users.map((u) => {
          const line = u.facts.map((f) => factText(t, locale, f)).filter(Boolean).join(" · ");
          return (
            <li key={u.id}>
              {/* eslint-disable-next-line aqar/no-raw-button -- the development-only quick-login card (name + role in a column); never in the production build */}
              <button
                type="button"
                onClick={() => void loginAs(u.id)}
                disabled={busyId !== null}
                aria-busy={busyId === u.id || undefined}
                className="flex h-full w-full flex-col items-start gap-0.5 rounded-lg border border-border bg-card px-3 py-2 text-start transition-colors hover:border-primary disabled:opacity-60"
              >
                <span className="flex w-full items-center justify-between gap-2">
                  <span className="font-semibold">{u.name}</span>
                  <span className="rounded bg-secondary px-1.5 py-0.5 text-xs text-on-secondary">{t(`moderation.roles.${u.role}`)}</span>
                </span>
                <span className="text-xs text-muted" dir="ltr">
                  {u.email}
                </span>
                {line && <span className="text-xs">{line}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
