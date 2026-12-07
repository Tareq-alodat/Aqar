## The building card is the same size as every other result card (2026-12-07)

- **Neutrality:** the building card in the results list was a double-width card; size is a form of prominence (SPEC §14.4). It now has the same grid cell, photo ratio, padding and text lines as a normal card.
- It is told apart by shape: a second outline layer behind it, offset toward the inline end (mirrors in `/ar` and `/en`), and a small badge "3 شقق · من 85K". Theme tokens only; the price stays ink.
- It is collapsed by default and after every list reload or filter change. The toggle opens the unit rows below the card and a second click closes them; only the toggle or a click on that building's pin opens it (the list scrolls to the card). State: `expandedGroupId` in `mapUiStore`.
- **Ranking, checked:** a building was already placed like a single listing, by its best unit under the chosen sort (under "newest", its most recently published matching unit), with no bonus for the number of units. A guard test in `search.db.test.ts` now keeps it so.
- Tests: `buildingCard.test.ts` (same size classes, user-triggered expansion), ranking guard, e2e check of the card size.
- SPEC §5.2 (building card rule) updated.
