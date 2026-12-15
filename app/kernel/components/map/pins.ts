import type { ExpressionSpecification } from "maplibre-gl";
import type { ListingType } from "~/kernel/shared/constants";

/**
 * Map marker images (SPEC §14.3, UI-2), drawn on a canvas from the theme tokens (CSS variables from app.css):
 * - **sale** = a solid pill in `type-sale` with a house glyph;
 * - **rent** = an outlined box (card fill, 2 px `type-rent` outline, radius 8) with a key glyph;
 * - **exchange** = an amber hexagon with an `ink` outline and a swap glyph;
 * - **buildings** (SPEC §4.3) take their type's shape with a building glyph; mixed types are a neutral square-cornered
 *   box (card fill, `foreground` outline: ink in light, light in dark), its own shape so it never reads as rent.
 * MapLibre stretches the middle around the label (`icon-text-fit: both`); the glyph sits at the inline start
 * (one image per direction). The selected pin is the same image drawn 1.15× with a 4 px `ring` halo. Listing types
 * differ by shape, glyph and label, with colour as a third cue (SPEC §14.5); every listing of a type gets the same
 * marker (neutrality, SPEC §14.4).
 */

export type MarkerStyle = ListingType | "neutral";
export type PinVariant = "plain" | "active";
export type Dir = "ltr" | "rtl";

export const PIN_PREFIX = "aqar-pin-";
export const BUILDING_PREFIX = "aqar-building-";
export const DOT_PREFIX = "aqar-dot-";

export const pinImageId = (type: ListingType, variant: PinVariant, dir: Dir) => `${PIN_PREFIX}${type}-${variant}-${dir}`;
export const buildingImageId = (style: MarkerStyle, variant: PinVariant, dir: Dir) => `${BUILDING_PREFIX}${style}-${variant}-${dir}`;
export const dotImageId = (style: MarkerStyle) => `${DOT_PREFIX}${style}`;

/** Image expression of a listing pin layer (`listing_type`). */
export const pinImageExpression = (variant: PinVariant, dir: Dir): ExpressionSpecification => ["concat", PIN_PREFIX, ["get", "listing_type"], `-${variant}-${dir}`];
/** Image expression of a building pin layer (`style`, added on the client). */
export const buildingImageExpression = (variant: PinVariant, dir: Dir): ExpressionSpecification => ["concat", BUILDING_PREFIX, ["get", "style"], `-${variant}-${dir}`];
/** Image expression of the dots layer: a building's style, else the listing type. */
export const DOT_IMAGE_EXPRESSION: ExpressionSpecification = ["concat", DOT_PREFIX, ["coalesce", ["get", "style"], ["get", "listing_type"]]];

/** The selected pin is drawn this much larger (SPEC §14.3). */
export const ACTIVE_SCALE = 1.15;
/** Pin label size (px); the selected pin's is ACTIVE_SCALE × this. */
export const PIN_TEXT_SIZE = 13;
/**
 * Pin labels never wrap (MapLibre `text-max-width`, in ems; its default of 10 wrapped "2 offices · from 600/yr").
 * A second line makes `icon-text-fit` stretch the image vertically, and its vertical stretch zone runs through
 * the glyph (the shapes have no straight vertical edge clear of their corners), so the glyph grew taller.
 * One line keeps every pin, and its glyph, the same height. The longest labels we make are about 30 characters.
 */
export const PIN_TEXT_MAX_WIDTH = 40;
/** Visited pins (opened in this browser) fade to this opacity (SPEC §14.3). */
export const SEEN_OPACITY = 0.72;

function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#888888";
}

// ── Geometry (logical px; drawn at devicePixelRatio) ──────────────────────────────────────────────────────

type Shape = "pill" | "box" | "square" | "hex";
/** Shape is the type cue (SPEC §5.2: shape, glyph and label carry the meaning, not colour), so every style has its own. */
export const SHAPE: Record<MarkerStyle, Shape> = { sale: "pill", rent: "box", exchange: "hex", neutral: "square" };

const H = 30; // shape height
const PAD = 7; // room for the 4 px halo and the shadow
const TAIL = 6; // tail height below the shape
const TH = 5; // half the tail's base
const ZONE = 4; // each stretch zone's width before stretching
const GLYPH = 15; // glyph size
const CONTENT_INSET_Y = 7; // label box inset from the shape's top and bottom
const BOX_RADIUS = 8;
/** The neutral (mixed building) box: square corners against rent's rounded ones. */
const SQUARE_RADIUS = 2;
const HEX_SLANT = 9;

