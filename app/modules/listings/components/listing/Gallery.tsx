import { Images, LayoutPanelTop } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button, IconButton, Segmented, useLocale, useT } from "~/kernel";
import { dirFor } from "~/kernel/shared";

export interface GalleryImage {
  url: string;
  thumbnailUrl: string;
  width: number;
  height: number;
}

type GalleryView = "photos" | "plans";

/**
 * Listing photos (SPEC §10; milestone 5 decision: our own component).
 * Touch swipe is the browser's native scroll-snap, which mirrors in RTL (the
 * first photo sits on the right in Arabic); arrow keys follow the reading
 * direction; only the visible photo and its neighbours are loaded; a
 * full-screen lightbox uses <dialog> (Esc closes it, focus stays inside).
 * UI-3 (SPEC §10, §4.4): the photo counter ("3 / 12", photos only) and, when the
 * listing has floor plans, a Photos / Floor plans switch: the same viewer with the
 * plan's own counter; plans are shown whole (never cropped).
 */
export function Gallery({ images, floorPlans = [], alt }: { images: GalleryImage[]; floorPlans?: GalleryImage[]; alt: string }) {
  const t = useT();
  const [view, setView] = useState<GalleryView>(images.length > 0 ? "photos" : "plans");
  const [index, setIndex] = useState(0);
  const [lightbox, setLightbox] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const shown = view === "plans" ? floorPlans : images;
  const plans = view === "plans";
  const itemAlt = plans ? t("detail.gallery.floorPlanAlt", { title: alt }) : alt;
  const switchTo = (v: GalleryView) => {
    setView(v);
    setIndex(0);
  };

  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    if (lightbox && !d.open) d.showModal();
    if (!lightbox && d.open) d.close();
  }, [lightbox]);

  if (shown.length === 0) return null;

  return (
    <div className="flex flex-col gap-2">
      {images.length > 0 && floorPlans.length > 0 && (
        <Segmented
          label={t("detail.gallery.switchLabel")}
          value={view}
          onChange={switchTo}
          className="self-start"
          options={[
            { value: "photos", label: <TabLabel icon="photos" text={t("detail.gallery.photosTab")} count={images.length} /> },
            { value: "plans", label: <TabLabel icon="plans" text={t("detail.gallery.floorPlansTab")} count={floorPlans.length} /> },
          ]}
        />
      )}
      <Slides key={view} images={shown} alt={itemAlt} plans={plans} index={index} onIndex={setIndex} onOpen={() => setLightbox(true)} size="page" />
      {shown.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label={t(plans ? "detail.gallery.planThumbnails" : "detail.gallery.thumbnails")}>
          {shown.map((img, i) => (
            // eslint-disable-next-line aqar/no-raw-button -- a photo thumbnail tab: the image is the control, not a labelled button
            <button
              key={img.url}
              type="button"
              role="tab"
              aria-selected={i === index}
              aria-label={t(plans ? "detail.gallery.planOf" : "detail.gallery.photoOf", { n: i + 1, total: shown.length })}
              onClick={() => setIndex(i)}
              className={`h-14 w-20 shrink-0 overflow-hidden rounded-aq-xs border-2 ${plans ? "bg-card" : ""} ${i === index ? "border-primary-text" : "border-transparent opacity-70 hover:opacity-100"}`}
            >
              <img src={img.thumbnailUrl} alt="" loading="lazy" decoding="async" className={`size-full ${plans ? "object-contain" : "object-cover"}`} />
            </button>
          ))}
        </div>
      )}
      <dialog
        ref={dialogRef}
        onClose={() => setLightbox(false)}
        aria-label={t("detail.gallery.lightbox")}
        className="m-0 size-full max-h-none max-w-none bg-black/95 p-0 text-white backdrop:bg-black/80"
      >
        {lightbox && (
          <div className="flex size-full flex-col">
            <div className="flex justify-end p-3">
              <Button variant="secondary" size="sm" onClick={() => setLightbox(false)} autoFocus>
                {t("detail.gallery.close")}
              </Button>
            </div>
            <div className="min-h-0 flex-1">
              <Slides key={view} images={shown} alt={itemAlt} plans={plans} index={index} onIndex={setIndex} size="lightbox" />
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}

function TabLabel({ icon, text, count }: { icon: "photos" | "plans"; text: string; count: number }) {
  const Icon = icon === "photos" ? Images : LayoutPanelTop;
  return (
    <>
      <Icon aria-hidden="true" className="size-4" strokeWidth={1.75} />
      {text}
      <span className="text-muted tabular-nums">{count}</span>
    </>
  );
}

function Slides({
  images,
  alt,
  plans = false,
  index,
  onIndex,
  onOpen,
  size,
}: {
  images: GalleryImage[];
  alt: string;
  plans?: boolean;
  index: number;
  onIndex(i: number): void;
  onOpen?(): void;
  size: "page" | "lightbox";
}) {
  const t = useT();
  const dir = dirFor(useLocale());
  const trackRef = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState<Set<number>>(() => new Set([0, 1]));
  // Set while we scroll programmatically, so the observer does not fight the target index.
  const target = useRef<number | null>(null);

  const scrollTo = useCallback((i: number, smooth = true) => {
    const slide = trackRef.current?.children[i] as HTMLElement | undefined;
    if (!slide) return;
    target.current = i;
    slide.scrollIntoView({ behavior: smooth ? "smooth" : "instant", inline: "center", block: "nearest" });
  }, []);

  // External index changes (thumbnails, lightbox opening) move the track.
  useEffect(() => {
    scrollTo(index, size === "page");
  }, [index, scrollTo, size]);

  // Lazy loading: the current photo and its neighbours are loaded, others wait.
  // Updated while rendering (React's "adjust state on prop change" pattern), not in an effect.
  const wanted = [index - 1, index, index + 1].filter((i) => i >= 0 && i < images.length);
  if (wanted.some((i) => !loaded.has(i))) setLoaded(new Set([...loaded, ...wanted]));

  // Swiping (native scroll) updates the index: the slide mostly in view wins.
  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting || e.intersectionRatio < 0.6) continue;
          const i = Number((e.target as HTMLElement).dataset.index);
          if (target.current !== null && target.current !== i) continue;
          target.current = null;
          if (i !== index) onIndex(i);
        }
      },
      { root: track, threshold: [0.6] },
    );
    for (const child of Array.from(track.children)) io.observe(child);
    return () => io.disconnect();
  }, [index, onIndex]);

  const go = (delta: number) => onIndex(Math.min(images.length - 1, Math.max(0, index + delta)));
  // Arrow keys follow reading direction: in Arabic, ← is "next".
  const onKeyDown = (e: KeyboardEvent) => {
    const forward = dir === "rtl" ? "ArrowLeft" : "ArrowRight";
    const back = dir === "rtl" ? "ArrowRight" : "ArrowLeft";
    if (e.key === forward) go(1);
    else if (e.key === back) go(-1);
    else if (e.key === "Home") onIndex(0);
    else if (e.key === "End") onIndex(images.length - 1);
    else return;
    e.preventDefault();
  };

  const arrow = "absolute top-1/2 z-10 -translate-y-1/2";
  return (
    <div className={`relative ${size === "lightbox" ? "size-full" : ""}`}>
      <div
        ref={trackRef}
        tabIndex={0}
        role="region"
        aria-roledescription="carousel"
        aria-label={t("detail.gallery.label")}
        onKeyDown={onKeyDown}
        className={`flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain rounded-xl bg-card outline-none [scrollbar-width:none] focus-visible:ring-2 focus-visible:ring-ring ${
          size === "lightbox" ? "size-full rounded-none bg-transparent" : "aspect-[3/2] rounded-aq-lg md:aspect-[16/9] lg:aspect-auto lg:h-[26.25rem]"
        }`}
      >
        {images.map((img, i) => (
          <div key={img.url} data-index={i} className="relative flex size-full shrink-0 snap-center items-center justify-center">
            {loaded.has(i) ? (
              <img
                src={img.url}
                alt={i === 0 ? alt : `${alt} (${i + 1})`}
                width={img.width}
                height={img.height}
                decoding="async"
                onClick={onOpen}
                className={`max-h-full ${size === "lightbox" ? "object-contain" : plans ? "size-full cursor-zoom-in bg-card object-contain p-3" : "size-full cursor-zoom-in object-cover"}`}
              />
            ) : (
              <span className="sr-only">{t(plans ? "detail.gallery.planOf" : "detail.gallery.photoOf", { n: i + 1, total: images.length })}</span>
            )}
          </div>
        ))}
      </div>
      {/* The counter (SPEC §10): "3 / 12", Western digits; photos and floor plans each count their own. */}
      {size === "page" && (
        <span className="pointer-events-none absolute bottom-3 start-3 z-10 inline-flex h-8 items-center gap-1.5 rounded-full bg-card px-3 text-sm font-semibold text-foreground shadow-md" aria-live="polite">
          {plans ? <LayoutPanelTop aria-hidden="true" className="size-4" strokeWidth={1.75} /> : <Images aria-hidden="true" className="size-4" strokeWidth={1.75} />}
          <span className="sr-only">{t(plans ? "detail.gallery.planOf" : "detail.gallery.photoOf", { n: index + 1, total: images.length })}</span>
          <bdi aria-hidden="true" className="tabular-nums">
            {index + 1} / {images.length}
          </bdi>
        </span>
      )}
      {images.length > 1 && (
        <>
          <IconButton tone="onImage" onClick={() => go(-1)} disabled={index === 0} label={t("detail.gallery.previous")} className={`${arrow} start-2`}>
            <Chevron back />
          </IconButton>
          <IconButton tone="onImage" onClick={() => go(1)} disabled={index === images.length - 1} label={t("detail.gallery.next")} className={`${arrow} end-2`}>
            <Chevron />
          </IconButton>
          {size === "lightbox" && (
            <span className="absolute bottom-2 end-2 rounded-full bg-black/55 px-2.5 py-0.5 text-xs text-white" aria-live="polite">
              <bdi>
                {index + 1} / {images.length}
              </bdi>
            </span>
          )}
        </>
      )}
    </div>
  );
}

/** Points toward the end side (next) or start side (back), mirrored in RTL. */
function Chevron({ back }: { back?: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={`size-5 ${back ? "ltr:rotate-180" : "rtl:rotate-180"}`} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}
