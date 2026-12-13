## Map — price pins from zoom 13, bolder dots (2026-12-13)

- Price pins now start at zoom 13 (neighbourhood view) instead of 15 (`LABEL_ZOOM` in `app/modules/search/components/pinLabels.ts`); still at most 40, nearest the centre of the view first (position only, SPEC §14.4).
- The map still clusters up to zoom 14, so below zoom 15 only points drawn on their own take a pin: the map reads which points its clustered tiles draw alone (`querySourceFeatures`) and relabels once they load. Without this, at zoom 13 most of the 40 slots went to listings hidden inside clusters (3–5 pins shown in seed data and dense synthetic data). `CLUSTER_MAX_ZOOM` is shared by the source and the label rule.
- Plain dots are bolder (`makeDotImage` in `app/kernel/components/map/pins.ts`): 14 px instead of 12, a light `pin-outline` ring on every type (it also makes the neutral building dot visible in the dark theme), a thick rent/neutral outline, the exchange hexagon nearly fills its box with a 1.75 px ink edge so it reads amber, and a shorter, crisper shadow. Same shapes and tokens, one image per type; the 44 px touch target is unchanged.
- SPEC §5.7 and §14.3 updated to zoom 13.
