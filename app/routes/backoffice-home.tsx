import { data, Link, useLoaderData } from "react-router";
import { useLocale, useT } from "~/kernel";
import { agentQueueCounts } from "~/modules/organizations/index.server";
import { listingQueueCounts } from "~/modules/listings/index.server";
import { BACKOFFICE_HEADERS, readSystemStatus, requireStaff, type SystemStatus } from "~/kernel/index.server";
import type { Route } from "./+types/backoffice-home";

export function headers() {
  return BACKOFFICE_HEADERS;
}

/**
 * Overview: the signed-in staff member's assigned work; the super_admin also sees the totals, the unassigned queue
 * and the "System status" card (deployed commit, latest migration, last parity / contract check; SPEC §9).
 */
export async function loader({ request, context }: Route.LoaderArgs) {
  const staff = await requireStaff(context, request);
  const { db } = context.services.backoffice;
  const count = async (q: ReturnType<typeof db>) => Number((await q.count({ n: "*" }).first())?.n ?? 0);
  const listings = await listingQueueCounts(db, staff);
  const mine = listings.mine;
  const totals = listings.totals ? { ...listings.totals, supervisors: await count(db("supervisor_profiles").where({ is_active: true })) } : null;
  // Agent registrations and licence renewals waiting for a decision (SPEC §3).
  const agents = await agentQueueCounts(db, staff);
  // Super_admin only: never computed for a supervisor, whose loader data has no `status` key at all.
  const status: SystemStatus | undefined = staff.role === "super_admin" ? await readSystemStatus(db, context.services.systemStatus) : undefined;
  return data({ name: staff.name, role: staff.role, mine, totals, agents, ...(status ? { status } : {}) }, { headers: BACKOFFICE_HEADERS });
}

const STAT_CARD = "rounded-2xl border border-border bg-card p-4";

/** One figure; with `to`, the whole card links to the matching list (label and number are the link's name). */
function Stat({ label, value, to }: { label: string; value: number; to?: string }) {
  const body = (
    <>
      <span className="block text-sm text-muted">{label}</span>
      <span className="mt-1 block text-3xl font-bold tabular-nums text-primary-text">{value.toLocaleString("en")}</span>
    </>
  );
  if (!to) return <div className={STAT_CARD}>{body}</div>;
  return (
    <Link
      to={to}
      className={`${STAT_CARD} block transition-colors duration-150 hover:border-primary-text hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
    >
      {body}
    </Link>
  );
}

/** An ISO time as "17 Dec 2026, 08:09 UTC" (fixed time zone, so the server and the browser render the same text). */
function useUtcTime() {
  const t = useT();
  const locale = useLocale();
  return (iso: string) =>
    t("backoffice.home.status.utc", {
      time: new Date(iso).toLocaleString(locale === "ar" ? "ar-u-nu-latn" : "en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }),
    });
}

function StatusRow({ label, value, detail = [], code }: { label: string; value: string; detail?: string[]; code?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="font-medium">
        {code ? <bdi dir="ltr" className="font-mono">{value}</bdi> : value}
        {detail.map((line) => (
          <span key={line} className="block text-sm font-normal text-muted">
            {line}
          </span>
        ))}
      </dd>
    </div>
  );
}

function SystemStatusCard({ status }: { status: SystemStatus }) {
  const t = useT();
  const time = useUtcTime();
  const k = (key: string) => `backoffice.home.status.${key}`;
  const { deploy, migration, parity } = status;
  const parityDetail = parity
    ? [
        t(k("checkedAt"), { time: time(parity.checkedAt) }),
        parity.properties !== undefined && parity.listings !== undefined && parity.tables !== undefined
          ? t(k("counts"), { properties: parity.properties, listings: parity.listings, tables: parity.tables })
          : null,
        parity.result === "mismatch" ? t(k("problems"), { listingMismatches: parity.listingMismatches ?? 0, listingIdMismatches: parity.listingIdMismatches ?? 0 }) : null,
      ].filter((line): line is string => !!line)
    : [];
  return (
    <section aria-labelledby="system-status" className="rounded-2xl border border-border bg-card p-4" data-testid="system-status">
      <h2 id="system-status" className="text-lg font-bold">{t(k("heading"))}</h2>
      <p className="text-sm text-muted">{t(k("hint"))}</p>
      <dl className="mt-3 grid gap-3 sm:grid-cols-3">
        <StatusRow
          label={t(k("deploy"))}
          value={deploy?.commit ?? t(k("unknown"))}
          code={!!deploy}
          detail={deploy ? [t(k("deployedAt"), { time: deploy.deployedAt ? time(deploy.deployedAt) : t(k("unknown")) })] : []}
        />
        <StatusRow label={t(k("migration"))} value={migration?.name ?? t(k("unknown"))} code={!!migration} detail={migration ? [t(k("appliedAt"), { time: time(migration.appliedAt) })] : []} />
        <StatusRow label={t(k("parity"))} value={parity ? t(k(parity.result)) : t(k("notReported"))} detail={parityDetail} />
      </dl>
    </section>
  );
}

export default function BackofficeHome() {
  const t = useT();
  const locale = useLocale();
  const bo = `/${locale}/backoffice`;
  const { name, role, mine, totals, agents, status } = useLoaderData<typeof loader>();
  return (
    <section className="flex flex-col gap-5">
      <div>
        <h1 className="text-2xl font-bold">{t("backoffice.home.heading")}</h1>
        <p className="mt-1 text-sm text-muted">{t("backoffice.home.welcome", { name })}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {role === "supervisor" && (
          <>
            <Stat label={t("backoffice.home.assignedPending")} value={mine.assignedPending} to={`${bo}/listings?queue=mine`} />
            <Stat label={t("backoffice.home.assignedOpen")} value={mine.assignedOpen} to={`${bo}/listings?queue=mine&status=open`} />
            <Stat label={t("backoffice.home.agentsMine")} value={agents.mine} to={`${bo}/agents?queue=mine`} />
          </>
        )}
        {totals && (
          <>
            <Stat label={t("backoffice.home.allPending")} value={totals.allPending} to={`${bo}/listings?queue=all`} />
            <Stat label={t("backoffice.home.queuePending")} value={totals.queuePending} to={`${bo}/listings?queue=unassigned`} />
            <Stat label={t("backoffice.home.supervisors")} value={totals.supervisors} to={`${bo}/supervisors`} />
            <Stat label={t("backoffice.home.agentsAll")} value={agents.all} to={`${bo}/agents?queue=all`} />
            <Stat label={t("backoffice.home.agentsUnassigned")} value={agents.unassigned ?? 0} to={`${bo}/agents?queue=unassigned`} />
          </>
        )}
      </div>
      {status && <SystemStatusCard status={status} />}
    </section>
  );
}
