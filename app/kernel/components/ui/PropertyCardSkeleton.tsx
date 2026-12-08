import { CARD_BODY, CARD_FOOTER, CARD_IMAGE, propertyCardClasses } from "./classes";
import { Skeleton } from "./Skeleton";

/** The property card's loading placeholder: the same shell, image and rows, so nothing jumps when the cards arrive. */
export function PropertyCardSkeleton() {
  return (
    <div aria-hidden="true" data-card-skeleton className={propertyCardClasses(false)}>
      <div className={`aqar-skeleton ${CARD_IMAGE}`} />
      <div className={CARD_BODY}>
        <Skeleton className="h-6 w-2/5" />
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="h-3.5 w-3/5" />
        <Skeleton className="h-3.5 w-1/2" />
        <div className={CARD_FOOTER}>
          <Skeleton className="h-5.5 w-16 rounded-full" />
          <Skeleton className="h-5.5 w-16 rounded-full" />
        </div>
      </div>
    </div>
  );
}