/** Fixed (unstretched) widths at the glyph side and the other end, per shape: each holds that end's curve or slant. */
const SIDES: Record<Shape, { glyphInset: number; glyph: number; end: number }> = {
  pill: { glyphInset: 10, glyph: 10 + GLYPH + 5, end: H / 2 },
  box: { glyphInset: 9, glyph: 9 + GLYPH + 5, end: 10 },
  square: { glyphInset: 9, glyph: 9 + GLYPH + 5, end: 10 },
  hex: { glyphInset: 12, glyph: 12 + GLYPH + 5, end: 12 },
};

/** From the bottom of the label box to the tail's tip (px at scale 1): the symbol is lifted by this much. */
export const PIN_TIP_OFFSET_PX = CONTENT_INSET_Y + TAIL;

interface Layout {
  w: number;
  h: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** Tail centre = the label box's centre. */
  cx: number;
  contentX: [number, number];
  shape: Shape;
}

function layoutFor(shape: Shape, dir: Dir): Layout {
  const s = SIDES[shape];
  const w = PAD + s.glyph + 2 * (ZONE + TH + 1) + s.end + PAD;
  const left = dir === "ltr" ? s.glyph : s.end;
  const right = dir === "ltr" ? s.end : s.glyph;
  const x0 = PAD;
  const x1 = w - PAD;
  const contentX: [number, number] = [x0 + left, x1 - right];
  return { w, h: PAD + H + TAIL + PAD, x0, x1, y0: PAD, y1: PAD + H, cx: (contentX[0] + contentX[1]) / 2, contentX, shape };
}

/** Stretch zones either side of the tail (logical px): equal, so the tail stays under the label's centre. */
export function pinStretchX(shape: Shape = "pill", dir: Dir = "ltr"): Array<[number, number]> {
  const l = layoutFor(shape, dir);
  return [
    [l.contentX[0], l.cx - TH - 1],
    [l.cx + TH + 1, l.contentX[1]],
  ];
}

/** The shape and its tail as one closed contour, shrunk by `inset` px (for outlines drawn as two fills). */
function contour(ctx: CanvasRenderingContext2D, l: Layout, inset: number) {
  const x0 = l.x0 + inset;
  const x1 = l.x1 - inset;
  const y0 = l.y0 + inset;
  const y1 = l.y1 - inset;
  const tip = l.y1 + TAIL - inset * 1.6;
  const th = Math.max(1, TH - inset * 0.6);
  ctx.beginPath();
  if (l.shape === "hex") {
    const s = HEX_SLANT - inset * 0.4;
    const mid = (y0 + y1) / 2;
    ctx.moveTo(x0 + s, y0);
    ctx.lineTo(x1 - s, y0);
    ctx.lineTo(x1, mid);
    ctx.lineTo(x1 - s, y1);
    ctx.lineTo(l.cx + th, y1);
    ctx.lineTo(l.cx, tip);
    ctx.lineTo(l.cx - th, y1);
    ctx.lineTo(x0 + s, y1);
    ctx.lineTo(x0, mid);
  } else {
    const r = Math.max(1, (l.shape === "pill" ? H / 2 : l.shape === "square" ? SQUARE_RADIUS : BOX_RADIUS) - inset);
    ctx.moveTo(x0 + r, y0);
    ctx.lineTo(x1 - r, y0);
    ctx.arcTo(x1, y0, x1, y0 + r, r);
    ctx.lineTo(x1, y1 - r);
    ctx.arcTo(x1, y1, x1 - r, y1, r);
    ctx.lineTo(l.cx + th, y1);
    ctx.lineTo(l.cx, tip);
    ctx.lineTo(l.cx - th, y1);
    ctx.lineTo(x0 + r, y1);
    ctx.arcTo(x0, y1, x0, y1 - r, r);
    ctx.lineTo(x0, y0 + r);
    ctx.arcTo(x0, y0, x0 + r, y0, r);
  }
  ctx.closePath();
}

// lucide-react (ISC) icon paths on its 24 px grid: House, KeyRound, Repeat (the listing-type glyphs used on cards)
// and Building2 (buildings). Kept as strings so the canvas can draw them without React.
const GLYPHS: Record<"house" | "key" | "swap" | "building", { paths: string[]; dots?: Array<[number, number, number]> }> = {
  house: { paths: ["M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8", "M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"] },
  key: {
    paths: [
      "M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z",
    ],
    dots: [[16.5, 7.5, 1]],
  },
  swap: { paths: ["m17 2 4 4-4 4", "M3 11v-1a4 4 0 0 1 4-4h14", "m7 22-4-4 4-4", "M21 13v1a4 4 0 0 1-4 4H3"] },
  building: { paths: ["M10 12h4", "M10 8h4", "M14 21v-3a2 2 0 0 0-4 0v3", "M6 10H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-2", "M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16"] },
};
const TYPE_GLYPH: Record<ListingType, keyof typeof GLYPHS> = { sale: "house", rent: "key", exchange: "swap" };

