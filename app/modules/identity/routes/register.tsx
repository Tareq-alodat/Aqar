import { data, Form, Link, redirect, useActionData, useLoaderData, useNavigation } from "react-router";
import { AuthCard, authErrorText, SubmitButton } from "~/modules/identity/components/AuthCard";
import { TextField } from "~/kernel";
import { PhoneField } from "~/kernel/phone";
import { getT } from "~/kernel";
import { useLocale, useT } from "~/kernel";
import { DEFAULT_COUNTRY, toCountryCode } from "~/kernel/shared";
import { safeNextPath } from "~/kernel/shared";
import {
  AUTH_ERROR_STATUS,
  fieldErrors,
  PASSWORD_MIN,
  registerSchema,
  type AuthErrorCode,
} from "~/modules/identity/schemas/auth";
import { langParamsSchema } from "~/kernel/shared";
import { cookieHeaders, homePath } from "~/kernel/index.server";
import { getTheme } from "~/kernel/index.server";
import type { Route } from "./+types/register";

export function meta({ params }: Route.MetaArgs) {
  const parsed = langParamsSchema.safeParse(params);
  if (!parsed.success) return [];
  const t = getT(parsed.data.lang);
  return [{ title: `${t("auth.register.title")} | ${t("app.name")}` }, { name: "robots", content: "noindex" }];
}

/** Passes the action's Retry-After (429) through to the document response. */
export function headers({ actionHeaders }: Route.HeadersArgs) {
  return actionHeaders;
}

export function loader({ params, request, context }: Route.LoaderArgs) {
  const parsed = langParamsSchema.safeParse(params);
  if (!parsed.success) throw data(null, { status: 404 });
  const next = safeNextPath(new URL(request.url).searchParams.get("next"), homePath(parsed.data.lang));
  if (context.session) throw redirect(next);
  return { next };
}

interface ActionResult {
  error?: AuthErrorCode;
  fields?: Record<string, AuthErrorCode>;
  values: { name: string; email: string; phone: string; phoneCountry: string; asAgent: boolean };
}

export async function action({ params, request, context }: Route.ActionArgs) {
  const parsed = langParamsSchema.safeParse(params);
  if (!parsed.success) throw data(null, { status: 404 });
  const locale = parsed.data.lang;
  const form = await request.formData();
  const next = safeNextPath(form.get("next"), homePath(locale));
  // Echoed back into the form on errors (never the password).
  const values = {
    name: String(form.get("name") ?? "").slice(0, 80),
    email: String(form.get("email") ?? "").slice(0, 254),
    phone: String(form.get("phone") ?? "").slice(0, 32),
    phoneCountry: String(form.get("phoneCountry") ?? "").slice(0, 2),
    asAgent: form.get("asAgent") === "on",
  };

  // The market the visitor registers from (phase 1: Jordan). The phone may be from any country (its phone country).
  const countryCode = toCountryCode(DEFAULT_COUNTRY);
  const input = registerSchema(countryCode).safeParse({
    name: form.get("name"),
    email: form.get("email"),
    password: form.get("password"),
    phone: form.get("phone") ?? undefined,
    phoneCountry: form.get("phoneCountry") ?? undefined,
    asAgent: form.get("asAgent") ?? undefined,
  });
  if (!input.success) {
    return data<ActionResult>({ fields: fieldErrors(input.error), values }, { status: 400 });
  }
  const result = await context.services.auth.register(
    input.data,
    { countryCode, locale, theme: await getTheme(request) },
    context.meta,
  );
  if (!result.ok) {
    const headers = result.retryAfterS ? { "Retry-After": String(result.retryAfterS) } : undefined;
    const fields = result.error === "email_taken" ? { email: result.error } : undefined;
    return data<ActionResult>(
      { error: fields ? undefined : result.error, fields, values },
      { status: AUTH_ERROR_STATUS[result.error], headers },
    );
  }
  // Agents continue to the agent registration (SPEC §3).
  const to = input.data.asAgent ? `/${locale}/account/agent-application` : next;
  return redirect(to, { headers: cookieHeaders(context.services.cookies.issue(result.issued, new Date())) });
}

export default function RegisterPage() {
  const t = useT();
  const locale = useLocale();
  const { next } = useLoaderData<typeof loader>();
  const result = useActionData<ActionResult>();
  const busy = useNavigation().state === "submitting";
  const loginHref = `/${locale}/login?next=${encodeURIComponent(next)}`;
  const fieldError = (name: string) => authErrorText(t, result?.fields?.[name]);

  return (
    <AuthCard
      heading={t("auth.register.heading")}
      error={authErrorText(t, result?.error)}
      footer={
        <>
          {t("auth.register.haveAccount")}{" "}
          <Link to={loginHref} className="font-semibold text-primary-text hover:underline">
            {t("auth.register.loginLink")}
          </Link>
        </>
      }
    >
      <Form method="post" className="flex flex-col gap-4" noValidate>
        <input type="hidden" name="next" value={next} />
        <TextField
          label={t("auth.fields.name")}
          name="name"
          autoComplete="name"
          required
          defaultValue={result?.values.name}
          error={fieldError("name")}
        />
        <TextField
          label={t("auth.fields.email")}
          name="email"
          type="email"
          dir="ltr"
          autoComplete="email"
          required
          defaultValue={result?.values.email}
          error={fieldError("email")}
        />
        <TextField
          label={t("auth.fields.password")}
          name="password"
          type="password"
          dir="ltr"
          autoComplete="new-password"
          required
          minLength={PASSWORD_MIN}
          hint={t("auth.register.passwordHint", { min: PASSWORD_MIN })}
          error={fieldError("password")}
        />
        <PhoneField
          label={t("auth.fields.phone")}
          name="phone"
          defaultCountry={result?.values.phoneCountry || toCountryCode(DEFAULT_COUNTRY)}
          defaultValue={result?.values.phone}
          hint={t("auth.register.phoneHint")}
          error={fieldError("phone") ?? fieldError("phoneCountry")}
        />
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="asAgent" defaultChecked={result?.values.asAgent} className="mt-0.5 size-4 accent-primary" />
          <span>
            <span className="font-medium">{t("auth.register.asAgent")}</span>
            <span className="block text-muted">{t("auth.register.asAgentHint")}</span>
          </span>
        </label>
        <SubmitButton label={t("auth.register.submit")} busy={busy} />
      </Form>
    </AuthCard>
  );
}
