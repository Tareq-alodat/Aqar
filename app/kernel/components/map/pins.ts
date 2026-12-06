import type { ExpressionSpecification } from "maplibre-gl";
import type { ListingType } from "~/kernel/shared/constants";

/**
 * Price pin images (SPEC §5.2): a rounded pill per listing type, stretched by
 * MapLibre around the price text (`icon-text-fit: both`). Colours come from
 * the theme tokens (CSS variables from app.css), not hard-coded values.
 */

export const PIN_PREFIX = "aqar-pin-";

/** Theme token per listing type (SPEC §14, Direction B): sale petrol (primary), rent indigo (secondary), exchange amber (accent). */
const TYPE_TOKENS: Record<ListingType, string> = {
  sale: "--color-sale",
  rent: "--color-rent",
  exchange: "--color-exchange",
};

/** Every listing gets the same pin; only the hovered/selected one is drawn larger, on top (neutrality, SPEC §14.4). */
export type PinVariant = "plain" | "active";

export const pinImageId = (type: ListingType, variant: PinVariant) => `${PIN_PREFIX}${type}-${variant}`;

/** Image expression for the pins layer: one pin per listing type. */
export const PIN_IMAGE_EXPRESSION = ["concat", PIN_PREFIX, ["get", "listing_type"], "-plain"] as const;

function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#888888";
}

/**
 * Callout geometry (logical px; drawn at devicePixelRatio for sharp edges):
 * a pill with a pointer tail below its centre. MapLibre stretches the pill
 * around the price text (`icon-text-fit: both`) but never the tail or the
 * rounded ends, so the tail stays centred and keeps its size.
 */
// Wide enough for a stretch zone on each side of the tail: PW ≥ PH + 2 × (TAIL_HALF + 1) + 2 × (zone ≥ 6 px).
const PW = 54; // pill width before stretching (also the narrowest pin)
const PH = 26; // pill height
const TAIL = 6; // tail height below the pill
const TAIL_HALF = 6; // half of the tail's base width
const PAD = 4; // room for the shadow
const W = PW + 2 * PAD;
const H = PAD + PH + TAIL + PAD;
const CX = W / 2;
/** From the bottom of the text box (content) to the tip of the tail: the symbol is lifted by this much (px). */
export const PIN_TIP_OFFSET_PX = TAIL + 4;

export interface PinImage {
  data: ImageData;
  options: { pixelRatio: number; stretchX: Array<[number, number]>; stretchY: Array<[number, number]>; content: [number, number, number, number] };
}

/** Pill + tail path, grown (negative inset) or shrunk (positive inset) by `inset` px. */
function callout(ctx: CanvasRenderingContext2D, inset: number) {
  const x = PAD + inset;
  const y = PAD + inset;
  const w = PW - 2 * inset;
  const h = PH - 2 * inset;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, h / 2);
  const base = PAD + PH - inset - 0.5;
  ctx.moveTo(CX - TAIL_HALF + inset * 0.6, base);
  ctx.lineTo(CX, PAD + PH + TAIL - inset * 1.6);
  ctx.lineTo(CX + TAIL_HALF - inset * 0.6, base);
  ctx.closePath();
}

/** Stretch zones either side of the tail (logical px); both must have positive width, or MapLibre drops the image. */
export const PIN_STRETCH_X: Array<[number, number]> = [
  [PAD + PH / 2, CX - TAIL_HALF - 1],
  [CX + TAIL_HALF + 1, W - PAD - PH / 2],
];

/** Draws one pin image, or null when `id` is not one of ours. */
export function makePinImage(id: string): PinImage | null {
  const m = /^aqar-pin-(sale|rent|exchange)-(plain|active)$/.exec(id);
  if (!m) return null;
  const type = m[1] as ListingType;
  const variant = m[2] as PinVariant;
  const pr = Math.min(3, Math.max(1, Math.round(window.devicePixelRatio || 1)));
  const canvas = document.createElement("canvas");
  canvas.width = W * pr;
  canvas.height = H * pr;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.scale(pr, pr);

  // Outline (2 px) with a soft shadow; stronger for the hovered/selected pin. Amber (exchange) pins take an ink
  // outline, so amber never meets the basemap or white without an edge (SPEC §14).
  ctx.save();
  ctx.shadowColor = variant === "active" ? "rgba(16, 32, 43, 0.38)" : "rgba(16, 32, 43, 0.25)";
  ctx.shadowBlur = variant === "active" ? 5 : 3;
  ctx.shadowOffsetY = 1;
  callout(ctx, 0);
  ctx.fillStyle = token(type === "exchange" ? "--color-ink" : "--color-pin-outline");
  ctx.fill();
  ctx.restore();
  // The coloured callout inside the outline.
  callout(ctx, 2);
  ctx.fillStyle = token(TYPE_TOKENS[type]);
  ctx.fill();

  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const px = (v: number) => v * pr;
  return {
    data,
    options: {
      pixelRatio: pr,
      // Two equal stretch zones either side of the tail keep it centred.
      stretchX: PIN_STRETCH_X.map(([a, b]) => [px(a), px(b)] as [number, number]),
      stretchY: [[px(PAD + PH / 2 - 1), px(PAD + PH / 2 + 1)]],
      content: [px(PAD + 8), px(PAD + 4), px(W - PAD - 8), px(PAD + PH - 4)],
    },
  };
}

// ── Building pins (SPEC §4.3, §5.4): one pin for 2+ matching units ─────────────────────────────────

