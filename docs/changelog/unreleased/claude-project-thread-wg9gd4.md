## Map — "Re-center" for a drawn area (2026-12-13)

- Draw to search (SPEC §5.2): a "Re-center" button beside "Clear area" fits the map back to the drawn polygon's bounds without clearing it, after panning or zooming away. Both show only while a polygon is active (desktop pill, phone tools menu and the phone prompt row).
- Uses the same fit as area jumps (`fitTo`, padding 48, max zoom 15); client camera only: no API call and no URL schema change (the view parameters update as on any map move).
- i18n `map.recenterArea` (ar «إعادة التوسيط», en "Re-center"); `ringBBox` helper with a unit test; e2e journey `09-draw-area` draws a polygon, moves away, re-centers and clears, and opens a shared link with a drawn area in Arabic.
