import type { PropertyType } from "../../app/modules/listings/shared";

/**
 * Colourful placeholder "photos" for the development seed (design v2): a soft
 * gradient in the look's colour with a simple flat illustration (one of five looks per property type). Generated
 * locally as SVG — nothing is downloaded. Dev data only; these hex values are
 * image content, not UI colours (UI colours come from the theme tokens).
 */

interface Palette {
  /** Sky gradient, top → bottom. */
  sky: [string, string];
  /** Main building/feature colour and its darker shade. */
  main: string;
  shade: string;
  /** Ground. */
  ground: string;
}

/** Five drawings; every property type uses the nearest one. */
type Look = "apartment" | "house" | "villa" | "land" | "shop";
const LOOK: Record<PropertyType, Look> = {
  apartment: "apartment",
  hotel_apartment: "apartment",
  room: "apartment",
  residential_building: "apartment",
  commercial_building: "apartment",
  mixed_use_building: "apartment",
  hotel: "apartment",
  office: "apartment",
  clinic: "apartment",
  house: "house",
  townhouse: "house",
  farm: "house",
  villa: "villa",
  chalet: "villa",
  land: "land",
  shop: "shop",
  showroom: "shop",
  warehouse: "shop",
  factory: "shop",
};

// Direction B (SPEC §14; docs/design/2026-12-redesign): navy and indigo, sand, sage, amber, petrol.
const PALETTES: Record<Look, Palette[]> = {
  apartment: [
    { sky: ["#dce9ee", "#f4f8fa"], main: "#154e75", shade: "#0d3a58", ground: "#cce2ec" },
    { sky: ["#e7ecfb", "#f5f7fd"], main: "#3556c7", shade: "#2644a3", ground: "#d9e1f6" },
  ],
  house: [
    { sky: ["#eadfd2", "#faf5ee"], main: "#c2a98e", shade: "#8f7558", ground: "#e5d9c9" },
    { sky: ["#f2e7da", "#fbf7f1"], main: "#b0906f", shade: "#7d644a", ground: "#e8ddcf" },
  ],
  villa: [
    { sky: ["#dde6da", "#f4f8f2"], main: "#1f7a52", shade: "#165c3d", ground: "#ddeadb" },
    { sky: ["#e1f2ea", "#f3faf6"], main: "#6f9a74", shade: "#4f7554", ground: "#e3eee0" },
  ],
  land: [
    { sky: ["#fcefd4", "#fef8ea"], main: "#e39a28", shade: "#a86f12", ground: "#f1dcb0" },
    { sky: ["#f7ead0", "#fcf6ea"], main: "#c9a36a", shade: "#8d6f3f", ground: "#eadcbf" },
  ],
  shop: [
    { sky: ["#dff0f2", "#f2f9fa"], main: "#0b6a7a", shade: "#08525f", ground: "#cfe3e6" },
    { sky: ["#e2ecef", "#f5f9fa"], main: "#4e5a65", shade: "#36414a", ground: "#dde3e6" },
  ],
};