export type BuildingStyle = ListingType | "neutral";
export const BUILDING_PREFIX = "aqar-building-";
export const buildingImageId = (style: BuildingStyle, variant: PinVariant) => `${BUILDING_PREFIX}${style}-${variant}`;
/** Image expression for the buildings layer (`style` and the variant suffix). */
export const BUILDING_IMAGE_EXPRESSION = ["concat", BUILDING_PREFIX, ["get", "style"], "-plain"] as const;

const BH = 30; // pill height (taller than a price pin)
const BGLYPH = 22; // room for the building glyph at the start of the pill
const BW = BGLYPH + 48 + 2 * PAD;
const BH_TOTAL = PAD + BH + TAIL + PAD;
const BCX = BW / 2;

/** Pill + tail for a building pin, grown or shrunk by `inset` px. */
function buildingCallout(ctx: CanvasRenderingContext2D, inset: number) {
  const x = PAD + inset;
  const y = PAD + inset;
  ctx.beginPath();
  ctx.roundRect(x, y, BW - 2 * PAD - 2 * inset, BH - 2 * inset, 10);
  const base = PAD + BH - inset - 0.5;
  ctx.moveTo(BCX - TAIL_HALF + inset * 0.6, base);
  ctx.lineTo(BCX, PAD + BH + TAIL - inset * 1.6);
  ctx.lineTo(BCX + TAIL_HALF - inset * 0.6, base);
  ctx.closePath();
}

/**
 * Draws a building pin: a rounded box with a building glyph and room for the label. The fill is the listing type's
 * colour when every matching unit shares one type, else neutral (card fill, ink outline): the shape, the glyph
 * and the label carry the meaning, not the colour (SPEC §14.5). Null when `id` is not a building image.
 */
export function makeBuildingImage(id: string): PinImage | null {
  const m = /^aqar-building-(sale|rent|exchange|neutral)-(plain|active)$/.exec(id);
  if (!m) return null;
  const style = m[1] as BuildingStyle;
  const active = m[2] === "active";
  const pr = Math.min(3, Math.max(1, Math.round(window.devicePixelRatio || 1)));
  const canvas = document.createElement("canvas");
  canvas.width = BW * pr;
  canvas.height = BH_TOTAL * pr;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.scale(pr, pr);
  const neutral = style === "neutral";
  ctx.save();
  ctx.shadowColor = active ? "rgba(16, 32, 43, 0.38)" : "rgba(16, 32, 43, 0.25)";
  ctx.shadowBlur = active ? 5 : 3;
  ctx.shadowOffsetY = 1;
  buildingCallout(ctx, 0);
  ctx.fillStyle = token(neutral || style === "exchange" ? "--color-ink" : "--color-pin-outline");
  ctx.fill();
  ctx.restore();
  buildingCallout(ctx, 2);
  ctx.fillStyle = token(neutral ? "--color-card" : TYPE_TOKENS[style as ListingType]);
  ctx.fill();
  // The glyph: a two-tower building with windows, in the label colour.
  const ink = token(neutral ? "--color-foreground" : style === "exchange" ? "--color-on-accent" : style === "rent" ? "--color-on-secondary" : "--color-on-primary");
  const gx = PAD + 7;
  const gy = PAD + 7;
  ctx.fillStyle = ink;
  ctx.fillRect(gx, gy, 8, 16);
  ctx.fillRect(gx + 9, gy + 6, 5, 10);
  ctx.fillStyle = token(neutral ? "--color-card" : TYPE_TOKENS[style as ListingType]);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 2; c++) ctx.fillRect(gx + 1.5 + c * 3.2, gy + 2 + r * 4.5, 1.8, 2.2);

  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const px = (v: number) => v * pr;
  return {
    data,
    options: {
      pixelRatio: pr,
      stretchX: [
        [px(PAD + BGLYPH + 2), px(BCX - TAIL_HALF - 1)],
        [px(BCX + TAIL_HALF + 1), px(BW - PAD - 10)],
      ],
      stretchY: [[px(PAD + BH / 2 - 1), px(PAD + BH / 2 + 1)]],
      content: [px(PAD + BGLYPH), px(PAD + 6), px(BW - PAD - 8), px(PAD + BH - 6)],
    },
  };
}

/** Label colour of a building pin by style (the `on-*` token of its fill; ink on neutral). */
export function buildingTextColor(): ExpressionSpecification {
  return [
    "match",
    ["get", "style"],
    "exchange",
    token("--color-on-accent"),
    "rent",
    token("--color-on-secondary"),
    "sale",
    token("--color-on-primary"),
    token("--color-foreground"),
  ];
}

/** Label colour per listing type: the `on-*` token of its fill (on-primary, on-secondary, on-accent). */
export function pinTextColor(): ExpressionSpecification {
  return ["match", ["get", "listing_type"], "exchange", token("--color-on-accent"), "rent", token("--color-on-secondary"), token("--color-on-primary")];
}

export function themeColor(
  name:
    | "--color-primary"
    | "--color-primary-hover"
    | "--color-primary-text"
    | "--color-foreground"
    | "--color-background"
    | "--color-surface"
    | "--color-muted"
    | "--color-on-primary"
    | "--color-accent"
    | "--color-sale"
    | "--color-map-water"
    | "--color-map-green"
    | "--color-cluster"
    | "--color-on-cluster",
): string {
  return token(name);
}
