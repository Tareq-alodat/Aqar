import { Bell } from "lucide-react";
import { useEffect } from "react";
import { data, Link, useFetcher, useLoaderData } from "react-router";
import { describeNotification } from "../notifications/describe";
import { buttonClasses } from "../components/ui/classes";
import { getT } from "~/kernel/i18n";
import { useLocale, useT } from "~/kernel/i18n/useT";
import { langParamsSchema } from "~/kernel/shared/schemas/routeParams";
import { requireUser } from "~/kernel/utils/auth.server";
import { listNotifications, markRead, unreadCount } from "~/kernel/utils/notifications.server";
import type { NotificationView } from "~/kernel/utils/notifications.server";
import type { Route } from "./+types/account-notifications";

/**
 * The signed-in user's in-app notifications (milestone 7b): listing decisions with the
 * reviewer's reason and requested changes. Only their own; never cached. Opening the
 * page marks them read (a POST from the page, never the GET).
 */

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };

export function meta({ params }: Route.MetaArgs) {
  const parsed = langParamsSchema.safeParse(params);
  if (!parsed.success) return [];
  const t = getT(parsed.data.lang);
  return [{ title: `${t("notifications.title")} | ${t("app.name")}` }, { name: "robots", content: "noindex" }];
}

export function headers() {
  return PRIVATE_HEADERS;
}

export async function loader({ params, request, context }: Route.LoaderArgs) {
  if (!langParamsSchema.safeParse(params).success) throw data(null, { status: 404 });
  const user = requireUser(context, request);
  const page = Math.min(10_000, Math.max(1, Number(new URL(request.url).searchParams.get("page")) || 1));
  const [list, unread] = await Promise.all([listNotifications(context.services.db, user.id, page), unreadCount(context.services.db, user.id)]);
  return data({ ...list, page, unread }, { headers: PRIVATE_HEADERS });
}

/** Marks all of the user's notifications read. */
export async function action({ request, context }: Route.ActionArgs) {
  const user = requireUser(context, request);
  await markRead(context.services.db, user.id, "all");
  return data({ ok: true }, { headers: PRIVATE_HEADERS });
}

export default function NotificationsPage() {
  const t = useT();
  const { items, unread, total, page, pageSize } = useLoaderData<typeof loader>();
  const fetcher = useFetcher();
  // Seen once the page is open.
  useEffect(() => {
    if (unread > 0 && fetcher.state === "idle" && !fetcher.data) void fetcher.submit(null, { method: "post" });
  }, [unread, fetcher]);
  const pages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-6">
      <h1 className="text-2xl font-bold">{t("notifications.title")}</h1>
      {items.length === 0 ? (
        <p className="flex items-center gap-2 rounded-2xl border border-border bg-card p-6 text-muted">
          <Bell aria-hidden="true" className="size-5" />
          {t("notifications.empty")}
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((n) => (
            <NotificationItem key={n.id} n={n} />
          ))}
        </ul>
      )}
      {pages > 1 && (
        <nav aria-label={t("moderation.queue.pagination")} className="flex justify-between text-sm">
          {page > 1 ? (
            <Link to={`?page=${page - 1}`} className={buttonClasses({ variant: "secondary", size: "sm" })}>
              {t("moderation.queue.prev")}
            </Link>
          ) : (
            <span />
          )}
          {page < pages ? (
            <Link to={`?page=${page + 1}`} className={buttonClasses({ variant: "secondary", size: "sm" })}>
              {t("moderation.queue.next")}
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </div>
  );
}

function NotificationItem({ n }: { n: NotificationView }) {
  const t = useT();
  const locale = useLocale();
  const d = describeNotification(n, t, locale);
  return (
    <li className={`rounded-2xl border bg-card p-4 ${n.read ? "border-border" : "border-primary-text"}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="font-semibold">{d.heading}</h2>
        <time dateTime={n.createdAt} className="text-xs text-muted">
          {new Date(n.createdAt).toLocaleString(locale === "ar" ? "ar-u-nu-latn" : "en", { dateStyle: "medium", timeStyle: "short" })}
        </time>
      </div>
      {!n.read && <span className="sr-only">{t("notifications.unread")}</span>}
      {d.reason && (
        <p className="mt-2 whitespace-pre-line text-sm">
          {t("notifications.reason")} <bdi>{d.reason}</bdi>
        </p>
      )}
      {d.fields && <p className="mt-1 text-sm">{d.fields}</p>}
      {d.link && (
        <Link to={d.link.to} className="mt-3 inline-block text-sm font-semibold text-primary-text hover:underline">
          {d.link.label}
        </Link>
      )}
    </li>
  );
}