function drawGlyph(ctx: CanvasRenderingContext2D, name: keyof typeof GLYPHS, x: number, y: number, color: string) {
  const g = GLYPHS[name];
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(GLYPH / 24, GLYPH / 24);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.25;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const d of g.paths) ctx.stroke(new Path2D(d));
  for (const [cx, cy, r] of g.dots ?? []) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** Fill, outline and glyph colours per style (tokens). Prices are never coloured: the label is ink or `on-*`. */
function colours(style: MarkerStyle): { outline: string | null; fill: string; glyph: string } {
  switch (style) {
    case "sale":
      return { outline: null, fill: token("--color-sale"), glyph: token("--color-on-primary") };
    case "rent":
      return { outline: token("--color-rent"), fill: token("--color-card"), glyph: token("--color-rent") };
    case "exchange":
      return { outline: token("--color-ink"), fill: token("--color-exchange"), glyph: token("--color-on-accent") };
    default:
      // `foreground`, not `ink`: ink is near-black in both themes, so on the dark card the outline vanished.
      return { outline: token("--color-foreground"), fill: token("--color-card"), glyph: token("--color-foreground") };
  }
}

export interface PinImage {
  data: ImageData;
  options: {
    pixelRatio: number;
    stretchX?: Array<[number, number]>;
    stretchY?: Array<[number, number]>;
    content?: [number, number, number, number];
  };
}

const devicePr = () => Math.min(3, Math.max(1, Math.round(window.devicePixelRatio || 1)));

function drawMarker(style: MarkerStyle, glyph: keyof typeof GLYPHS, active: boolean, dir: Dir): PinImage | null {
  const shape = SHAPE[style];
  const l = layoutFor(shape, dir);
  const pr = devicePr();
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(l.w * pr);
  canvas.height = Math.ceil(l.h * pr);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.scale(pr, pr);
  const c = colours(style);

  // Selected: a 4 px ring halo (32 %) around the shape (SPEC §14.3).
  if (active) {
    ctx.save();
    ctx.globalAlpha = 0.32;
    ctx.strokeStyle = token("--color-ring");
    ctx.lineWidth = 8;
    ctx.lineJoin = "round";
    contour(ctx, l, 0);
    ctx.stroke();
    ctx.restore();
  }
  // The shape with a soft drop shadow; an outlined style is two fills (outline, then the inside 2 px in).
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.28)";
  ctx.shadowBlur = 3;
  ctx.shadowOffsetY = 2;
  contour(ctx, l, 0);
  ctx.fillStyle = c.outline ?? c.fill;
  ctx.fill();
  ctx.restore();
  if (c.outline) {
    contour(ctx, l, 2);
    ctx.fillStyle = c.fill;
    ctx.fill();
  }
  const s = SIDES[shape];
  const gx = dir === "ltr" ? l.x0 + s.glyphInset : l.x1 - s.glyphInset - GLYPH;
  drawGlyph(ctx, glyph, gx, l.y0 + (H - GLYPH) / 2, c.glyph);

  const px = (v: number) => v * pr;
  return {
    data: ctx.getImageData(0, 0, canvas.width, canvas.height),
    options: {
      // The selected pin is the same image shown 1.15× larger (a lower pixel ratio): shape, glyph and tail scale together.
      pixelRatio: active ? pr / ACTIVE_SCALE : pr,
      stretchX: pinStretchX(shape, dir).map(([a, b]) => [px(a), px(b)] as [number, number]),
      stretchY: [[px(l.y0 + H / 2 - 1), px(l.y0 + H / 2 + 1)]],
      content: [px(l.contentX[0]), px(l.y0 + CONTENT_INSET_Y), px(l.contentX[1]), px(l.y1 - CONTENT_INSET_Y)],
    },
  };
}

/** Draws a listing pin image, or null when `id` is not one. */
export function makePinImage(id: string): PinImage | null {
  const m = /^aqar-pin-(sale|rent|exchange)-(plain|active)-(ltr|rtl)$/.exec(id);
  if (!m) return null;
  const type = m[1] as ListingType;
  return drawMarker(type, TYPE_GLYPH[type], m[2] === "active", m[3] as Dir);
}

/**
 * Draws a building pin image (2+ matching units, SPEC §4.3): its listing type's shape when every matching unit
 * shares one type, else the neutral square-cornered box (card fill, foreground outline), always with the building glyph. Null when `id`
 * is not one.
 */
