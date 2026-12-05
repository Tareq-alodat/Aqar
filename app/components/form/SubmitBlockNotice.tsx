import { Link } from "react-router";
import { useLocale, useT } from "~/kernel/i18n/useT";
import { formatDay } from "~/kernel/utils/format";
import type { ListerLimits } from "./types";

/**
 * Why the lister can't submit now, or the state of the agent's office licence (SPEC §3):
 * registered as an agent and not approved yet; the licence past its grace period (no submit or
 * resubmit; drafts are still saved); in its grace period or expiring soon (a reminder to renew).
 */
export function SubmitBlockNotice({ limits }: { limits: Pick<ListerLimits, "submitBlock" | "license"> }) {
  const t = useT();
  const locale = useLocale();
  const link = `/${locale}/account/agent-application`;
  const l = limits.license;
  const dates = l?.expiresOn ? { expiresOn: formatDay(l.expiresOn, locale), graceUntil: l.graceUntil ? formatDay(l.graceUntil, locale) : "" } : null;

  if (limits.submitBlock === "agent_approval_pending") {
    return (
      <p role="status" className="rounded-2xl border border-error/40 bg-error/10 p-4 text-sm text-error-text">
        {t("agents.wizard.pending")}{" "}
        <Link to={link} className="font-semibold underline">
          {t("agents.wizard.pendingLink")}
        </Link>
      </p>
    );
  }
  if (limits.submitBlock === "license_expired" && dates) {
    return (
      <p role="status" className="rounded-2xl border border-error/40 bg-error/10 p-4 text-sm text-error-text">
        {t("agents.wizard.expired", dates)}{" "}
        <Link to={link} className="font-semibold underline">
          {t("agents.wizard.renewLink")}
        </Link>
      </p>
    );
  }
  if ((l?.state === "grace" || l?.state === "expiring") && dates) {
    return (
      <p role="status" className="rounded-2xl border border-accent/50 bg-accent/10 p-4 text-sm">
        {t(`agents.wizard.${l.state}`, dates)}{" "}
        <Link to={link} className="font-semibold text-primary-text underline">
          {t("agents.wizard.renewLink")}
        </Link>
      </p>
    );
  }
  return null;
}
