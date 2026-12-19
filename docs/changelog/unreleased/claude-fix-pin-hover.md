## Map pins no longer flash when the mouse rests just outside one (2026-12-19)

- Resting the mouse just below a building's price pin could turn the pin's hover back on for a moment after it had cleared. MapLibre keeps an enlarged pin queryable for a few hundred milliseconds while it fades out, and the hover logic let that fading pin start a new hover.
- A hit on the layers that draw the active (enlarged) pin now counts only when it is the current hover or a pin the map draws enlarged right now (hovered or selected); a fading ghost is neither (`app/modules/search/components/hoverTarget.ts`, unit-tested). Hovering a pin, a building or a dot otherwise behaves as before: the enlarged pin keeps its hover while the mouse is on it, and a selected pin can still start one.
- Journey 10 (`e2e/10-pin-hover.spec.ts`), which failed on every run on main, passes unchanged.
