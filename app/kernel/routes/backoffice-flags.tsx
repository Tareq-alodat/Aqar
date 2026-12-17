import { useId, useState } from "react";
import { data, Form, useActionData, useLoaderData, useNavigation } from "react-router";
import { backofficeErrorText, DateTime, inputClasses, Notice, PrimaryButton, SelectField, StatusPill, TextAreaField, useT } from "~/kernel";
import { featureFlagChangeSchema, flagI18nKey, FLAG_ENVIRONMENTS, FLAG_LEVELS, issueCodes, killSwitchChangeSchema, type FeatureFlagKey } from "~/kernel/shared";
import { auditContext, BACKOFFICE_HEADERS, FeatureFlagError, listFeatureFlags, requireStaff, setFeatureFlag, setKillSwitch, type FeatureFlagView } from "~/kernel/index.server";
import type { Route } from "./+types/backoffice-flags";

export function headers() {
  return BACKOFFICE_HEADERS;
}

/**
 * Feature flags (SPEC §32, milestone 7f-flags; super_admin only): every flag of the registry with its code defaults,
 * the values set per level, what it resolves to on this server, and the kill switch. Every change needs a reason and
 * is audited (`feature_flag_changed`); this process applies it at once, the others within a minute.
 */
export async function loader({ request, context }: Route.LoaderArgs) {
  const staff = await requireStaff(context, request, "super_admin");
  return data({ flags: await listFeatureFlags(context.services.backoffice.db, staff), environment: context.services.appEnv }, { headers: BACKOFFICE_HEADERS });
}

type Result = { key: string; form: string; ok: boolean; error?: string; fields?: Record<string, string> };

export async function action({ request, context }: Route.ActionArgs) {
  const staff = await requireStaff(context, request, "super_admin");
  const db = context.services.backoffice.db;
  const raw = Object.fromEntries(await request.formData()) as Record<string, string>;
  const form = String(raw.intent ?? "");
  const key = String(raw.key ?? "");
  const fail = (status: number, r: Omit<Result, "key" | "form" | "ok">) => data<Result>({ key, form, ok: false, ...r }, { status, headers: BACKOFFICE_HEADERS });
  try {
    if (form === "set") {
      const input = featureFlagChangeSchema.safeParse(raw);
      if (!input.success) return fail(400, { fields: issueCodes(input.error) });
      const { reason, ...change } = input.data;
      await setFeatureFlag(db, staff, change, reason, auditContext(context));
    } else if (form === "kill") {
      const input = killSwitchChangeSchema.safeParse(raw);
      if (!input.success) return fail(400, { fields: issueCodes(input.error) });
      await setKillSwitch(db, staff, input.data.key, input.data.on, input.data.reason, auditContext(context));
    } else {
      return fail(400, { error: "invalid_input" });
    }
  } catch (error) {
    if (error instanceof FeatureFlagError) return fail(error.code === "forbidden" ? 403 : error.code === "not_found" ? 404 : error.code === "no_change" ? 409 : 400, { error: error.code });
    throw error;
  }
  return data<Result>({ key, form, ok: true }, { headers: BACKOFFICE_HEADERS });
}

const KIND_ORDER = ["feature", "engine", "ai"] as const;

type BuiltFilter = "all" | "built" | "not_built";