export function makeBuildingImage(id: string): PinImage | null {
  const m = /^aqar-building-(sale|rent|exchange|neutral)-(plain|active)-(ltr|rtl)$/.exec(id);
  if (!m) return null;
  return drawMarker(m[1] as MarkerStyle, "building", m[2] === "active", m[3] as Dir);
}

// ── Dots (SPEC §5.7): same size and shape for every listing of a type, no label ─────────────────────────

const DOT = 14;
const DOT_PAD = 3;
/** The light ring around every dot (`pin-outline`) that separates it from the basemap and its neighbours. */
const DOT_RING = 1.5;
/**
 * The outline width on the outlined styles: the rent and neutral boxes' outline is their colour cue, so it is thick;
 * the exchange hexagon keeps a 1.75 px ink edge around the amber fill.
 */
const DOT_EDGE: Record<MarkerStyle, number> = { sale: 0, rent: 2.5, neutral: 2.5, exchange: 1.75 };

/**
 * Draws a dot image, or null when `id` is not one: the type's shape cue at dot size (circle, box, hexagon) in the
 * pin's colours, as nested fills so the colour carries at a glance: a light `pin-outline` ring, then the sale fill, or
 * the type's thick outline around its pin fill (rent: card box, rent edge; exchange: amber hexagon, ink edge). The
 * same image for every listing of a style (SPEC §14.4).
 */
export function makeDotImage(id: string): PinImage | null {
  const m = /^aqar-dot-(sale|rent|exchange|neutral)$/.exec(id);
  if (!m) return null;
  const style = m[1] as MarkerStyle;
  const pr = devicePr();
  const size = DOT + 2 * DOT_PAD;
  const canvas = document.createElement("canvas");
  canvas.width = size * pr;
  canvas.height = size * pr;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.scale(pr, pr);
  const c = colours(style);
  const path = (inset: number) => {
    const x0 = DOT_PAD + inset;
    const x1 = DOT_PAD + DOT - inset;
    const mid = DOT_PAD + DOT / 2;
    ctx.beginPath();
    if (style === "sale") ctx.arc(mid, mid, DOT / 2 - inset, 0, Math.PI * 2);
    else if (style === "exchange") {
      // A hexagon as wide as the box and nearly as tall, so it weighs as much as the circle and the box.
      const s = 3.5 - inset * 0.45;
      const v = Math.max(0, 0.5 - inset * 0.1);
      ctx.moveTo(x0 + s, x0 + v);
      ctx.lineTo(x1 - s, x0 + v);
      ctx.lineTo(x1, mid);
      ctx.lineTo(x1 - s, x1 - v);
      ctx.lineTo(x0 + s, x1 - v);
      ctx.lineTo(x0, mid);
    } else ctx.roundRect(x0, x0, DOT - 2 * inset, DOT - 2 * inset, style === "neutral" ? 0.5 : Math.max(1, 3.5 - inset * 0.6));
    ctx.closePath();
  };
  // The ring, with a short crisp shadow so the dot sits on the map rather than in it.
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.35)";
  ctx.shadowBlur = 1.5;
  ctx.shadowOffsetY = 1;
  path(0);
  ctx.fillStyle = token("--color-pin-outline");
  ctx.fill();
  ctx.restore();
  // Sale is a solid fill (as its pin); the outlined styles draw their outline, then their fill inside it.
  path(DOT_RING);
  ctx.fillStyle = c.outline ?? c.fill;
  ctx.fill();
  if (c.outline) {
    path(DOT_RING + DOT_EDGE[style]);
    ctx.fillStyle = c.fill;
    ctx.fill();
  }
  return { data: ctx.getImageData(0, 0, canvas.width, canvas.height), options: { pixelRatio: pr } };
}

/** Any of our marker images (the map's missing-image resolver), or null. */
export const makeMarkerImage = (id: string): PinImage | null => makePinImage(id) ?? makeBuildingImage(id) ?? makeDotImage(id);

// ── Label colours ────────────────────────────────────────────────────────────────────────────────────────

/** Pin label colour per listing type: on the solid fills their `on-*` token; on the rent box ink (prices are ink). */
export function pinTextColor(): ExpressionSpecification {
  return ["match", ["get", "listing_type"], "exchange", token("--color-on-accent"), "rent", token("--color-foreground"), token("--color-on-primary")];
}

/** Building pin label colour by style: `on-primary` on sale, `on-accent` on exchange, ink on the rent and neutral boxes. */
export function buildingTextColor(): ExpressionSpecification {
  return ["match", ["get", "style"], "exchange", token("--color-on-accent"), "sale", token("--color-on-primary"), token("--color-foreground")];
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
    | "--color-map-land"
    | "--color-map-water"
    | "--color-map-green"
    | "--color-cluster"
    | "--color-on-cluster",
): string {
  return token(name);
}
