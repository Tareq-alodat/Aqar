## UI-1c: the horizontal property card (2026-12-08)

- New horizontal card for every result: 150 px image, radius 16, price 21/700 in ink, one-line title, location, up to three facts and at most two footer badges; hover (`input-border`, `shadow-md`) and selected (1 px primary) states; one fixed size (170 px) for every listing; its skeleton (`PropertyCardSkeleton`). Used in the map list, the mobile sheet, the pin's mini card and the listing page's similar listings.
- The building card is the same card (same size and layout, stack layer kept); its badge shows only the unit count («3 شقق»), the price stays in the card body. Collapsed by default, opened only by the user.
- The desktop list pane is 468 px and one column; a page stays 20 cards.
- New card tokens: `--text-price`, `CARD_*` classes. Tests: `propertyCard.test.ts` (no ribbon/gold/glow/scale-up, same size classes, card-height maths), updated `buildingCard.test.ts` and e2e (170 px cards, 150 px images).
