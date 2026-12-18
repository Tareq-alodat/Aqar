import { Form, Link } from "react-router";
import { backofficeErrorText, Card, Notice, PrimaryButton, SelectField, TextAreaField, useLocale, useT } from "~/kernel";
import type { ListingStatus } from "~/kernel/shared";
import { StatusBadge } from "./moderation";

/**
 * The duplicate-match screen (SPEC §40.1a, OR-0c PR 6; flag `duplicate_match_check`): a panel of the review page.
 * Staff only: what another lister has is shown by reference number and status only (and only in the actor's scope;
 * the rest is counted), never joined. The same lister's other matching properties may be joined ("link").
 *
 * Its forms post to the page's action with `intent=matchDecision` and `intent=matchLink`.
 */

export interface MatchLine {
  listingId: number;
  status: ListingStatus;
  kind: "exact" | "approximate";
  basis: "identifier" | "unit" | "size";
}

export interface MatchesView {
  flagOpen: boolean;
  others: MatchLine[];
  othersElsewhere: number;
  own: MatchLine[];
  canDecide: boolean;
  canReturn: boolean;
}

export type MatchResult = { intent: "matchDecision" | "matchLink"; ok: boolean; error?: string; fields?: Record<string, string> } | undefined;

function Lines({ lines }: { lines: MatchLine[] }) {
  const t = useT();
  const locale = useLocale();
  return (
    <ul className="flex flex-col gap-2 text-sm">
      {lines.map((m) => (
        <li key={m.listingId} className="flex flex-wrap items-center gap-2">
          <Link to={`/${locale}/backoffice/listings/${m.listingId}`} className="font-medium text-primary-text underline">
            {t("moderation.review.ref", { id: m.listingId })}
          </Link>
          <StatusBadge status={m.status} />
          <span className="text-muted">
            {t(`matches.kinds.${m.kind}`)} · {t(`matches.basis.${m.basis}`)}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function DuplicateMatchesPanel({ matches, busy, result }: { matches: MatchesView; busy: unknown; result: MatchResult }) {
  const t = useT();
  const decisionErr = result?.intent === "matchDecision" && !result.ok ? result : undefined;
  const linkErr = result?.intent === "matchLink" && !result.ok ? result : undefined;
  const nothing = matches.others.length === 0 && matches.othersElsewhere === 0 && matches.own.length === 0;
  return (
    <Card title={t("matches.heading")} id="duplicate-matches">
      <p className="mb-3 text-sm text-muted">{t("matches.intro")}</p>
      {result?.ok && <Notice tone="success">{t(result.intent === "matchLink" ? "matches.done.linked" : "matches.done.decided")}</Notice>}
      {nothing && !matches.flagOpen && <p className="text-sm text-muted">{t("matches.none")}</p>}

      {(matches.others.length > 0 || matches.othersElsewhere > 0) && (
        <section className="mb-4">
          <h3 className="mb-2 text-sm font-semibold">{t("matches.others")}</h3>
          <Lines lines={matches.others} />
          {matches.othersElsewhere > 0 && <p className="mt-2 text-sm text-muted">{t("matches.elsewhere", { count: matches.othersElsewhere })}</p>}
        </section>
      )}
      {matches.flagOpen && matches.others.length === 0 && matches.othersElsewhere === 0 && <p className="mb-4 text-sm text-muted">{t("matches.noLonger")}</p>}

      {matches.flagOpen && matches.canDecide && (
        <Form method="post" className="mb-4 flex flex-col gap-2" noValidate>
          <input type="hidden" name="intent" value="matchDecision" />
          {decisionErr?.error && <Notice tone="error">{backofficeErrorText(t, decisionErr.error)}</Notice>}
          <SelectField label={t("matches.decision")} name="decision" defaultValue="different_property">
            <option value="different_property">{t("matches.decisions.different_property")}</option>
            {matches.canReturn && <option value="same_property">{t("matches.decisions.same_property")}</option>}
          </SelectField>
          <p className="text-xs text-muted">{t("matches.decisionHint")}</p>
          <TextAreaField
            label={t("moderation.actions.reason")}
            name="reason"
            required
            rows={2}
            maxLength={1000}
            hint={t("matches.reasonHint")}
            error={decisionErr?.fields?.reason ? t("backoffice.errors.reason_required") : undefined}
          />
          <PrimaryButton busy={busy === "matchDecision"}>{t("matches.decide")}</PrimaryButton>
        </Form>
      )}

      {matches.own.length > 0 && (
        <section>
          <h3 className="mb-2 text-sm font-semibold">{t("matches.own")}</h3>
          <p className="mb-2 text-xs text-muted">{t("matches.ownHint")}</p>
          <Lines lines={matches.own} />
          {matches.canDecide && (
            <Form method="post" className="mt-3 flex flex-col gap-2" noValidate>
              <input type="hidden" name="intent" value="matchLink" />
              {linkErr?.error && <Notice tone="error">{backofficeErrorText(t, linkErr.error)}</Notice>}
              <SelectField label={t("matches.linkTo")} name="targetListingId" defaultValue={String(matches.own[0]!.listingId)}>
                {matches.own.map((m) => (
                  <option key={m.listingId} value={m.listingId}>
                    {t("moderation.review.ref", { id: m.listingId })}
                  </option>
                ))}
              </SelectField>
              <TextAreaField
                label={t("moderation.actions.reason")}
                name="reason"
                required
                rows={2}
                maxLength={1000}
                error={linkErr?.fields?.reason ? t("backoffice.errors.reason_required") : undefined}
              />
              <PrimaryButton busy={busy === "matchLink"}>{t("matches.link")}</PrimaryButton>
            </Form>
          )}
        </section>
      )}
    </Card>
  );
}
