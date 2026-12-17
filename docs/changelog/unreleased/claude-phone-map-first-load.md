## Map first load on phones, map height under the staging strip (2026-12-16)

- **Pins sooner:** the map asks for its first pins as soon as it exists, in parallel with the basemap, instead of after
  the style and the first basemap tiles have loaded ("load"); they are drawn once the style is in.
- **Loading overlay until the pins are on the map:** the overlay used to go when the first pins answer arrived, even
  if the map could not draw it yet (slow basemap on a phone network), so the map showed only borders and no indicator.
  It now stays until MapLibre has drawn that answer, then goes.
- **Staging:** the map and list height subtract the demo strip, so at 1024×768 the map ends on the first screen
  (it was 360–776 px in a 768 px window).
- e2e `13-map-first-load`: phone 375×812 with a slowed basemap (overlay never gone before pins are drawn), and the map's
  bottom edge at 1024×768 with and without the strip.