function illustration(look: Look, p: Palette): string {
  switch (look) {
    case "apartment": {
      const windows: string[] = [];
      for (let row = 0; row < 5; row++) for (let col = 0; col < 4; col++) windows.push(`<rect x="${468 + col * 70}" y="${250 + row * 70}" width="38" height="44" rx="4" fill="#fff" opacity="0.85"/>`);
      return `<rect x="440" y="210" width="300" height="420" rx="10" fill="${p.main}"/>
<rect x="740" y="300" width="160" height="330" rx="10" fill="${p.shade}"/>
${windows.join("")}
<rect x="775" y="340" width="34" height="40" rx="4" fill="#fff" opacity="0.7"/><rect x="835" y="340" width="34" height="40" rx="4" fill="#fff" opacity="0.7"/>
<rect x="775" y="420" width="34" height="40" rx="4" fill="#fff" opacity="0.7"/><rect x="835" y="420" width="34" height="40" rx="4" fill="#fff" opacity="0.7"/>
<rect x="560" y="560" width="60" height="70" rx="6" fill="${p.shade}"/>`;
    }
    case "house":
      return `<polygon points="600,250 400,420 800,420" fill="${p.shade}"/>
<rect x="440" y="410" width="320" height="220" rx="8" fill="${p.main}"/>
<rect x="570" y="500" width="60" height="130" rx="6" fill="${p.shade}"/>
<rect x="475" y="460" width="60" height="55" rx="5" fill="#fff" opacity="0.85"/><rect x="665" y="460" width="60" height="55" rx="5" fill="#fff" opacity="0.85"/>
<rect x="700" y="290" width="36" height="80" fill="${p.shade}"/>`;
    case "villa":
      return `<rect x="330" y="380" width="380" height="250" rx="8" fill="${p.main}"/>
<rect x="420" y="300" width="230" height="90" rx="8" fill="${p.shade}"/>
<rect x="360" y="420" width="70" height="60" rx="5" fill="#fff" opacity="0.85"/><rect x="460" y="420" width="70" height="60" rx="5" fill="#fff" opacity="0.85"/><rect x="600" y="420" width="70" height="60" rx="5" fill="#fff" opacity="0.85"/>
<rect x="450" y="325" width="60" height="40" rx="4" fill="#fff" opacity="0.8"/><rect x="560" y="325" width="60" height="40" rx="4" fill="#fff" opacity="0.8"/>
<rect x="545" y="520" width="60" height="110" rx="6" fill="${p.shade}"/>
<rect x="730" y="590" width="200" height="40" rx="18" fill="#cce2ec"/>
<circle cx="830" cy="430" r="70" fill="${p.shade}" opacity="0.9"/><rect x="822" y="480" width="16" height="150" fill="#7d644a"/>`;
    case "land":
      return `<path d="M0 560 Q 250 440 520 540 T 1200 500 V 800 H 0 Z" fill="${p.main}" opacity="0.55"/>
<path d="M0 620 Q 300 540 640 610 T 1200 600 V 800 H 0 Z" fill="${p.main}"/>
<polygon points="430,560 800,540 860,660 380,680" fill="none" stroke="${p.shade}" stroke-width="8" stroke-dasharray="22 14" stroke-linejoin="round"/>
<line x1="600" y1="470" x2="600" y2="560" stroke="${p.shade}" stroke-width="8"/><polygon points="600,470 660,490 600,510" fill="#fff"/>`;
    case "shop":
      return `<rect x="380" y="300" width="440" height="330" rx="8" fill="${p.main}"/>
<path d="M370 300 H 830 V 360 Q 807 390 784 360 Q 761 390 738 360 Q 715 390 692 360 Q 669 390 646 360 Q 623 390 600 360 Q 577 390 554 360 Q 531 390 508 360 Q 485 390 462 360 Q 439 390 416 360 Q 393 390 370 360 Z" fill="#fff" opacity="0.9"/>
<rect x="420" y="420" width="220" height="150" rx="6" fill="#fff" opacity="0.8"/>
<rect x="680" y="430" width="100" height="200" rx="6" fill="${p.shade}"/>
<rect x="430" y="250" width="340" height="44" rx="8" fill="${p.shade}"/>`;
  }
}

/** One placeholder photo (1200 × 800 SVG). `n` varies the palette and the sun's position. */
export function placeholderSvg(propertyType: PropertyType, n: number, label: string): string {
  const look = LOOK[propertyType];
  const options = PALETTES[look];
  const p = options[n % options.length]!;
  const sunX = 180 + ((n * 173) % 840);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800">
<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${p.sky[0]}"/><stop offset="1" stop-color="${p.sky[1]}"/></linearGradient></defs>
<rect width="1200" height="800" fill="url(#sky)"/>
<circle cx="${sunX}" cy="150" r="60" fill="#fff" opacity="0.7"/>
<ellipse cx="${(sunX + 420) % 1200}" cy="200" rx="110" ry="34" fill="#fff" opacity="0.6"/>
<rect y="630" width="1200" height="170" fill="${p.ground}"/>
${illustration(look, p)}
<text x="600" y="740" font-family="sans-serif" font-size="34" fill="${p.shade}" opacity="0.75" text-anchor="middle">${label}</text>
</svg>`;
}