export default function FlagsPage() {
  const t = useT();
  const { flags, environment } = useLoaderData<typeof loader>();
  // Search (key, name, description) and the built / not built filter: in the browser, over the loaded list.
  const [query, setQuery] = useState("");
  const [built, setBuilt] = useState<BuiltFilter>("all");
  const q = query.trim().toLowerCase();
  const shown = flags.filter((f) => {
    if (built === "built" && !f.definition.built) return false;
    if (built === "not_built" && f.definition.built) return false;
    if (!q) return true;
    const name = `admin.flags.keys.${flagI18nKey(f.key as FeatureFlagKey)}`;
    return [f.key, t(`${name}.name`), t(`${name}.description`)].some((s) => s.toLowerCase().includes(q));
  });
  return (
    <section className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-bold">{t("admin.flags.heading")}</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted">{t("admin.flags.intro")}</p>
        <p className="mt-1 text-xs text-muted">
          {t("admin.flags.now")}: <span className="font-semibold">{t(`admin.flags.envs.${environment}`)}</span>
        </p>
      </div>
      <div role="search" className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-60 flex-1 flex-col gap-1.5 text-sm font-medium sm:max-w-sm">
          {t("admin.flags.search")}
          <input type="search" name="q" value={query} onChange={(e) => setQuery(e.target.value)} className={inputClasses(false, "w-full", "sm")} data-flags-search />
        </label>
        <SelectField label={t("admin.flags.filter")} name="built" value={built} onChange={(e) => setBuilt(e.target.value as BuiltFilter)} data-flags-filter>
          <option value="all">{t("admin.flags.filterAll")}</option>
          <option value="built">{t("admin.flags.filterBuilt")}</option>
          <option value="not_built">{t("admin.flags.filterNotBuilt")}</option>
        </SelectField>
        <p className="pb-2 text-sm text-muted" aria-live="polite">
          {t("admin.flags.shown", { count: shown.length, total: flags.length })}
        </p>
      </div>
      {shown.length === 0 && <p className="text-sm text-muted">{t("admin.flags.noMatch")}</p>}
      {KIND_ORDER.map((kind) => {
        const list = shown.filter((f) => f.definition.kind === kind);
        if (!list.length) return null;
        return (
          <div key={kind} className="flex flex-col gap-3">
            <h2 className="text-lg font-bold">{t(`admin.flags.${kind}`)}</h2>
            <ul className="flex flex-col gap-3">
              {list.map((f) => (
                <FlagRow key={f.key} flag={f} />
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

function FlagRow({ flag }: { flag: FeatureFlagView }) {
  const t = useT();
  const result = useActionData<typeof action>();
  const navigation = useNavigation();
  const mine = result?.key === flag.key ? result : undefined;
  const busy = (form: string) => navigation.state === "submitting" && navigation.formData?.get("key") === flag.key && navigation.formData?.get("intent") === form;
  const name = `admin.flags.keys.${flagI18nKey(flag.key as FeatureFlagKey)}`;
  const onOff = (v: boolean) => t(v ? "admin.flags.on" : "admin.flags.off");
  const fieldError = (form: string, field: string) => (mine?.form === form && mine.fields?.[field] ? backofficeErrorText(t, mine.fields[field]) : undefined);

  return (
    <li className="rounded-2xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-bold">{t(`${name}.name`)}</h3>
        <code dir="ltr" className="rounded bg-background px-1.5 py-0.5 text-xs text-muted">
          {flag.key}
        </code>
        {/* Not built: the "Not built yet" badge says why it is off, once (the pill does not repeat it). */}
        <StatusPill on={flag.current.enabled}>
          {flag.current.source === "not_built" ? onOff(flag.current.enabled) : `${onOff(flag.current.enabled)} · ${t(`admin.flags.source.${flag.current.source}`)}`}
        </StatusPill>
        {flag.killSwitch && <span className="rounded-full bg-error/10 px-2 py-0.5 text-xs font-semibold text-error-text">{t("admin.flags.killed")}</span>}
        {!flag.definition.built && (
          <span title={t("admin.flags.plannedHint")} data-not-built className="rounded-full bg-muted/20 px-2 py-0.5 text-xs font-semibold text-muted">
            {t("admin.flags.planned")}
          </span>
        )}
      </div>
      <p className="mt-1 text-sm">{t(`${name}.description`)}</p>
      <p className="mt-1 text-xs text-muted">
        {t("admin.flags.defaults", { development: onOff(flag.definition.defaults.development), staging: onOff(flag.definition.defaults.staging), production: onOff(flag.definition.defaults.production) })}
        {" · "}
        {t("admin.flags.scope")}: {flag.definition.scope.map((l) => t(`admin.flags.levels.${l}`)).join(" / ")}
        {" · "}
        {t("admin.flags.spec")} <bdi dir="ltr">{flag.definition.spec}</bdi>
      </p>

      <div className="mt-3">
        <h4 className="text-sm font-semibold">{t("admin.flags.values")}</h4>
        {flag.values.some((v) => v.enabled !== null) ? (
          <ul className="mt-1 flex flex-col gap-1 text-sm">
            {flag.values
              .filter((v) => v.enabled !== null)
              .map((v) => (
                <li key={v.id} className="text-muted">
                  <span className="font-medium text-foreground">{t(`admin.flags.levels.${v.level}`)}</span>
                  {v.levelValue !== null && (
                    <>
                      {" "}
                      <bdi dir="ltr">{v.level === "environment" ? t(`admin.flags.envs.${v.levelValue}`) : v.levelValue}</bdi>
                    </>
                  )}
                  {": "}
                  <span className="font-medium text-foreground">{onOff(v.enabled === true)}</span> · <DateTime iso={v.updatedAt} /> · {t("admin.flags.by", { id: String(v.updatedBy) })} · {v.reason}
                </li>
              ))}
          </ul>
        ) : (
          <p className="mt-1 text-sm text-muted">{t("admin.flags.noValues")}</p>
        )}
        <p className="mt-2 text-xs text-muted">
          {FLAG_ENVIRONMENTS.map((e) => `${t(`admin.flags.envs.${e}`)}: ${onOff(flag.effective[e].enabled)}`).join(" · ")}
        </p>
      </div>

      {mine?.ok && <Notice tone="success">{t("admin.saved")}</Notice>}
      {mine && !mine.ok && mine.error && <Notice tone="error">{backofficeErrorText(t, mine.error)}</Notice>}

      <details className="mt-3" open={Boolean(mine && !mine.ok)}>
        <summary className="cursor-pointer text-sm font-semibold text-primary-text">{t("admin.flags.set")}</summary>
        <Form method="post" className="mt-3 grid gap-3 sm:grid-cols-3" noValidate>
          <input type="hidden" name="intent" value="set" />
          <input type="hidden" name="key" value={flag.key} />
          <SelectField label={t("admin.flags.level")} name="level" defaultValue="global">
            {FLAG_LEVELS.map((l) => (
              <option key={l} value={l}>
                {t(`admin.flags.levels.${l}`)}
              </option>
            ))}
          </SelectField>
          <LevelValueInput error={fieldError("set", "levelValue")} />
          <SelectField label={t("admin.flags.value")} name="value" defaultValue="on">
            <option value="on">{t("admin.flags.on")}</option>
            <option value="off">{t("admin.flags.off")}</option>
            <option value="clear">{t("admin.flags.clear")}</option>
          </SelectField>
          <div className="sm:col-span-3">
            <TextAreaField label={t("admin.flags.reason")} name="reason" required rows={2} error={fieldError("set", "reason")} />
          </div>
          <PrimaryButton busy={busy("set")}>{t("admin.flags.apply")}</PrimaryButton>
        </Form>
        <Form method="post" className="mt-4 flex flex-col gap-3 border-t border-border pt-3" noValidate>
          <input type="hidden" name="intent" value="kill" />
          <input type="hidden" name="key" value={flag.key} />
          <input type="hidden" name="on" value={flag.killSwitch ? "false" : "true"} />
          <p className="text-xs text-muted">{t("admin.flags.killHint")}</p>
          <TextAreaField label={t("admin.flags.reason")} name="reason" required rows={2} error={fieldError("kill", "reason")} />
          <PrimaryButton busy={busy("kill")} tone={flag.killSwitch ? "primary" : "danger"}>
            {t(flag.killSwitch ? "admin.flags.unkill" : "admin.flags.kill")}
          </PrimaryButton>
        </Form>
      </details>
    </li>
  );
}

function LevelValueInput({ error }: { error?: string | undefined }) {
  const t = useT();
  const listId = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        {t("admin.flags.levelValue")}
        <input name="levelValue" dir="ltr" list={listId} aria-invalid={error ? true : undefined} className={inputClasses(Boolean(error), "w-full text-start", "sm")} />
      </label>
      {/* The environment level takes the code; the list shows it with the same name the rest of the screen uses. */}
      <datalist id={listId}>
        {FLAG_ENVIRONMENTS.map((e) => (
          <option key={e} value={e} label={t(`admin.flags.envs.${e}`)} />
        ))}
      </datalist>
      <p className="text-xs text-muted">{t("admin.flags.levelValueHint")}</p>
      {error && <p className="text-xs text-error-text">{error}</p>}
    </div>
  );
}
