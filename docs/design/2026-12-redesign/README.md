# Aqarest redesign — approved design package (December 2026)

Approved by the owner on 2026-12-06: palette **Direction B “Petrol & Mist”**, the new **Aqarest logo**, and all screen designs.
Source: Claude Design project (private). This folder is the in-repo copy for developers.

## Contents
- `tokens-direction-b.css` — the approved light and dark token values, verbatim from the design. Reference only: implement in `app/app.css` with the `--aqar-*` prefix and the `.dark` class (the design files use unprefixed names and `[data-theme="dark"]`).
- `logo/` — the Aqarest mark as SVG: on light (`aqarest-mark.svg`), on the navy header (`aqarest-mark-on-navy.svg`), dark theme, one-colour ink and white, and the 16 px favicon variant (no dot, roof stroke 5).
- `screens/` — the design boards as HTML (open in a browser; they reference a `support.js` runtime that is not included, so some interactivity is missing, but layout and CSS are complete):
  - `Main.html` — palette assessment; `Directions.html` — the three directions (B approved); `System.html` — the design system; `Logo.html` — logo and usage rules.
  - Map desktop AR light/dark and EN light; Mobile AR light/dark; Listing AR light/dark; Login AR light/dark; Back office AR light/dark; Wizard AR light; Empty and Error states.
  - `canvas.json` — board titles and sizes.

## Design system (extracted text of System.html, sections 2–7)
2. Type scale
 IBM Plex Sans Arabic (Arabic and the default) and IBM Plex Sans (English), weights 400–700, self-hosted woff2. Western digits everywhere, always font-variant-numeric: tabular-nums on prices, counts and tables. Arabic gets about 8% more line-height than Latin.
 Token Size / line Weight Sample Use 
 display 32 / 40 700 شقة في دابوق 119,000 Hero headings, empty states 
 h1 28 / 38 700 شقة في دابوق 119,000 Page title (Arabic 28/40) 
 h2 20 / 28 600 شقة في دابوق 119,000 Section titles 
 h3 17 / 26 600 شقة في دابوق 119,000 Card titles, panel titles 
 price-lg 36 / 44 700 شقة في دابوق 119,000 Listing price (tabular) 
 price 21 / 28 700 شقة في دابوق 119,000 Card price (tabular) 
 body 15 / 24 400 شقة في دابوق 119,000 Default text. Arabic long text 16 / 28 
 small 13 / 20 400–500 شقة في دابوق 119,000 Meta, helper text, table cells 
 caption 12 / 16 500–600 شقة في دابوق 119,000 Badges, pin labels, axis. Never below 12 
 3. Spacing
 4px base. Component padding 12–16, card gap 10–12, section gap 20–24, page gutters 24 (16 on mobile).
 space-0 2px 
 space-1 4px 
 space-2 8px 
 space-3 12px 
 space-4 16px 
 space-5 20px 
 space-6 24px 
 space-7 32px 
 space-8 40px 
 space-9 48px 
 space-10 64px 
 4. Radii
 radius-xs · 6 tags, kbd, checkbox 
 radius-sm · 10 inputs, small buttons, table controls 
 radius-md · 12 buttons, inputs (default), image corners 
 radius-lg · 16 cards, panels, preview card 
 radius-xl · 22 bottom sheet, modals 
 radius-full · 999 chips, pills, sale pins 
 5. Shadows
 shadow-sm resting cards, fav button 
 shadow-md hover cards, map controls, preview 
 shadow-lg modal, popover, bottom sheet 
 6. Components
 Buttons
 Primary Outline Add listing Ghost Reject Small 36 Large 52 
 Heights 36 / 44 / 52; touch target never below 44 on mobile (use btn default).
 One primary per view. Accent is only “Add listing”.
 Hover: darken to -hover ; active: 1px press; focus: ring.
 Loading: replace label with a 16px spinner, keep width.
 Chips and segmented control
 Price 3+ beds All Sale Rent Exchange 
 Selected chips show a check and a tint, so they do not rely on colour alone.
 Chip border is decorative (text identifies it); inputs use input-border .
 Filter chips with a value show it in the label (“3+ beds”) and open a popover.
 Inputs
 Default Placeholder 
 Focused 110 m² 
 Error -5 
 Enter a positive number 
 46px tall, radius 12, 1.5px input-border (≥4.5:1).
 Focus: border ring plus 3px halo at 28%. Error: border error , icon and text message.
 Numeric fields: suffix unit, tabular figures, LTR digits inside RTL.
 Badges and status
 For sale For rent Exchange Visited by AQAR Within range High confidence Below range Medium confidence Above range Low confidence New In review Approved Returned 
 Type tag always has icon + label. Price indicator always has icon + text + 3-bar confidence glyph.
 Verified badge is identical for every reviewed listing, so it cannot read as a paid upgrade.
 Status uses a dot plus text; colours are never the only cue.
 Pins and clusters
 119K 
 119K 
 18K 
 85K 
 7 
 162 
 Default sale · selected sale · rent · exchange · clusters ( <10 : 36px, <50 : 44px, 50+ : 58px) 
 Sale: solid pill + home. Rent: card fill, 2px outline, 8px radius + key. Exchange: ink outline hexagon, amber fill + swap.
 Pin text is the compact price (119K). Selected: 1.15 scale, 4px ring halo, always on top. Visited pins fade to 72%.
 Clusters are neutral cluster discs with a two-step halo; they never take a type colour.
 Above zoom 15 switch clusters to pins; cap simultaneous labelled pins to about 40 and collapse the rest to dots.
 Property card
 For sale 
 119,000 JOD 
 3-bedroom apartment in Dabouq
 Dabouq, Amman 
 3 2 110 m² 
 Within range High confidence Visited 
 Horizontal, 150px image, 10px padding, radius 16. Price (21/700), one-line title, location, 3 facts, one footer row.
 Hover: border to input-border + shadow-md and the matching map pin pulses. Selected: 1px primary border.
 Max two badges in the footer. Never a coloured price, ribbon, or “featured” treatment.
 Skeleton and bottom sheet
 Skeleton uses the card layout with shimmer 1.4s linear; disabled under prefers-reduced-motion .
 Bottom sheet: radius 22 top, grab handle, three snaps: peek 96px (count + sort), half 352px (two cards), full (list only, map hidden). Spring 280ms, no overshoot above 4%.
 Sheet content scrolls only at full snap; at peek/half dragging the sheet moves the sheet.
 7. Improvements and guidance
 Spacing and density
 Two densities: comfortable (public, 10px card padding, 12 gaps) and compact (back office, 52px rows → 40px option).
 Public list pane 468px (was 540); cards go from vertical 2-up to horizontal 1-up, which doubles scanned items per screen.
 Filter bar is one 66px row; secondary filters move behind “More filters”.
 Typography
 Price is the largest number on a card, in foreground, 700. Colour is never used to emphasise it.
 Section titles 600, not 700, to keep weight for prices.
 Arabic: no letter-spacing, no italics, no uppercase; line-height 1.6.
 Icons
 lucide only, 1.75px stroke, 16 inline / 18 buttons / 24 nav. Icons always pair with text except map controls and close.
 Listing types have fixed glyphs: house, key, swap arrows. Directional icons mirror in RTL ( .mir ); phone, heart, search do not.
 No emoji and no filled-colour icons.
 Micro-interactions
 Hover card → pin lifts 8% and halo appears (and the reverse). 120ms ease-out.
 Pin select → card scrolls into view, pin scales 1.15 over 160ms.
 Skeletons for list and sheet; map shows a thin 2px progress line under the filter bar.
 Price indicator bar animates marker in once (400ms); no looping animation anywhere.
 All motion off under prefers-reduced-motion .
 Making the map page less crowded
 Clusters neutral, pins are small price pills; only the selected pin is large.
 Filter bar reduced to type, price, beds, category + “More filters”. Draw area and search-as-I-move merge into one centred pill.
 Legend is collapsed by default (shown expanded here to document the marks).
 Province dropdown becomes a breadcrumb; “no paid ranking” is one calm line, not a banner.
 Preview card replaces popups; only one floating card at a time.
 Neutrality and accessibility rules
 No gold borders, stars, ribbons, glows or larger cards for any listing.
 Listing types distinguishable by shape, icon and label, with colour as a third cue.
 Text ≥4.5:1, input borders and rings ≥3:1; amber is never text; map pins that use amber carry an ink outline.
 Full RTL by logical properties ( inline-start/end ); map geometry is never mirrored; digits stay Western.

