import { Bell, BellRing } from "lucide-react";
import { Button, useT } from "~/kernel";

/**
 * "Watch listing" (SPEC §10, §33.1): the interface name of a followed listing — a saved listing with price alerts
 * on (`saved_properties.price_alerts`), one feature and one table. Designed in UI-3; the listing page renders it
 * only once milestone 8 makes it ready (`NOT_YET.watchListing`), so there is never a dead button.
 */
export function WatchButton({ watching, busy, onToggle }: { watching: boolean; busy?: boolean; onToggle(): void }) {
  const t = useT();
  const Icon = watching ? BellRing : Bell;
  return (
    <Button variant="secondary" size="sm" onClick={onToggle} disabled={busy} aria-pressed={watching} title={t("detail.watch.hint")}>
      <Icon aria-hidden="true" className="size-4.5" strokeWidth={1.75} />
      {watching ? t("detail.watch.watching") : t("detail.watch.watch")}
    </Button>
  );
}
