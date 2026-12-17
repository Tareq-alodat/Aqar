import { BadgeCheck } from "lucide-react";
import { data, Link, useLoaderData } from "react-router";
import { LicenseBadge, LicenseDates, Section } from "~/modules/organizations/components/AgentForms";
import { getT, Notice, useLocale, useT } from "~/kernel";
import { formatDay } from "~/kernel";
import { langParamsSchema } from "~/kernel/shared";
import { requireUser } from "~/kernel/index.server";
import { AGENT_HEADERS } from "~/modules/organizations/agents.server";
import { getMyOrganization } from "~/modules/organizations/organizations.server";
import type { Route } from "./+types/account-organization";

/**
 * The member's organization (SPEC §3.1, §11; milestone 7h), read-only: its members (names and joining dates only,
 * never a phone or an email), its licence, and from milestone 9c its subscription and seats. Members are added and
 * removed only by Aqarest staff; nobody manages members here. Not a member: 404.
 */

export function meta({ params }: Route.MetaArgs) {
  const parsed = langParamsSchema.safeParse(params);
  if (!parsed.success) return [];
  const t = getT(parsed.data.lang);
  return [{ title: `${t("organizations.account.title")} | ${t("app.name")}` }, { name: "robots", content: "noindex" }];
}

export function headers() {
  return AGENT_HEADERS;
}

export async function loader({ params, request, context }: Route.LoaderArgs) {
  if (!langParamsSchema.safeParse(params).success) throw data(null, { status: 404 });
  const user = requireUser(context, request);
  const organization = await getMyOrganization(context.services.agents.db, user.id);
  if (!organization) throw data(null, { status: 404, headers: AGENT_HEADERS });
  return data({ organization }, { headers: AGENT_HEADERS });
}

export default function AccountOrganization() {
  const t = useT();
  const locale = useLocale();
  const { organization: org } = useLoaderData<typeof loader>();
  const lang = (ar: string | null, en: string | null) => (locale === "ar" ? ar || en : en || ar) ?? "";
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          {lang(org.nameAr, org.nameEn)}
          {org.isVerified && <BadgeCheck aria-label={t("organizations.verified")} className="size-5 text-primary-text" />}
        </h1>
        <p className="mt-1 text-sm text-muted">{t(`organizations.kinds.${org.kind}`)}</p>
      </div>

      <Section title={t("organizations.account.membersHeading", { count: org.members.length })}>
        <p className="mb-3 text-sm text-muted">{t("organizations.account.membersIntro")}</p>
        <ul className="flex flex-col divide-y divide-border">
          {org.members.map((m, i) => (
            <li key={i} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
              <span className="font-medium">
                {m.name}
                {m.isMe && <span className="ms-2 text-sm font-normal text-muted">{t("organizations.account.you")}</span>}
              </span>
              <span className="text-sm text-muted">
                {t("organizations.joined")} {formatDay(m.joinedAt.slice(0, 10), locale)}
              </span>
            </li>
          ))}
        </ul>
      </Section>

      <Section title={t("organizations.account.licenseHeading")} aside={<LicenseBadge status={org.license} />}>
        {org.licenseNumber && (
          <p className="text-sm">
            {t("agents.form.licenseNumber")}: <bdi dir="ltr">{org.licenseNumber}</bdi>
          </p>
        )}
        <p className="mt-1 text-sm">
          <LicenseDates status={org.license} />
        </p>
        <p className="mt-3 text-sm">
          <Link to={`/${locale}/account/agent-application`} className="font-semibold text-primary-text hover:underline">
            {t("organizations.account.renewLink")}
          </Link>
        </p>
      </Section>

      <Notice>{t("organizations.account.staffOnly")}</Notice>
    </div>
  );
}
