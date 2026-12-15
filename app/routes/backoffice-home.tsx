import { data, Link, useLoaderData } from "react-router";
import { useLocale, useT } from "~/kernel";
import { OPEN_LISTING_STATUSES } from "~/kernel/shared";
import { agentQueueCounts } from "~/modules/organizations/index.server";
import { BACKOFFICE_HEADERS, requireStaff } from "~/kernel/index.server";
import type { Route } from "./+types/backoffice-home";

export function headers() {
  return BACKOFFICE_HEADERS;
}

/** Overview: the signed-in staff member's assigned work; the super_admin also sees the totals and the unassigned queue. */
export async function loader({ request, context }: Route.LoaderArgs) {
  const staff = await requireStaff(context, request);
  const { db } = context.services.backoffice;
  const count = async (q: ReturnType<typeof db>) => Number((await q.count({ n: "*" }).first())?.n ?? 0);
  const mine = {
    assignedPending: await count(db("properties").where({ assigned_supervisor_id: staff.id, status: "pending" })),
    assignedOpen: await count(db("properties").where({ assigned_supervisor_id: staff.id }).whereIn("status", [...OPEN_LISTING_STATUSES])),
  };
  const totals =
    staff.role === "super_admin"
      ? {
          allPending: await count(db("properties").where({ status: "pending" })),
          queuePending: await count(db("properties").where({ status: "pending" }).whereNull("assigned_supervisor_id")),
          supervisors: await count(db("supervisor_profiles").where({ is_active: true })),
        }
      : null;
  // Agent registrations and licence renewals waiting for a decision (SPEC §3).
  const agents = await agentQueueCounts(db, staff);
  return data({ name: staff.name, role: staff.role, mine, totals, agents }, { headers: BACKOFFICE_HEADERS });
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

export default function BackofficeHome() {
  const t = useT();
  const locale = useLocale();
  const bo = `/${locale}/backoffice`;
  const { name, role, mine, totals, agents } = useLoaderData<typeof loader>();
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
    </section>
  );
}
