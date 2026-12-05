import { data, Form, Link, useActionData, useLoaderData, useNavigation } from "react-router";
import { card, primaryButton, secondaryButton } from "~/components/form/types";
import { useLocale, useT } from "~/kernel/i18n/useT";
import { listingPath } from "~/shared/listingUrl";
import { formatPrice } from "~/kernel/utils/format";
import { requireUser } from "~/kernel/utils/auth.server";
import { decideProposal, getProposalForLister, StaffEditError } from "~/utils/priceProposals.server";
import type { Route } from "./+types/account-price-proposal";

const HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };

export function headers() {
  return HEADERS;
}

const idOf = (raw: string | undefined) => {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0 || id > 2_147_483_647) throw data(null, { status: 404, headers: HEADERS });
  return id;
};

/**
 * A price proposal from AQAR for one of the lister's published listings (SPEC §9, milestone 7d). The
 * price is the commission base (§19), so staff never change it themselves: the lister accepts (the price
 * changes, price history is written) or declines. Only the listing's owner sees it.
 */
export async function loader({ params, request, context }: Route.LoaderArgs) {
  const user = requireUser(context, request);
  try {
    const proposal = await getProposalForLister(context.services.submission.db, user.id, idOf(params.id));
    return data({ proposal }, { headers: HEADERS });
  } catch (error) {
    if (error instanceof StaffEditError) throw data(null, { status: 404, headers: HEADERS });
    throw error;
  }
}

export async function action({ params, request, context }: Route.ActionArgs) {
  const user = requireUser(context, request);
  const form = await request.formData();
  const decision = form.get("decision");
  if (decision !== "accept" && decision !== "decline") throw data(null, { status: 400, headers: HEADERS });
  try {
    await decideProposal(context.services.submission.db, user.id, idOf(params.id), decision === "accept");
    return data({ ok: true as const, decision }, { headers: HEADERS });
  } catch (error) {
    if (error instanceof StaffEditError) {
      if (error.code === "not_found") throw data(null, { status: 404, headers: HEADERS });
      return data({ ok: false as const, error: error.code }, { status: 409, headers: HEADERS });
    }
    throw error;
  }
}

export default function PriceProposal() {
  const t = useT();
  const locale = useLocale();
  const { proposal: p } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const navigation = useNavigation();
  const title = (locale === "ar" ? (p.titleAr ?? p.titleEn) : (p.titleEn ?? p.titleAr)) ?? t("moderation.review.untitled");
  const price = (n: number) => formatPrice(n, p.currency, p.currencyDecimals, locale);
  const open = p.status === "pending" && !result?.ok;
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-8">
      <section className={card}>
        <h1 className="text-2xl font-bold">{t("proposals.lister.heading")}</h1>
        <p className="mt-1 text-sm text-muted">
          <Link to={listingPath(locale, p.propertyId, null)} className="underline">
            {title}
          </Link>
        </p>
        <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted">{t("proposals.lister.current")}</dt>
            <dd className="text-lg font-semibold">
              <bdi>{price(p.oldPrice)}</bdi>
            </dd>
          </div>
          <div>
            <dt className="text-muted">{t("proposals.lister.proposed")}</dt>
            <dd className="text-lg font-semibold text-primary-text">
              <bdi>{price(p.proposedPrice)}</bdi>
            </dd>
          </div>
        </dl>
        <p className="mt-4 text-sm font-medium">{t("proposals.lister.reason")}</p>
        <p className="mt-1 whitespace-pre-line text-sm">{p.reason}</p>
        <p className="mt-4 text-xs text-muted">{t("proposals.lister.note")}</p>

        {result?.ok && <p className="mt-4 rounded-lg bg-card p-3 text-sm font-medium">{t(result.decision === "accept" ? "proposals.lister.accepted" : "proposals.lister.declined")}</p>}
        {result && !result.ok && <p className="mt-4 text-sm text-error-text">{t("proposals.lister.closed")}</p>}
        {!open && !result && <p className="mt-4 text-sm font-medium">{t(`proposals.status.${p.status}`)}</p>}
        {open && (
          <Form method="post" className="mt-5 flex flex-wrap gap-3">
            <button type="submit" name="decision" value="accept" disabled={navigation.state !== "idle"} className={primaryButton}>
              {t("proposals.lister.accept")}
            </button>
            <button type="submit" name="decision" value="decline" disabled={navigation.state !== "idle"} className={secondaryButton}>
              {t("proposals.lister.decline")}
            </button>
          </Form>
        )}
      </section>
    </div>
  );
}
