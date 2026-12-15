import { data, Link, redirect, useActionData, useLoaderData, useNavigation, useSearchParams } from "react-router";
import { ApplicationSteps, DocumentList, LicenseBadge, LicenseDates, RegistrationForm, RenewalForm, Section, type FormResult } from "~/modules/organizations/components/AgentForms";
import { Notice } from "~/kernel";
import { getT } from "~/kernel";
import { useLocale, useT } from "~/kernel";
import { isStaffRole } from "~/kernel/shared";
import { agentAnswerSchema, agentApplicationSchema, agentIssueCodes, licenseRenewalSchema, renewalAnswerSchema } from "~/modules/organizations/schemas/agents";
import { langParamsSchema } from "~/kernel/shared";
import {
  AGENT_HEADERS,
  AgentError,
  answerApplication,
  getMyAgentStatus,
  officeAreaOptions,
  readMultipart,
  submitRegistration,
  submitRenewal,
} from "~/modules/organizations/agents.server";
import { requireUser } from "~/kernel/index.server";
import { auditContext } from "~/kernel/index.server";
import { formatDay } from "~/kernel";
import type { Route } from "./+types/account-agent";

/**
 * Agent registration and office licence (SPEC §3, §11 "Registration status"): an owner applies
 * (or answers a request for more information); an agent sees the office licence and submits a
 * renewal. The applicant's own data only — never staff notes, history or document contents.
 */

export function meta({ params }: Route.MetaArgs) {
  const parsed = langParamsSchema.safeParse(params);
  if (!parsed.success) return [];
  const t = getT(parsed.data.lang);
  return [{ title: `${t("agents.page.title")} | ${t("app.name")}` }, { name: "robots", content: "noindex" }];
}

export function headers() {
  return AGENT_HEADERS;
}

export async function loader({ params, request, context }: Route.LoaderArgs) {
  if (!langParamsSchema.safeParse(params).success) throw data(null, { status: 404 });
  const user = requireUser(context, request);
  // Staff don't register as agents.
  if (isStaffRole(user.role)) throw data(null, { status: 403, headers: AGENT_HEADERS });
  const { db } = context.services.agents;
  const status = await getMyAgentStatus(db, user.id);
  const needsForm = status.canApply || status.registration?.status === "info_requested" || status.canRenew || status.renewal?.status === "info_requested";
  return data({ status, areas: needsForm ? await officeAreaOptions(db) : [] }, { headers: AGENT_HEADERS });
}

type Intent = "apply" | "answer" | "renew";
type ActionResult = FormResult & { intent: Intent };

export async function action({ params, request, context }: Route.ActionArgs) {
  const parsed = langParamsSchema.safeParse(params);
  if (!parsed.success) throw data(null, { status: 404 });
  const user = requireUser(context, request);
  if (isStaffRole(user.role)) throw data(null, { status: 403, headers: AGENT_HEADERS });
  const deps = context.services.agents;
  const ctx = auditContext(context);
  const { fields, files } = await readMultipart(request, ["removeDocuments"]);
  const intent = fields.intent as Intent | undefined;
  const reply = (body: ActionResult, status: number) => data<ActionResult>(body, { status, headers: AGENT_HEADERS });
  const done = () => redirect(`/${parsed.data.lang}/account/agent-application?done=${intent}`, { headers: AGENT_HEADERS });

  try {
    if (intent === "apply") {
      const input = agentApplicationSchema.safeParse(fields);
      if (!input.success) return reply({ intent, ok: false, fields: agentIssueCodes(input.error) }, 400);
      await submitRegistration(deps, user.id, input.data, files, ctx);
      return done();
    }
    if (intent === "renew") {
      const input = licenseRenewalSchema.safeParse(fields);
      if (!input.success) return reply({ intent, ok: false, fields: agentIssueCodes(input.error) }, 400);
      await submitRenewal(deps, user.id, input.data, files, ctx);
      return done();
    }
    if (intent === "answer") {
      const id = Number(fields.applicationId);
      const row = Number.isInteger(id) && id > 0 ? await deps.db("agent_applications").where({ id, user_id: user.id }).first("kind") : null;
      if (!row) throw data(null, { status: 404, headers: AGENT_HEADERS });
      const input = row.kind === "renewal" ? renewalAnswerSchema.safeParse(fields) : agentAnswerSchema.safeParse(fields);
      if (!input.success) return reply({ intent, ok: false, fields: agentIssueCodes(input.error) }, 400);
      await answerApplication(deps, user.id, id, { ...input.data, kind: row.kind } as Parameters<typeof answerApplication>[3], files, ctx);
      return done();
    }
    throw data(null, { status: 400, headers: AGENT_HEADERS });
  } catch (error) {
    if (error instanceof AgentError) {
      if (error.code === "not_found") throw data(null, { status: 404, headers: AGENT_HEADERS });
      return reply({ intent: intent!, ok: false, error: error.code, unchanged: error.unchanged }, error.code === "forbidden" ? 403 : 400);
    }
    throw error;
  }
}

