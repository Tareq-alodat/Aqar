## More markets: Egypt and Germany supported, test listings for Kuwait, Egypt and Germany (2026-12-15)

- **Egypt (`EG`, EGP, +20) and Germany (`DE`, EUR, +49)** are supported countries (`SITE_COUNTRIES`, migration `20261219000100_more_markets`), **inactive** like Saudi Arabia, Kuwait and the UAE. Activation still goes through the readiness checklist, so none can be switched on before 10b (commission rules).
- **Address settings** for Kuwait (governorate → area, street, avenue, building, apartment, PACI), Egypt (governorate → city) and Germany (state → city, postal code); new catalog level `state` (ولاية / State) with its map and back-office labels ("All states", "All areas").
- **Placeholder boundaries** in `data/boundaries/{KW,EG,DE}/` from Natural Earth (public domain): 6 governorates and 47 curated areas in Kuwait, 27 governorates and 44 towns in Egypt, 16 states and 58 towns in Germany. Towns are circles sized by population, split between neighbours and clipped to their governorate/state. Built by `scripts/build-market-boundaries.ts`; imported as `source = generated` through a new `generated` manifest layer, so the boundary screen flags them for replacement by OSM before a launch.
- **Dev seed:** `SEED_MARKETS=KW,EG,DE npm run db:seed` adds 1,000 synthetic published listings per country, priced in the local currency per town tier, and switches those countries on in that database only (SPEC §17). Off by default: the normal seed, the tests and staging are unchanged.
- Legal settings: Germany lists its own required items (commercial register entry, § 34c GewO broker permit); time zones for the day headers (Cairo, Berlin).

### Known gaps
- No German UI language: Germany is shown in Arabic and English. A real German launch needs a German locale and `*_de` content, German legal details (Impressum, GDPR) and a review of the commission model against the German broker-fee rules.
- Natural Earth outlines are coarse (some coastal town centres fall just outside their area, and simplified neighbouring states overlap by a few hectares, reported as import warnings).
- Still fixed to Jordan: the office-area picker and licence grace days for agent registration, Amman time zones in some back-office dates, the DLS parcel identifier and the official statistics; the test listings use Jordanian demo phones.

## Staging: test markets Kuwait, Egypt and Germany in the demo seed (2026-12-16)

- `deploy/config/staging.env` sets `SEED_MARKETS=KW,EG,DE`, and `setup-server.sh` writes it into the server's environment, so a staging reseed adds 1,000 synthetic listings per country and switches those countries on in the staging database only (owner decision, 2026-12-16). Production has no `SEED_MARKETS` and never seeds.

## Hero photograph per country (2026-12-16)

- The discovery hero shows each market's own photograph: Kuwait, Egypt and Germany (`public/images/hero-{kw,eg,de}.webp`, the owner's images, same frame as Jordan's); Jordan and any other country keep the default. It changes with the header's country switch (`heroImageFor`, `DiscoveryHero.tsx`).
- Static files for now: there is no admin image upload yet. When the country settings get one (SPEC §0.1), these become the fallback.
