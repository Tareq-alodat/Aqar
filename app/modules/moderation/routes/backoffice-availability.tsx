import { data, useActionData, useLoaderData, useNavigation } from "react-router";
import { AvailabilityBadge, LeavePanel, todayInJordan, WorkloadText, type LeaveResult } from "~/modules/moderation/components/availability";
import { Card } from "~/kernel";
import { useT } from "~/kernel";
import { BACKOFFICE_HEADERS, requireStaff } from "~/kernel/index.server";
import { leaveAction } from "~/modules/moderation/availability.server";
import { backupCandidates, listLeaves, supervisorStatus } from "~/modules/moderation/backofficeServices.server";
import type { Route } from "./+types/backoffice-availability";

export function headers() {
  return BACKOFFICE_HEADERS;
}

/**
 * "My availability" (SPEC §4.2 B): a supervisor's own status, open and overdue counts and cap,
 * and their leave (record with a backup, cancel). The super_admin manages anyone's from the
 * supervisor page.
 */
export async function loader({ request, context }: Route.LoaderArgs) {
  const staff = await requireStaff(context, request, "supervisor");
  const { db } = context.services.backoffice;
  const [status, leaves, backups] = await Promise.all([supervisorStatus(db, staff.id), listLeaves(db, staff, staff.id), backupCandidates(db, staff.id)]);
  return data({ status, leaves, backups, today: todayInJordan() }, { headers: BACKOFFICE_HEADERS });
}

export async function action({ request, context }: Route.ActionArgs) {
  const staff = await requireStaff(context, request, "supervisor");
  const form = await request.formData();
  const intent = form.get("intent");
  if (intent !== "leave" && intent !== "cancelLeave") throw data(null, { status: 400, headers: BACKOFFICE_HEADERS });
  const r = await leaveAction(context, staff, staff.id, intent, form);
  return data<LeaveResult>(r.body, { status: r.status, headers: BACKOFFICE_HEADERS });
}

export default function MyAvailability() {
  const t = useT();
  const { status, leaves, backups, today } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const navigation = useNavigation();
  const busy = navigation.state === "submitting" ? navigation.formData?.get("intent") : null;
  return (
    <section className="flex flex-col gap-5">
      <h1 className="text-2xl font-bold">{t("availability.mine.heading")}</h1>
      <Card title={t("availability.mine.status")}>
        <div className="flex flex-wrap items-center gap-3">
          <AvailabilityBadge status={status} />
          <WorkloadText status={status} />
        </div>
        <p className="mt-3 text-sm text-muted">{t(`availability.mine.explain.${status.state}`)}</p>
      </Card>
      <LeavePanel leaves={leaves} backups={backups} today={today} result={result} busy={busy} />
    </section>
  );
}