export default function AgentApplicationPage() {
  const t = useT();
  const locale = useLocale();
  const { status: s, areas } = useLoaderData<typeof loader>();
  const result = useActionData<ActionResult>();
  const busy = useNavigation().state === "submitting";
  const [params] = useSearchParams();
  const done = params.get("done");
  const res = (intent: Intent) => (result && result.intent === intent ? result : undefined);
  const lang = (ar: string, en: string | null) => (locale === "ar" ? ar : en || ar);
  const reg = s.registration;
  const renewal = s.renewal;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6">
      <div>
        <h1 className="text-2xl font-bold">{t(s.company ? "agents.page.officeTitle" : "agents.page.title")}</h1>
        <p className="mt-1 text-sm text-muted">{t(s.company ? "agents.page.officeIntro" : "agents.page.intro")}</p>
      </div>
      {done && <Notice tone="success">{t(`agents.page.done.${done === "renew" ? "renew" : done === "answer" ? "answer" : "apply"}`)}</Notice>}

      {s.company && (
        <Section title={lang(s.company.nameAr, s.company.nameEn)} aside={<LicenseBadge status={s.company.license} />}>
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <Row k={t("agents.form.licenseNumber")} v={<bdi dir="ltr">{s.company.licenseNumber ?? "—"}</bdi>} />
            <Row k={t("agents.license.expiry")} v={<LicenseDates status={s.company.license} />} />
          </dl>
          {s.company.license.state === "expired" && <p className="mt-3 text-sm text-error-text">{t("agents.license.expiredBlock")}</p>}
          <p className="mt-3 text-sm">
            <Link to={`/${locale}/account/organization`} className="font-semibold text-primary-text hover:underline">
              {t("organizations.account.link")}
            </Link>
          </p>
        </Section>
      )}

      {/* Licence renewal (agents) */}
      {s.company && renewal && (renewal.status !== "approved" || done === "renew") && (
        <Section title={t("agents.renewal.heading")} aside={<span className="text-sm text-muted">{t(`agents.statuses.${renewal.status}`)}</span>}>
          <ApplicationSteps status={renewal.status} />
          <StatusMessages app={renewal} />
          {renewal.status === "info_requested" && (
            <div className="mt-4">
              <RenewalForm
                intent="answer"
                values={{ licenseNumber: renewal.licenseNumber, licenseExpiresOn: renewal.licenseExpiresOn, commercialRegistrationNumber: renewal.commercialRegistrationNumber, officeAreaId: renewal.officeAreaId }}
                areas={areas}
                needsArea={false}
                documents={renewal.documents}
                requested={renewal.requestedFields}
                result={res("answer")}
                busy={busy}
                applicationId={renewal.id}
              />
            </div>
          )}
          {renewal.status !== "info_requested" && renewal.documents.length > 0 && (
            <div className="mt-4">
              <DocumentList documents={renewal.documents} />
            </div>
          )}
        </Section>
      )}
      {s.company && s.canRenew && (
        <Section title={t("agents.renewal.newHeading")}>
          <p className="mb-4 text-sm text-muted">{t("agents.renewal.intro")}</p>
          <RenewalForm
            intent="renew"
            values={{ licenseNumber: s.company.licenseNumber ?? "", commercialRegistrationNumber: null }}
            areas={areas}
            needsArea={!s.company.hasOfficeArea}
            result={res("renew")}
            busy={busy}
          />
        </Section>
      )}

      {/* Registration (owners) */}
      {!s.company && s.agentSignup && !reg && <Notice>{t("agents.page.signupIntro")}</Notice>}
      {!s.company && reg && (
        <Section title={t("agents.status.heading")} aside={<span className="text-sm text-muted">{t(`agents.statuses.${reg.status}`)}</span>}>
          <ApplicationSteps status={reg.status} />
          <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <Row k={t("agents.form.companyNameAr")} v={lang(reg.companyNameAr, reg.companyNameEn)} />
            <Row k={t("agents.form.applicantType")} v={t(`agents.applicantTypes.${reg.applicantType}`)} />
            <Row k={t("agents.form.licenseNumber")} v={<bdi dir="ltr">{reg.licenseNumber}</bdi>} />
            <Row k={t("agents.license.expiry")} v={formatDay(reg.licenseExpiresOn, locale)} />
            <Row k={t("agents.form.officeArea")} v={lang(reg.officeArea.nameAr, reg.officeArea.nameEn)} />
            <Row k={t("agents.status.submittedAt")} v={new Date(reg.submittedAt).toLocaleDateString(locale === "ar" ? "ar-u-nu-latn" : "en", { dateStyle: "medium" })} />
          </dl>
          <StatusMessages app={reg} />
          {reg.status !== "info_requested" && (
            <div className="mt-4">
              <h3 className="mb-1 text-sm font-semibold">{t("agents.documents.heading")}</h3>
              <DocumentList documents={reg.documents} />
            </div>
          )}
          {reg.status === "info_requested" && (
            <div className="mt-4">
              <RegistrationForm
                intent="answer"
                areas={areas}
                values={{ ...reg, officeAreaId: reg.officeAreaId }}
                documents={reg.documents}
                requested={reg.requestedFields}
                result={res("answer")}
                busy={busy}
                phoneHint={t("agents.form.contactPhoneAgain")}
                applicationId={reg.id}
              />
            </div>
          )}
          {(reg.status === "submitted" || reg.status === "under_review") && <p className="mt-4 text-sm text-muted">{t(s.agentSignup ? "agents.status.pendingSignup" : "agents.status.pendingOwner")}</p>}
        </Section>
      )}
      {s.canApply && (
        <Section title={t(reg?.status === "rejected" ? "agents.form.applyAgain" : "agents.form.heading")}>
          <RegistrationForm intent="apply" areas={areas} result={res("apply")} busy={busy} />
        </Section>
      )}
    </div>
  );
}

function StatusMessages({ app }: { app: { status: string; statusReason: string | null; requestedFields: string[] } }) {
  const t = useT();
  if (app.status === "rejected" && app.statusReason) {
    return (
      <div className="mt-4">
        <Notice tone="error">
          {t("agents.status.rejected")} <bdi>{app.statusReason}</bdi>
        </Notice>
      </div>
    );
  }
  if (app.status === "info_requested" && app.statusReason) {
    return (
      <div className="mt-4 flex flex-col gap-1">
        <Notice>
          {t("agents.status.infoRequested")} <bdi>{app.statusReason}</bdi>
        </Notice>
        {app.requestedFields.length > 0 && <p className="text-sm">{t("agents.status.toChange", { fields: app.requestedFields.map((f) => t(`agents.fields.${f}`)).join("، ") })}</p>}
      </div>
    );
  }
  if (app.status === "approved") return <div className="mt-4"><Notice tone="success">{t("agents.status.approved")}</Notice></div>;
  return null;
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3 border-b border-border py-1.5 sm:block sm:border-0">
      <dt className="text-muted">{k}</dt>
      <dd className="font-medium">{v}</dd>
    </div>
  );
}