## Logo rules (extracted text of Logo.html)
Aqarest — Logo 
 Aqarest · brand mark Logo for Aqarest
 One mark that is at once a map pin, a roof, the letter A and a data point. It is drawn only with geometry from the interface itself (pin, chevron, dot), so it sits naturally next to map pins and price indicators. Wordmark: Aqarest in IBM Plex Sans, with شركة الذكاء العقاري and Real Estate Intelligence beneath.
 Aqar est 
 شركة الذكاء العقاري
 Real Estate Intelligence
 Aqar est 
 شركة الذكاء العقاري
 Real Estate Intelligence
 Aqar est 
 شركة الذكاء العقاري
 Real Estate Intelligence
 Header and compact use
 Aqar est 
 شركة الذكاء العقاري
 Aqar est 
 شركة الذكاء العقاري
 The header version drops the English descriptor line; the Arabic company name stays. Below 28px mark height use the mark alone.
 Stacked (centred)
 Aqar est 
 شركة الذكاء العقاري
 Real Estate Intelligence
 Login, splash, print, social.
 App icon and favicon
 Mark only. 16px: drop the dot and thicken the roof stroke to 5.
 One colour
 For stamps, contracts, fax and single-colour print; the dot becomes the roof background.
 Colour
 Aqarest navy #154E75 Pin on light; header background. Same as the interface header. 
 Amber #F2A93B The data dot. Only ever the dot. 
 White #FFFFFF Roof stroke on navy; pin on navy header. 
 Ink #15202B Wordmark on light backgrounds. 
 Clearspace and minimum size
 Aqar est 
 شركة الذكاء العقاري
 Real Estate Intelligence
 Clearspace on every side: the height of the “A” in the wordmark (about 0.4 × mark height).
 Minimum: mark 24px, full lockup 140px wide on screen, 28mm in print.
 Don't
 Recolour the pin to burgundy, red or gold; or the dot to anything but amber.
 Add gradients, shadows, glows or a “premium” gold edge, which the platform's neutrality rules forbid.
 Stretch, rotate, outline or set the wordmark in another typeface.
 Put the Arabic company line above or beside the wordmark; it always sits below, right-aligned in RTL contexts when used on its own.
 Place the navy pin on a mid-blue or teal background; use the white version.
 Why this mark
 The pin is the map (AQAR is map-first). The chevron is both a roof (real estate) and the capital A. The amber dot is the single data point (intelligence): the same dot logic as the price indicator marker on listing pages. Navy keeps continuity with the header; amber is already the platform's one accent. It stays neutral: flat, no ornament, no rank or premium cue.
