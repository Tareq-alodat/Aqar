# Aqar Intelligence — formula sheet v7

The reference implementation is `server/modules/intelligence/reference/` (pure TypeScript, no database, no I/O) with hand-computed tests. SPEC §40 holds the rules; this file is the formulas and the change log. **Every constant below is the v7 default of a per-country versioned setting** (`intelligence_params`: key, country, value, version, effective from), never a constant in production code.

## 0. General

- A missing attribute value is **`v = min(0.5, m)`** with reason code `missing`, where `m` is the median of that criterion's value over the candidate set of the same search; `v = 0.5` where there is no candidate set (a single report, OpportunityScore parts). It is never dropped and renormalised. A criterion is dropped only when the user has no request for it. (**v7.1**, §13: plain 0.5 rewarded leaving out a weak attribute.)
- Prices are averaged, blended and compared in **log space**. Rent is compared monthly.
- `clamp(x, lo, hi)`, `σ(x) = 1/(1+e^−x)`, `Φ` = the standard normal CDF, `Φ⁻¹(0.9) = 1.2816`.

## 1. MatchScore (`matchScore.ts`, `bestFit.ts`)

`MatchScore = 100 · Σ_{k∈K_u} w_k v_k / Σ_{k∈K_u} w_k` over five criteria: price, location, area, amenities, specs. **No** listing-quality, freshness, yield, lister, plan or commission term, ever.

**Price (v7.2, §14).** One function, symmetric around the user's price (rent: monthly), with tolerance τ:

```
v(r) = 1 − 0.25·(r/τ)²          r ≤ τ
v(r) = 0.75·(1 − (r − τ)/τ)     τ < r < 2τ
v(r) = 0                        r ≥ 2τ
```

| Input from the user | τ | r |
|---|---|---|
| One budget number B (profile or chat) | 0.15 | `\|P − B\| / B` |
| From–to range | 0.05 | 0 inside the range; otherwise the distance to the nearest edge divided by that edge |

Only "from" or only "to": the margin applies to the bound given; the open side has no penalty. A single budget is a soft target, not a filter; a from–to range accepts listings up to 5 % beyond each bound only where MatchScore orders the results (best fit and the "for you" page); manual sorts keep the range strict (SPEC §5.4). A card outside the range carries a label with its distance, e.g. "3 % above your range".

Single budget 100,000, price weight 0.28 with all five criteria requested:

| Listing price | r | v | Points lost out of 100 |
|---|---|---|---|
| 100,000 | 0 % | 1.00 | 0 |
| 95,000 or 105,000 | 5 % | 0.97 | 0.8 |
| 90,000 or 110,000 | 10 % | 0.89 | 3.1 |
| 85,000 or 115,000 | 15 % | 0.75 | 7 |
| 80,000 or 120,000 | 20 % | 0.50 | 14 |
| 70,000, 130,000 or 40,000 | 30 % or more | 0 | 28 |

Range 80,000 to 120,000:

| Listing price | r | v | Points lost out of 100 |
|---|---|---|---|
| 80,000 to 120,000 | 0 | 1.00 | 0 |
| 78,000 or 123,000 | 2.5 % | 0.94 | 1.75 |
| 76,000 or 126,000 | 5 % | 0.75 | 7 |
| 72,000 | 10 % | 0 | not shown |

Why the v7 formula goes: it treated the budget as a cap, so a 40,000 listing for a 100,000 budget lost only 2.1 points (the floor 0.85 left almost no penalty for far-cheaper listings), and its `max(0.85, …)` never bound (§11 point 9). The per-purpose δ values (0.05, 0.03, 0.05, 0.04) leave this function. Unchanged: a missing price (e.g. an exchange listing without an asking price) follows §0, `v = min(0.5, m)`; reasons and weaknesses; purpose priors; best-fit order and tie-break.

- **Learned budget ceiling (built with the visitor features of OR-6; until then `τ_up = τ`).** For a single budget B only (never a from–to range; a stated value always wins over an inferred one, SPEC §41.7), the distance **above** B uses `τ_up = τ·(1 − 0.5·κ)`, `κ = min(1, n/10)·max(0, (b − e)/n)`, and the distance below B keeps τ. Evidence: visits scored as in §2a to listings priced above B, same purpose, with the 30-day decay of §2; n = such visits, b = the shallow ones, e = the engaged ones; used only when n ≥ 5. The upper tolerance can be cut by half at most and never widens beyond τ; if the visitor later engages above B, e grows and the effect fades. Only with `behavioural_personalization` and only in that visitor's own labelled surfaces (the for-you page, "Best fit for me"), never in the default order (SPEC §40.3); the profile view shows and resets it; stored as the `budget_ceiling` entry of `visitor_features` with its confidence and `features_version`. Example: B = 100,000, 6 visits above B, 5 shallow, 1 neutral, 0 engaged → κ = min(1, 6/10)·(5 − 0)/6 = 0.5, `τ_up = 0.1125`; v at 105,000 / 110,000 / 115,000 / 120,000 = 0.95 / 0.80 / 0.50 / 0.17 (against 0.97 / 0.89 / 0.75 / 0.50 with τ = 0.15). The 5, 10 and the cut of one half are `intelligence_params` (`behavior`), per country.

**Location (v7.2).** One general rule over the active terms:

```
v_loc = Σ_j w_j·t_j / Σ_j w_j,    t ∈ {π, E, a, m}
```

| Term | Meaning | Weight w | Active |
|---|---|---|---|
| π | 1 in a preferred area, 0.5 in an adjacent area, 0 otherwise | 0.45 | the visitor named an area |
| E | `exp(−C/25)`, closeness to the visitor's anchors | 0.35 | the visitor named anchors |
| a | `A_area / max A`, the decayed signal sum per area (learned) | 0.20 | personal surfaces with consent only |
| m | market term (below) | 0.15 | residential and commercial purposes; not investment |

- **Adjacent** = sharing a boundary with a preferred area at the same administrative level; with several preferred areas π is 1 for any of them.
- `C = Σ ω_j T_j / Σ ω_j`, ω_j = 1 for every anchor: minutes to the anchors (work, school and so on). Until routing exists (12c), `T = 1.3 × straight-line distance at 30 km/h`, labelled an estimate.
- **Input combinations** of π, E and a (unchanged by the market term, which joins by the general rule):

| What the visitor stated | Default best-fit order | For-you page with consent |
|---|---|---|
| Area and anchors | (0.45π + 0.35E) / 0.80 | 0.45π + 0.35E + 0.20a |
| Area only | π | (0.45π + 0.20a) / 0.65 |
| Anchors only | E | (0.35E + 0.20a) / 0.55 |
| Neither | the criterion is dropped | dropped, unless `a` exists, then `a` alone |

- **`a` is behaviour-learned:** used only with `behavioural_personalization` and only in the visitor's own labelled surfaces; the default best-fit order never uses it and is computed from the stated request alone (SPEC §40.3). Where `a` is not available in a personal surface (a new visitor), the default column applies. This replaces the v7 "no anchors → divide by 0.65" rule.
- **Market term m** (map attributes per H3 cell from the nightly job, OSM and Overture: `market_index` = retail and market points of interest within 300 m; `in_market` = `market_index` above a per-country threshold, or commercial zoning from the survey data for land): family home and residential rent 0.4 inside a market, 1.0 outside; commercial 1.0 inside, 0.5 outside. A residential result inside a market shows "inside a retail market" as a weakness. Example, family home, π = 1, E = 0.8, default order: outside a market (0.45 + 0.28 + 0.15)/0.95 = 0.93; inside (0.45 + 0.28 + 0.06)/0.95 = 0.83, about 2.5 MatchScore points apart.
- Example (no market term), the visitor wants Abdoun and works in Shmeisani: A in Abdoun (π 1, 12 min, a 0.6) → 0.79 for-you, 0.83 default; B in Jabal Amman, adjacent (0.5, 6 min, 0.3) → 0.56, 0.63; C elsewhere (0, 40 min, 0.1) → 0.09, 0.09.
- Unchanged: 0.45 / 0.35 / 0.20, the 25-minute scale, the 1.3 factor and 30 km/h (until routed times, 12c), the reasons and weaknesses rule. The weight 0.15, the 300 m radius and the market threshold are `intelligence_params` (`or`), per country.

**Area (v7.2).** Area is fixed while price can be negotiated, so it scores 0 beyond 5 % in either direction:

```
r = |A − A_t| / A_t,    v_size = max(0, 1 − (r/0.05)²),    v_area = 0.70·v_size + 0.30·ρ_bed
```

- A single requested area: r is the deviation from it. A from–to range: r = 0 inside; outside, the distance to the nearest edge divided by that edge. Only "from" or only "to": the margin applies to the given bound; the open side has no penalty.
- `ρ_bed` = 1 if `b ≥ b_req`, 0.5 if `b = b_req − 1`, else 0, only when bedrooms is a **soft** preference; with a hard filter `v_area = v_size`. Land uses the land area.
- The margin applies in best fit and on the for-you page; manual sorts keep the range strict (SPEC §5.4). The v7 rule `0.70·min(1, A/A_t)` is removed: it let a much larger area score 1.
- Requested 150 m² (bedrooms met): 150 → v_size 1.00, v_area 1.00; 153 / 147 (2 %) → 0.84, 0.89; 154.5 / 145.5 (3 %) → 0.64, 0.75; 156 / 144 (4 %) → 0.36, 0.55; 157.5 / 142.5 (5 %) → 0, 0.30.
- The 5 % is an `intelligence_params` value (`or`), per country.

**Amenities (v7.2).** The nearest place of each chosen category; a category is either **near** (wanted close) or **away** (distance from its crowds and noise), never both (a switch beside each category that allows "away"):

```
v_near(d) = 1                                  d ≤ 0.3·τ
v_near(d) = exp(−(d − 0.3·τ)/(0.7·τ))          0.3·τ < d ≤ 3·τ
v_near(d) = 0                                  d > 3·τ
v_away(d) = min(1, d/r)
v_amen    = Σ_c (u_c/Σu)·v_c(d_c)
```

| Category | τ (m) | Score 1 up to (m) | Cut-off at 3τ (m) | "Away" allowed | r for "away" (m) |
|---|---|---|---|---|---|
| Transit | 400 | 120 | 1200 | yes | 100 |
| Supermarket, pharmacy | 500 | 150 | 1500 | no | |
| Mosque | 500 | 150 | 1500 | yes | 150 |
| School | 700 | 210 | 2100 | yes | 400 |
| Park | 800 | 240 | 2400 | no | |
| Hospital | 2500 | 750 | 7500 | yes | 300 |
| Main road (primary or trunk) | 300 | 90 | 900 | yes | 100 |

- u = 1 for every chosen category, 2 when the visitor marks it "very important". Learning never changes u, so the default order stays neutral (SPEC §40.3).
- Near: no place within 3τ in a well-covered area scores 0; in a poorly covered area 0.5 with the reason `missing`. Away: no place within r in a well-covered area scores 1; in a poorly covered area 0.5 `missing`.
- d is the walking distance once routing exists; before that `1.3 × straight-line distance`, labelled an estimate (as for the anchors).
- "Away" is a soft, stated preference, never learned: it lowers the score and shows a reason such as "school 250 m away"; it never removes a listing. Nothing chosen: the criterion is dropped.
- Examples: near supermarket 150 m, school 700 m, park 1200 m (weights 1): 0.44 under v7, 0.52 now; away from schools with a school at 250 m → 0.63, at 400 m or more → 1.00; away from hospitals with a hospital at 150 m → 0.50.
- The 0.3, the 3τ cut-off and the distances r are `intelligence_params` (`or`), per country.

**Specs (v7.2).** Buildings, with the facade direction d (houses and apartments):

```
v_specs = 0.85·(0.50·exp(−age/25) + 0.30·f + 0.20·e_x) + 0.15·d
```

- f: super deluxe 1.0, deluxe 0.8, standard 0.55, unfinished 0.3; `e_x` = share of requested extras present; none requested → drop that term and divide the bracket by 0.80 (the rule stays inside the bracket).
- d from the main facade (for an apartment, the main living-room facade; the lister picks one of 8 directions): north, north-east, east 1.00; south-east, north-west 0.75; south, south-west, west 0.50. If the visitor picks one or more directions, the choice replaces the table: d = 1 for a chosen direction, 0.5 for one 45° away from a chosen one, otherwise 0. d always counts when the specs criterion is active; a missing direction follows §0 (`min(0.5, m)`). Land and commercial units without a facade do not use d. The table is the owner's starting order; the hedonic model (§3) learns a price effect per direction and the backtest checks it.
- Land, with frontage and shape L:

```
q = frontage/depth,    u(q) = q (q ≤ 1),  q^(−1/2) (q > 1),    L = u(q)·s_shape
v_specs,land = 0.75·(0.60·z + 0.40·s) + 0.25·L
```

- z: zoning in the requested set; s: share of paved road, power, water. `s_shape`: right angles (square or rectangle) 1.0, parallelogram 0.7, other 0.4. A rectangle whose street frontage is longer than its depth beats the same rectangle turned the other way. Right-angled 400 m²: 20 × 20 → 1.00; 25 × 16 → 0.80; 16 × 25 → 0.64; 40 × 10 → 0.50; 10 × 40 → 0.25.
- L counts only when the visitor asks for a regular shape; otherwise the land term is `0.60·z + 0.40·s`. Frontage and depth come from the survey parcel polygon when it exists, otherwise from the lister with the shape class; a missing value follows §0.
- The exponent −0.5 and the shape values 0.7 and 0.4 are `intelligence_params` (`or`), tuned from data.

**Reasons and weaknesses.** Reasons: the top 3 of `w_k·v_k`. Weaknesses: any `w_k·(1−v_k) ≥ 0.10`. The weights are those normalised over K_u.

**Purpose priors** (price, location, area, amenities, specs):

| Purpose | price | location | area | amenities | specs |
|---|---|---|---|---|---|
| family_home | .28 | .26 | .22 | .13 | .11 |
| investment | .37 | .30 | .13 | .08 | .12 |
| residential_rent | .33 | .27 | .16 | .13 | .11 |
| commercial | .29 | .33 | .18 | .08 | .12 |

**Best-fit order.** Order by MatchScore descending (compared at 4 decimals); ties broken by `sha256(listing_id || UTC date)` ascending (the reference code names it `propertyId`; it is renamed in OR-1, SPEC §40.1a). Only the allow-listed rank input can reach the score.

## 2. Behavioural learning (`learning.ts`)

Only with the `behavioural_personalization` consent, per purpose. Pair `p+` (a signal) with up to 3 `p−` (seen ≥ 1500 ms in the same session and skipped).

```
proj(w̃)_k = 0.02 + 0.90 · max(0, w̃_k − 0.02) / Σ_j max(0, w̃_j − 0.02)    (all ≤ 0.02 → uniform 0.2)
Δ  = Σ_k proj(w̃)_k (v_k(p+) − v_k(p−))
g  = c · ψ · (1 − σ(10Δ))
c  = ln(1+s) / ln(11)
ψ  = min(5, log2(pos + 1)),   pos = the 1-based position of p+ (first card = 1)
w̃_k ← w̃_k + η · g · (v_k(p+) − v_k(p−))          (the stored state is the raw w̃)
N  = Σ_i s_i · exp(−Δt_i / 30 days)
η  = 0.05 / (1 + 0.02N)
τ  = min(0.8, N / (N + 15))                              (v7.2: capped at 0.8)
w_eff = (1 − τ)·w_prior + τ·proj(w̃)
```

- **Limits (v7.2).** Learned weights belong to one visitor and one purpose.
  - In Δ and in the weight update, `v_loc` is computed **without the learned area signal a** (§1 Location); otherwise opening a listing in an adjacent area raises its location score, which raises the location weight, which raises that area again.
  - The cap 0.8 keeps at least 20 % of the purpose prior for every visitor; it is reached at N = 60. It is an `intelligence_params` value (`or`), per country.
  - **No cross-visitor signal in ranking.** One visitor's behaviour never changes another visitor's results, nor the score or position of any listing, area or city. Popularity, co-views and area heat are not inputs to MatchScore, the best-fit order or "Suggested for you"; they appear only in the "Trending in your area" rail (SPEC §40.3, flag `trending_rail`). Aggregate behaviour (unmet demand, investor interest, SPEC §41.9, §41.12) stays an indicator for staff and listers and is never read by ranking code; `neutrality.test.ts` gains a check that fails if ranking code reads a behaviour aggregate table.
  - Example, family home, one "save" of a listing that is dearer than the skipped one but better placed, shown fourth: price 0.280 → 0.278, location 0.260 → 0.262.

- **The stored learned state is the raw `w̃`**, initialised to the purpose prior. The floor and the normalisation (`proj`) are applied only where the weights are used (Δ and `w_eff`), never written back. `proj` is the identity on an allowed vector (every weight ≥ 0.02, sum 1), so a prior is never eroded: 60 zero-gradient updates leave it unchanged (test).
- **Position:** ψ uses the 1-based position of **p+**, the engaged item. A click on a lower-ranked item while the user skipped higher-ranked ones is the strong signal and counts more; a click on the first card (ψ = 1) counts least, because users click the top card partly because it is first.

s: card open 1, dwell > 20 s 1, photos 1 (once), save 3, share 3, compare 4, enquiry 6, viewing 8, offer 10; passive signals (card open, dwell, photos) ×0.5 in the investment purpose. A weight the user sets explicitly is used as is and not learned. Everything else in this section (the signal strengths, the pair rule, ψ, η, the floor 0.02) is unchanged by v7.2.

## 2a. Engagement score of a visit (v7.2; SPEC §41.7, OR-6)

Each visit to a listing gets one score from 0 to 100:

```
S = 100·(w_d·c_d + w_m·c_m + w_s·c_s + w_a·c_a)
```

| Component | Meaning | Value, 0 to 1 | Weight |
|---|---|---|---|
| `c_d` dwell | active dwell d against the median d̃ for that listing type | `min(1, d/(2·d̃))` | 0.30 |
| `c_m` media | share of photos and of room tags seen | `0.5·(photos seen/photos) + 0.5·(room tags seen/room tags)` | 0.25 |
| `c_s` sections | sections of the listing page reached | `sections reached/sections on the page` | 0.15 |
| `c_a` action | strongest action in the visit | `min(1, strength/6)` | 0.30 |

Action strengths are the learning signals of §2: save 3, share 3, compare 4, enquiry 6, viewing request 8, offer 10; a contact click counts as an enquiry (6).

1. Active dwell counts only while the page is visible and the visitor is interacting. d̃ is computed nightly over the last 30 days of consented visits per listing type, sale or rent, country and device class, stored with its version in `analytical_results`; with fewer than 200 visits in that group the parent group is used; with none, 45 seconds.
2. A component that cannot apply (one photo and no room tags, a page with no sections) is dropped and the remaining weights are divided by their sum, as for criteria that do not apply.
3. A return to the same listing within 10 minutes in the same session is one visit: dwell summed; photos, tags, sections and actions are the union.
4. **Shallow** = S < 30 and no action. The bounce streak counts shallow visits in a row with the same search-state hash.
5. **Engaged** = S ≥ 60, a `p+` in learning (§2). Between 30 and 60 is **neutral**: neither `p+` nor a bounce.
6. Active dwell under 3 s and no action is shallow but only a weak `p−`, never a strong one (it may be a mis-tap).
7. The score belongs to one visitor's visit: it feeds only that visitor's features and learning, never the default order, a figure shown to a lister, or another visitor's results (SPEC §40.3).

Apartment for sale, d̃ = 60 s: 90 s, 12 of 20 photos, 3 of 6 room tags, 4 of 6 sections, saved → c = 0.75 / 0.55 / 0.67 / 0.50, S = 61, engaged; the same without the save → S = 46, neutral; 20 s, 3 of 20 photos, 1 of 6 tags, 1 of 6 sections, no action → 0.17 / 0.16 / 0.17 / 0, S = 11, shallow.

All numbers (the weights, the factor 2, the strength 6, 30, 60, 200, 45 s, 3 s, 10 minutes) are `intelligence_params` (`behavior`), per country and versioned, tuned once outcomes exist (engaged visits should be followed by saves, enquiries and viewing requests more often than neutral and shallow ones).

## 2b. Predicting the visitor's next step (v7.2; SPEC §41.8, OR-6)

The OR predicts one thing: whether a visitor sends an enquiry or requests a viewing within 7 days, `P = σ(β0 + Σ_j β_j f_j)`. It decides the timing of a prompt, a suggestion or silence (SPEC §41.8) and **never changes the order of results**.

**Phase 1 (OR-6): three states from rules.**

| State | Rule | Action |
|---|---|---|
| Browsing | S < 30 and no action in the session | silence; one question about purpose and budget if none is stated |
| Interested | S ≥ 60 on a visit and no action yet | a suggestion to save the listing or the search |
| Ready | a save or compare action, or S ≥ 60 on two listings in one session | a suggestion to send an enquiry or request a viewing |

**Phase 2: a logistic model** on the same features f (the S of the last three visits, saves, compares, listings opened, days since the first visit):
1. Trained only from visitors with `behavioural_personalization`, and only with at least 1,000 visitors who enquired and 1,000 who did not.
2. Adopted only if, on the last 30 days held out, its AUC is ≥ 0.70 and exceeds the rules' AUC by ≥ 0.03 (§10). Otherwise the rules stay.
3. Until then `nudge_log` records for every decision the state, the features and the outcome after 7 days: the training data and the check of the rules.

Limits: a prediction never enters MatchScore, the best-fit order, "Suggested for you" or the trending rail; it is computed per visitor only with consent for that purpose (forecasts per area for staff use aggregates with the minimum counts of SPEC §41); message templates carry no false urgency or scarcity, and the reaction rule of SPEC §41.8 governs how often a nudge may appear. The thresholds 30, 60, 1,000, 0.70 and 0.03 are `intelligence_params` (`behavior`), per country.

## 3. Valuation and rent (`valuation.ts`)

- Hedonic model (ridge first): `ln(P/A) = α_area + xᵀβ + γ_month + ε`.
- Hierarchy: `α_a = n_a/(n_a+10)·ᾱ_a + 10/(n_a+10)·α_parent` (neighbourhood → city → governorate).
- Observation weights by tier: T1 1.0, T2 0.8, T5 0.4. Before enough platform deals, the month effects γ take their priors from the official governorate price index and ARPI (T3).
- **Asking-price observations (v7.1):** a T5 observation uses the listing's **first** asking price (`price_history`); listings of one property are deduplicated (the §31.2 fingerprints, the OR-0c property match); one observation per property and period.
- Asking → closed gap: `g_a = median ln(P_close / P_ask_first)`, estimated **per days-on-market bucket** `b` (edges are parameters, e.g. < 30, 30–90, 90–180, > 180 days) and shrunk to the area's overall gap (`ĝ_a,b = n_b/(n_b+15)·g_a,b + 15/(n_b+15)·ĝ_a`; v7.1, replacing the last asking price); `ĝ_a = n/(n+15)·g_a + 15/(n+15)·ĝ_parent`; country prior −0.05; `y_close = y_ask + ĝ`.
- Comparables: `ln P̂_c = ln P_c + βᵀ(x_p − x_c) + (I_now − I_tc) + [tier = T5]·ĝ` (an asking-price comparable enters only after the asking → closed gap); `w_c = exp(−d/ℓ)·exp(−|ln(A_c/A_p)|/0.15)·exp(−age_days/λ)·ω_tier` with ℓ and λ by type (v7.2: apartment, shop, office ℓ 500 m, λ 180 days; house, villa 1000 m, 180 days; land 2000 m, 365 days); `V_comps = A_p·exp(weighted median of ln(P̂_c/A_c))`; `N_eff = (Σw)²/Σw²`.
- Blend: `ln V = ω·ln V_comps + (1−ω)·ln V_hed`, `ω = min(0.75, N_eff/8)`.
- Interval: `[V·e^−q_eff, V·e^+q_eff]`, `q_eff = q·sqrt(1 + 1/N_eff)`; `q` = the split-conformal quantile at rank `⌈(n+1)·0.8⌉` of the **scaled** residuals `|ln P − ln V̂| / sqrt(1 + 1/N_eff,i)` on recent held-out deals per type × governorate (**v7.1**: calibrating on raw residuals and then multiplying by `sqrt(1 + 1/N_eff)` over-covers); before 30 calibration deals `q = 1.2816·max(σ, 0.10)`.
- **Basis:** V and its interval are closed-price estimates. An **asking** price is always compared with the asking equivalent `V_ask = V·e^−ĝ` (interval `[low·e^−ĝ, high·e^−ĝ]`), never with V itself; with the prior ĝ = −0.05 the direct comparison would push every listing about 5 % toward "above range".
- Labels below / within / above the range: the asking price against the interval on the asking basis (SPEC §28.2 wording).
- Reliability, with `W = 2·q_eff`: **high** N_eff ≥ 6 and W ≤ 0.25; **medium** N_eff ≥ 3 and W ≤ 0.40; **insufficient** N_eff < 3 and area sample < 10 (numbers NULL by DB CHECK); otherwise **low** (computed). **By design, "high" is unreachable before 30 calibration deals:** the fallback `q = 1.2816·max(σ, 0.10) ≥ 0.128` gives `W = 2·q·sqrt(1 + 1/N_eff) > 0.256 > 0.25` for any N_eff.
- Rent: the same model on `ln(monthly rent / m²)` with its own advertised → contracted gap. Short-term rent is a separate model.

**Factor register (v7.2).** The vector x of the hedonic model must carry the factors below; β is learned from data, so the register fixes which factors exist and the direction the owner expects. The first PR that touches `valuation.ts` marks any factor it does not have yet.

| Factor | Applies to | Form in x | Expected effect on price per m² | Source |
|---|---|---|---|---|
| Neighbourhood effect α_a | all | fixed effect, neighbourhood → city → governorate | set by the area | map cell |
| Month γ | all | month effect | market trend | listing date |
| Area A | all | ln A | falls as area grows | listing |
| Building age | buildings | age in years | negative | listing |
| Finishing grade | buildings | 4 classes | rises with grade | listing |
| Floor level | apartments | level class | varies by class | listing |
| Elevator | apartments | yes / no | positive above floor 3 | listing |
| Bedrooms, bathrooms | residential | counts | positive | listing |
| Parking spaces | residential, commercial | count | positive | listing |
| Furnished | rent only | yes / no | positive | listing |
| Zoning class | land | class | set by the class | survey data |
| Paved road, power, water | land | three yes / no flags | positive | listing, survey data |
| Distance to transit and amenities | all | `exp(−d/τ)`, the τ of §1 | positive | map |
| Facade direction (new) | houses, apartments | one class per direction | north and east higher | listing |
| Frontage and shape (new) | land | ln(frontage) and L (§1) | wider frontage and squarer shape higher | survey polygon or listing |
| Corner plot (new) | land, houses | yes / no | positive | listing |
| `in_market` (new) | all | one coefficient per category | positive for commercial land, shops and showrooms; negative for residential | map |
| `dist_main_road_m` (new) | all | ln(1 + d/100) | higher when nearer | map |
| `services_index` (new) | residential | 0 to 1 (mean country percentile of schools, pharmacies, supermarkets and clinics within 800 m) | positive | map |
| Median administrative price of the basin or area (new) | land | ln of the median, only where the anchor is reliable (below) | positive, size set by the ratio study | verified DLS values, aggregated |

1. Coefficients are estimated per category (type × sale or rent), because the market effect changes sign between commercial and residential.
2. A new factor enters with its coefficient shrunk to 0 until its category has 100 observations, and stays only if it passes the keep-or-remove rule of §10.
3. A missing value is coded as the category median plus a missing flag, so silence is not rewarded.
4. The owner's hypotheses (market, main road, services, north and east facades, wider frontage all raise price in their categories) are written in `valuation.ts` tests as expected signs; the backtest reports each estimated sign.
5. Comparables are adjusted by β for every factor through the existing comparable formula above; no other formula changes. The 100 observations are an `intelligence_params` value (`or`), per country.

**Valuation hygiene (v7.2).**
- **Leave-one-out.** For a listing in the training data, the hedonic value is computed without it: for the ridge part `ŷ_−i = (ŷ_i − h_ii·y_i)/(1 − h_ii)` (h_ii the diagonal of the hat matrix); an area with fewer than 30 observations is refitted without the listing. A listing is never one of its own comparables.
- **Cleaning before fitting.** An observation is excluded when `|ln(P/A) − m| > 3·1.4826·MAD` for its area and type, and the number excluded is recorded per area. With 10 or more observations in the area and type, m and MAD are theirs; with fewer, `m = ln(administrative median) + median ln ρ` of that type in the governorate and MAD comes from the governorate's ρ values (below). A confirmed outlier (price review, below) enters the fit with weight 0.25 instead of being excluded.
- **The administrative price anchor.** The DLS administrative price is set for fees, revised about every three years and not tied to sale prices (real prices sit above it in some areas and below it in others). It is measured on the platform's own data, using only DLS values **verified by staff within the last 12 months** (SPEC §2.4): `ρ_i = (P_i/A_i) / median administrative price per m² of the basin or area, by zoning`, `COD = 100·mean|ρ_i − med ρ| / med ρ`.
  1. Each month, for every area and type, the backtest (§10) reports the median ρ, COD and PRD (mean ρ over the price-weighted mean ρ), the standard ratio-study measures (IAAO practice).
  2. The anchor is used in an area only with 10 or more observations with a verified administrative price and COD ≤ 0.30; otherwise it is ignored and the model is unchanged.
  3. Where used, it acts in three places: the feature ln(administrative median) for land (register above); the base of α_a for an area with fewer than 10 observations; and the centre m of the cleaning test.
  4. A valuation that rests on the anchor alone keeps confidence at "low" at most (SPEC §28.2). Only the median of a basin or area enters the model, never a parcel's own administrative price (SPEC §2.4).
- The values 3, the ℓ and λ by type, 10, 0.30 and the 12 months are `intelligence_params` (`or`), per country, tuned from the backtest.

**Price review for outliers (v7.2; a general rule of the site, SPEC §9).** A review item is raised after a listing's first approval when any one test holds: against the valuation `|z| > 3` with `z = (ln V − ĝ − ln P)/σ_eff` (§4); against the area `|ln(P/A) − m| > 3·1.4826·MAD` (cleaning, above); against the administrative price, ρ outside its median ± 3·1.4826·MAD, only where the anchor is reliable. While the item is pending the observation has **weight 0** in the model and Opportunity is NULL (§4); once the supervisor confirms the price, the listing is a **confirmed outlier** and enters with **weight 0.25**; "price needs correction" returns the listing to the lister. The 3 and the 0.25 are `intelligence_params` (`or`).

**Archive deals from real estate companies (v7.2; SPEC §28.9).** Sold properties collected from real estate companies are rows of `market_transactions` (source `office_survey`), entered as a batch of a `partner_offices` row and approved through the two-step approval of SPEC §28.9; they are T2 observations with the T2 weight **0.8** (SPEC §40.2), and the cleaning above applies to them in model fitting. They are used by completeness level, which follows from the fields; none is rejected for missing fields (`deal_date` and `area_sqm` may stay empty in an archive batch): level 1 (asking price, final price, area and type) → the gap ĝ and the negotiation range by area and category; level 2 (+ `deal_date`) → also the closed-price index, the ratio study above and time-based backtests; level 3 (+ `area_sqm`, bedrooms and age if known) → also an observation of closing value in this model. The gap ĝ of an area and category is the median of `ln(final/asking)` over the last 36 months, computed from **20 deals** or more (as for the negotiation range), archive deals counting among the 20 (25 deals with a median ratio of 0.93 give ĝ = −0.073, so a closing value of 93,000 matches an asking price of about 100,000). Where two or more sources exist no company supplies more than 25 % of the weight of an area in a quarter. Internal model use may start from **one source**: the area then carries the mark "single source" and its reliability is at most medium. Anything shown outside staff needs at least **5 deals from at least 2 offices** (SPEC §28.9). Import outliers follow the existing rule of SPEC §28.9 (1.5 × IQR, `is_outlier`, flagged, not deleted). Archive deals are sales only and never enter the price–time curve (§6). The 36 months, 20 deals and 25 % are `intelligence_params` (`or`), per country.

## 4. Opportunity and risk (`opportunity.ts`)

`Opportunity = 100·(0.40·v_value + 0.40·v_yield + 0.20·v_mom)`; a part that cannot be computed is 0.5 with reason `missing` (§0: never dropped and renormalised); NULL when no part can be computed. `v_value = Φ((ln V − ĝ − ln P)/σ_eff)` (asking P against `V·e^−ĝ`), `σ_eff = q_eff/1.2816`; `v_yield = σ((Y_net − Y_ref,area)/0.01)`, with `Y_ref` computed on the contracted-rent basis of §5 from the area median; `v_mom = clamp((μ12 + 0.05)/0.15, 0, 1)`. **NULL** if reliability < medium or any risk flag is open. Internal and subscribed-investor wording only.

- **Notation (v7.2).** The 12-month growth of the area index is written **μ12**, not ĝ12, because ĝ is the asking → closed gap (§3); §11 point 10 planned the name `m12`, v7.2 writes μ12.
- **A price far below value is reviewed, not rewarded.** With `z = (ln V − ĝ − ln P)/σ_eff`, a listing with z > 3 raises the price review (§3) and has Opportunity NULL until a supervisor decides; once the price is confirmed as a genuine outlier the score is computed as usual. Example: asking-basis value 100,000, q_eff = 0.20, so σ_eff = 0.156: a price of 80,000 gives z = 1.43 and v_value = 0.92; 60,000 gives z = 3.27 and is held for review.
- **Momentum by hierarchy.** μ12 is the yearly change of the quarterly index (§6). It comes from the area when quarter q and quarter q−4 both have at least 30 clean observations in the area and at least 3 of the last 4 quarters do; otherwise from the city; if that is also thin, v_mom = 0.5 with the reason `missing`.
- **Unchanged:** the weights 0.40, 0.40, 0.20 (tuned in the backtest, §10, once real deals exist), 0.5 for a part that cannot be computed, NULL when reliability is below medium or a risk flag is open, and the six risk indicators with overall = the worst band.
- **Where it appears.** Only when the package key `ai_investor` is on and the country flag `opportunity_score` is on (off until the country passes its data threshold and the wording review, like `investor_interest`). Always computed internally for staff; never in a public response (SPEC §40.14, §41.10).
- **Investor interest stays out of the score.** The index of SPEC §41.12 is never one of the three parts (investors seeing a high score would raise the interest, which would raise the score). It may only appear beside the score in the investor card as its own indicator under its own name (where `investor_interest` is on and the 10-user minimum is met), and serve as the prior of the liquidity risk indicator through `R = D/(S+1)` (§6) when DLS sales counts are not available and the area has fewer than 20 closed, expired or withdrawn listings in 12 months.
- The threshold 3, the 30 observations per quarter and the 20 listings are `intelligence_params` (`or`), per country.

Risk: six separate indicators, bands low / medium / high / unknown; **overall = worst band, never an average**.
- market: sd of monthly Δln(area index) over 24 months (shrunk) plus upcoming supply from monthly building permits (T3);
- liquidity: `closed/(closed+expired+withdrawn)` in 12 months and median days on market, with DLS monthly sales counts vs stock as the prior (T3);
- vacancy: `DTL/(DTL+365)`;
- valuation uncertainty: W;
- financing: DSCR and LTV (v7.2: `LTV = L / min(P, V)`, §5);
- data reliability.

Users see only "verification incomplete", never staff risk-flag details.

## 5. Financial engine (`financial.ts`)

```
TC = P + C_acq + C_ren          E = TC − L
NOI = 12R(1−v)(1−m) − OpEx − Mgmt − Tax     m = management as a share of rent collected (0 if fixed)
gross yield = 12R/P             cap rate = NOI/P             yield on cost = NOI/TC
PMT = L·i / (1 − (1+i)^−n)      i = annual/12, n = years·12  (i = 0 → L/n)
DS = 12·PMT                     DSCR = NOI/DS                cash-on-cash = (NOI − DS)/E
payback unlevered = TC/NOI      payback levered = E/(NOI − DS)   ("no payback" if NOI ≤ DS)
break-even occupancy = (OpEx + Mgmt + Tax + DS)/(12R(1−m))     LTV = L/min(P, V)
NPV = −CF0 + Σ CF_m/(1+r_m)^m + X_T/(1+r_m)^(12T)
X_T = P(1+g)^T(1−c_exit) − B_T
```

Murabaha / Ijara convert to an equivalent annual rate per product setting; the default rate is the CBJ housing-loan rate (T3). Unlevered and levered flows are kept separate. `g = 0` in the base case unless an explicit scenario or a proven index. **IRR** on the monthly rate: bracket outward from 0 (0, ±0.001, ±0.002, ±0.004, … up to +1 and down to −0.5), then bisect; a non-finite NPV ends the search in that direction and no sign change means "no IRR" (the old lower bound −0.99 underflowed `0.01^m` after ~160 months and returned ≈ 100 %/month on negative-carry deals); annual `= (1+r_m)^12 − 1`; more than one sign change → also MIRR with finance and reinvest rate settings. Rent growth prior = DoS CPI actual-rent YoY (T3).

**v7.2: rent basis, discount rate, tax line and LTV.**
1. **Rent basis.** R everywhere in this section is the expected contracted rent `R = R_adv × f` (`R_adv` the advertised rent, f the contracted-to-advertised ratio). In Jordan f lies between 0.90 and 1.00 (an annual contract is at most 10 % below the advertised rent); the learned gap ĝ of §3 is clamped to this range, and before there is data f = 0.95. The sale price used is the asking price (the cautious choice); a second line shows the same results at the expected closing price. `Y_ref` of §4 uses the same basis from the area median.
2. **Discount rate.** The yearly return the investor needs before a project is worth its risk, used for NPV: the target return the investor entered; if none, the country's default loan rate plus 2 points for cash flows without debt and plus 4 points for equity cash flows. Always shown as an assumption the investor can edit.
3. **Tax line.** In NOI, `Tax = r_tax × 12R(1 − v)`, the rent tax, with `r_tax = 16 %` of the collected rent when the lease is officially documented. A switch "documented lease" is on by default (the cautious choice); off → `Tax = 0` and the result is labelled "without a documented lease". Property and municipal taxes move to OpEx. An income tax after NOI exists only where the country has a setting for it (empty in Jordan).
4. **LTV** `= L / min(P, V)`, V the expected closing value when reliability is medium or higher, P otherwise: the ratio a lender sees, and the input of the financing risk indicator (§4).
5. Example: asking price 150,000, advertised rent 700, vacancy 8 %: contracted rent 700 × 0.95 = 665, gross yield 5.32 % (5.6 % on advertised rent); collected rent 12 × 665 × 0.92 = 7,342 a year, rent tax 1,175; the conservative scenario uses 630; with V = 135,000 and a loan of 100,000, LTV = 74.1 % on min(P, V) against 66.7 % on the price alone.
6. The values 0.90, 0.95 and 1.00, the 16 % and the spreads of 2 and 4 points are `intelligence_params` (`or`), per country. Unchanged: the payment, DSCR, cash-on-cash, paybacks, break-even occupancy, IRR and MIRR, the Monte Carlo gate and zero growth in the base case.

Scenarios (v7.2): conservative (f = 0.90, vacancy +5 pts, loan rate +2 pts, exit −10 %); base (the learned f); optimistic (f = 1.00, vacancy −2 pts, the user's named g). This replaces v7's "rent −10 %" and "rent +8 %"; the second would exceed the advertised rent. Monte Carlo (gated, ≥ 24 months area history): correlated annual draws (rent growth, value change, vacancy) via Cholesky, 1,000 trials, P(IRR ≥ target), P10 / P50 / P90. Fees and taxes are dated per-country settings.

## 6. Market index, demand, advertiser pricing (`market.ts`)

- Index: `I_a,t = 100·exp(γ̂_a,t − γ̂_a,base)` (hedonic time effect); median fallback; labelled the asking-price index until deals exist; benchmarked against ARPI for Amman (with permission).
- **By quarter (v7.2, replaces the monthly index).** The index of an area is computed per calendar quarter. A quarter counts for an area with at least 30 clean observations (10 a month); otherwise the city value for that quarter is used. The headline is the yearly change `ln(I_q / I_q−4)`, a quarter against the same quarter a year earlier, so seasons (summer, Ramadan, holidays) cancel; it needs 5 quarters of history, before that the card says "no yearly comparison yet". A change between two consecutive quarters is shown only after seasonal adjustment, which needs 8 quarters. Example: 108 against 100 a year earlier is +7.7 % (log); a raw quarter-to-quarter −3 % after a summer peak does not mislead, because the yearly comparison is the one shown. μ12 of §4 is this yearly change (area when q and q−4 both have 30 clean observations and 3 of the last 4 quarters do; otherwise the city; else `missing`), replacing the earlier rule of 10 observations in 8 of 12 months.
- **Archive deals** (§3) of level 2 or more feed the closed-price index; level 1 feeds only the gap ĝ and the negotiation range.
- **Trust in new and bulk listers.** Trust never touches ranking and no one is labelled untrusted; it only sets how much a lister's observation weighs in valuation and the index. A new private owner (`lister_type = owner`) with one listing weighs 1.0 like any lister; the price is judged by the cleaning and the price review (§3), not by its owner. **No account or organization supplies more than 10 % of the total weight of an area in a quarter**; the excess is scaled down proportionally (a broker with 12 of 40 listings counts as about 3). A reported closing price weighs by its existing verification tier (evidence such as a contract or a registry record), not by the age of the account. Trust is never lowered by silence.
- Demand: `D_a,s = Σ_users max_e c_e·exp(−Δt/30)` (each user once per area × segment; **only users with the `behavior_analytics` consent, or engaged sessions after bot filtering**, v7.1); `R = D/(S+1)`, S = active comparable listings; never shown under 10 distinct users; shrunk to the parent area; WorldPop density per H3 is the prior where no behaviour exists (T4). **v7.2:** each visitor counts once per area and segment; the listing owner, staff and visitors on the owner's devices are excluded. Demand and R are used in only three places: price advice, the area card (with the 10-distinct-visitors minimum) and the prior of the liquidity risk (§4); no ranking code reads them (§2). When the same quarter a year earlier exists, demand is also shown against it, for display only.
- Competitiveness: `100·(1 − F̂(ln(P/V)))`, F̂ over active competing listings. **v7.2:** computed only with at least 5 active competing listings whose reliability is medium or higher, excluding the listing itself and any listing waiting for a price review (§3); otherwise NULL. Example: 12 competitors, 3 priced lower relative to value → 100 × (1 − 3/12) = 75.
- Price–time curve: `logit h_t = α_t + β1·ln(p/V_a) + β2·ln R + β3·LQ` (weekly discrete-time hazard, `V_a = V·e^−ĝ`); `F_T(p) = 1 − Π(1−h_t)`; `p* = argmax p·e^ĝ·F_T(p)` s.t. `F_T(p) ≥ φ` (quick 0.7 @ 60 d, balanced 0.5 @ 90 d, patient 0.3 @ 180 d). Price-cut advice when F conditional on surviving to t0 drops below φ. **v7.2:** the only event is "deal closed"; expired and withdrawn listings are **censored** at the week they end, not counted as failures (a withdrawn listing may have sold elsewhere); archive deals never enter it (§3); the price ratio is always `ln(p/V_a)`; with 2 years of weekly history a quarter-of-year effect is added. **Before the gate** (v7.2: 100 outcomes with at least 40 closed deals, per country and per property group: apartments, houses and villas, land, commercial; v7 had ≥ 200 closed or expired outcomes per country): three **asking-price** ranges only, visible to the listing owner and staff only, with q the `q_eff` of the listing's valuation (so the ranges stay inside its 80 % interval), centred on `V_a = V·e^−ĝ` — quick `[V_a·e^−q, V_a]`, balanced `[V_a·e^−q/2, V_a·e^q/2]`, patient `[V_a, V_a·e^q]` (asking-basis value 100,000 and q = 0.20: quick 81,873 to 100,000, balanced 90,484 to 110,517, patient 100,000 to 122,140). Expected negotiation range = 25th–75th percentile of the area gap, only with ≥ 20 deals (archive deals count, §3).
- The values 30, 5 quarters, 8 quarters, 5 competitors, 100 outcomes, 40 closed deals and 10 % are `intelligence_params` (`or`), per country.

## 7. Multi-party exchange (`exchange.ts`)

Edge `i→j` iff `o_j` meets i's hard criteria, `Match_i(o_j) ≥ 60`, and both valuations have reliability ≥ medium. **Swap match (v7.1):** `Match_i` is MatchScore with i's stated weights only (no learned weights) and **without the price criterion** (renormalised over the other four requested criteria, as for any criterion the user did not request); the cash limits replace the budget. Each node keeps at most its top `K` edges by `Match_i` (default 20). `cash_i = V_succ(i) − V_i` within `[−κ_i_rec, κ_i_pay]`; the cash over a cycle sums to 0. `max Σ_c w_c x_c` s.t. `Σ_{c∋i} x_c ≤ 1`, cycle length ≤ 3 (setting, up to 4), `w_c = Σ Match_i(o_j)/100 − 0.5·Σ |cash_i|/V_i`. DFS cycle enumeration + ILP; nightly and on each new exchange listing; proposals to supervisors only; no party is notified before supervisor approval.

**v7.2: value basis, cash, fees, locking, acceptance, privacy.**
1. **Value basis and cash.** V is each property's closing-basis value. The cash over a cycle sums to zero by construction, so it is not a constraint. The cash shown is an indicative estimate with a margin of `±√(q_a²V_a² + q_b²V_b²)` (q the `q_eff` of each valuation); when the margin includes zero the proposal says "close to even". The final cash is agreed by the parties; the platform does not set a price. Example: A 100,000, B 120,000, C 110,000; A takes B's property, B takes C's, C takes A's: A pays 20,000, B receives 10,000, C receives 10,000; with matches 0.80, 0.75, 0.70 the cycle weight is 2.25 − 0.5 × (0.200 + 0.083 + 0.091) = 2.06.
2. **Fees.** The transfer fee of an exchange is a dated per-country setting `exchange_fee_pct`, entered only by the super_admin with a reason (audited), like the other fees of §5; the responsible supervisor checks it with the Department of Lands and Survey and reports it. Until it is entered a proposal says "fees not included" and fees are not part of the cycle weight; no value is assumed.
3. **Locking.** The members of an open proposal are left out of the nightly solving until it is approved, rejected, or one of their listings changes, so a proposal does not change after a supervisor has seen it.
4. **Acceptance.** After supervisor approval the parties are told and each has 72 hours to accept. A refusal or silence cancels the cycle; the other members return to the pool without the edge to the party who declined, and the same cycle is not proposed again for 90 days.
5. **Privacy.** Each party sees only its own cash and the property it would receive; the others' limits are never shown, and **identities are never revealed**. After all parties accept, the supervisor arranges the next step through the existing contact and viewing flow.
6. The 72 hours and the 90 days are `intelligence_params` (`or`), per country.

## 8. Where to live (`whereToLive.ts`)

`C(z) = (1−ρ)·Σ ω_j T_peak(z,j)/Σ ω_j + ρ·max_j T_peak(z,j)`, ρ = 0.3; ω_j trips per week (work 5, school 5, family 1); `T_peak` = routing time × peak factor 1.3. Zones with ≥ 3 eligible listings in budget, optional `max_j T ≤` the user's limit; the top 5 with each member's time. Anchors are stored only with consent, rounded to 200 m, and never sent to the LLM.

**v7.2.**
1. **Travel mode per anchor:** car (default), public transport or walking, chosen by the visitor. `T_peak` = routing time × the peak factor 1.3 (per country, the admin can override it per city); where the routing provider gives traffic-based peak-hour times, those are used instead of the factor.
2. **Zone and eligible listing.** A zone is an H3 cell at resolution 8 (about 0.7 km²). An eligible listing meets the hard criteria and has a price within the budget range with its margin: a single budget B means 0.85B to 1.15B, a from–to range is taken as written, and each given bound is widened by 5 %, so P is eligible when `L × 0.95 ≤ P ≤ U × 1.05`; with one bound only, the margin applies to it and the other side is open. Example: a budget of 100,000 means 85,000 to 115,000, widened to 80,750 to 120,750. A zone needs at least 3 eligible listings. A listing inside the margin only carries the label with its distance (§1). The unmet-demand count (SPEC §41.3) stays on the strict range.
3. **Top five:** the top cells are merged by named area; only the best cell of each named area stays.
4. **Each zone shows** the number of eligible listings, the median price and price per m², and each household member's travel time. The order is by C alone; price is shown, not ranked.
5. **Optional anchors.** Every anchor is optional and only the anchors given enter the formula (the others' weights do not count; no anchor gets the value 0.5); with one anchor, C equals its peak time. A visitor with no work or school can add an anchor of type "other" with a number of trips per week (default 3). With no anchor at all, the zones are listed by the number of eligible listings and the median price, with the message "add a place to rank areas by your travel time". Example: only work at 26 peak minutes gives C = 26; work 20, school 10 and family 30 minutes give peaks 26, 13 and 39, weighted average 21.3, C = 0.7 × 21.3 + 0.3 × 39 = 26.6; a zone with 30, 8 and 10 minutes gives 28.3.
6. The 1.3, the 5 %, the 3 listings and the 3 trips are `intelligence_params` (`or`), per country.

## 9. Optimization (`optimization.ts`)

- **MMR** (user opt-in only): `argmax λ·M(p) − (1−λ)·max_s Sim(p,s)`, λ = 0.75, `Sim = 0.6·exp(−d/1500) + 0.4·(1 − min(1, |ln(P_p/P_s)|/ln 2))`. Reorders only; never removes a qualifying result.
- **Portfolio:** `max Σ μ_i z_i − λ_r(ζ + Σ_s u_s/((1−α)S))`, `u_s ≥ −Σ_i R_is z_i − ζ`, `u_s ≥ 0`, `Σ TC_i z_i ≤ B`, `Σ_{i∈a} TC_i z_i ≤ 0.5B`, z binary, α = 0.9; scenarios share an area shock.
- **Offer optimizer** (gated, ≥ 200 verified offer outcomes): `P_acc(x) = σ(θ0 + θ1·x/V + θ2·x/P_ask + θ3·ln(DOM+1) + θ4·cuts)`; `x* = argmax_{x ≥ r_c·P_ask} P_acc(x)·(U − x)`, `U = min(buyer max budget, interval high)`, `r_c = countries.min_offer_ratio`. Neither side ever sees the other's limit.
- **VRPTW:** `min Σ τ_ij x_ij`, `t_i + s_i + τ_ij ≤ t_j + M(1 − x_ij)`, `a_i ≤ t_i ≤ b_i` (owner ∩ supervisor availability), `t_end − t_start ≤ H`, `s_i = 25 min`, ≤ 12 stops.

**v7.2: inputs and gates** (the equations above are unchanged).
1. **MMR** applies to the first 30 results only, behind a "diverse results" switch that is off by default and turned on by the visitor.
2. **Portfolio.** μ is the base-case IRR on the equity paid (§5). B is the investor's cash when financing is on (E), otherwise the total cost TC. Candidates: reliability medium or higher, no open risk flag, no pending price review (§3). Risk profile chosen by the investor: cautious λ_r = 1.0, balanced 0.5 (default), bold 0.2. Before the Monte Carlo gate (24 months of area history) the scenarios are the three of §5 with weights 0.25, 0.50 and 0.25, plus the shared area shock. Shown only where the package key `ai_investor` is on.
3. **Offer optimizer.** The gate is 100 offer outcomes with at least 40 accepted, per country and property group (v7: 200). Before the gate the suggested offer is the 25th–75th percentile range of `sold price / asking price` in the area, from at least 20 deals including archive deals (§3), never above the buyer's budget. Example: asking 100,000 with percentiles 0.90 and 0.96 → an offer of 90,000 to 96,000. Neither side ever sees the other's limit.
4. **Viewing tour.** `s_i` by type: 25 minutes for an apartment, shop or office, 40 for a house or villa, 20 for land. Travel times use the peak factor of §8. The time windows and the 12-stop limit are unchanged.
5. The 30 results, the three profiles, the weights 0.25 / 0.50 / 0.25, the 100 and 40 outcomes and the three service times are `intelligence_params` (`or`), per country. Unchanged: HiGHS WASM and exact DP in the worker (below).

The reference code solves the portfolio and the tour by exhaustive search for tiny instances only; production uses **HiGHS compiled to WebAssembly** for the ILP / MILP (exchange, portfolio) and **exact dynamic programming** for tours of up to 12 stops, in the worker process (SPEC §40.1, decision D9; no Python service). Monte Carlo shrinks the covariance toward a constant correlation and checks positive definiteness before Cholesky.

## 10. Backtesting (`backtest.ts`)

`e = ln(P_actual / V̂)` using the estimate **frozen before the deal date**. Metrics: MdAPE, PPE10, PPE20, bias = median e, 80 % interval coverage (target 0.80 ± 0.03), Brier score for probabilities, NDCG@10 for matching. Rolling-origin holdout. Promotion only if the MdAPE is better on the held-out period, no governorate is worse than a set margin, **and** the candidate's 80 % interval coverage is within 0.80 ± 0.03; rollback kept.

**v7.2: segments, significance, time, which deals count, NDCG** (the metrics, the frozen estimate and the rollback above are unchanged).
1. **Segments.** Results per governorate and property group (apartments, houses and villas, land, commercial). A segment is judged with at least 30 deals; a smaller one is shown, not judged. **No judged segment may get worse by more than 1.5 points of MdAPE** (this is the "set margin" above).
2. **Significance.** The improvement is measured with a paired bootstrap of 1,000 resamples and counts only when the lower bound of its 95 % interval is above zero.
3. **Time.** A rolling origin per quarter (§6): train on the data before the quarter, test on that quarter, at least 4 origins; the same quarter a year earlier is shown beside it.
4. **Which deals count.** Confirmed outliers (§3) are measured on a separate line, outside the promotion rule. Archive deals of level 3 (§3) are a fixed external test set: they have no estimate frozen before the deal, so the model is run on each without that deal and without anything after its date. Metrics on the closing basis and on the asking basis are reported separately.
5. **NDCG@10.** Relevance 3 for an enquiry or a viewing request, 2 for a save, 1 for an open with a dwell of at least 45 seconds, 0 otherwise. Position bias is corrected by the inverse of the logged click rate for each position, with a weight of at most 10; only sessions with the behaviour consent count.
6. Example: current MdAPE 8.0 %, candidate 7.4 % with a positive lower bound; houses in Irbid (45 deals) get worse from 9.0 % to 10.8 %, 1.8 points > 1.5, so the candidate is rejected although it is better overall.
7. **Factor keep-or-remove (§3 register).** A new factor stays in the model only if it lowers the held-out median error of ln price by at least 1 %; otherwise it is removed and the owner is told. The backtest reports each factor's estimated sign against the owner's expected sign.
8. **Ratio study (§3).** Each month, per area and type: median ρ, COD and PRD of the verified administrative prices; this decides where the administrative-price anchor is used.
9. **Price review (§3).** Pending price-review observations have weight 0 and confirmed outliers weight 0.25 in the fits the backtest evaluates.
10. **Next-step model (§2b).** Adopted only with AUC ≥ 0.70 on the last 30 days held out and at least 0.03 above the rules.
11. The 30 deals, 1.5 points, 1,000 resamples, 4 origins, the weight cap of 10 and the 1 % are `intelligence_params` (`or`), per country.

## 11. Points the owner should confirm (found while writing the reference tests)

1. **Fixed (review of 2026-12-12): the BPR normalisation no longer contracts the weights.** The draft `0.02 + 0.90·max(0,w̃)/Σ max(0,w̃)` mapped a valid vector to `0.02 + 0.9·w` and, applied after every update, drifted every profile toward 0.2. Now the raw `w̃` is the stored state and the projection (§2, the identity on a valid vector) is applied only at use.
2. **Tie-break precision:** scores are compared at 4 decimals so that "equal" scores tie (`SCORE_PRECISION`); a setting.
3. **Overall risk with unknown indicators:** the worst *known* band, flagged `incomplete`; `unknown` only when every indicator is unknown.
4. **Reasons / weaknesses** use weights normalised over the requested criteria.
5. **Poor-coverage amenities:** the 0.5 `missing` value applies per category with no place within 2 km.
6. **Also changed in the review of 2026-12-12:** the IRR bracket (§5), ψ on the 1-based position of p+ (§2), asking prices compared with `V·e^−ĝ` (§3, §4, §6), ĝ on T5 comparables (§3), OpportunityScore without renormalisation (§4), management as a share of rent (§5), coverage in the promotion rule (§10), and inputs that used to give NaN now refuse (no anchors → the C term is dropped; no amenity or anchor requested → the caller drops the criterion; no competitor → competitiveness NULL).
7. **Neutrality guard scope:** the reference test proves the ranking reads only the allow-listed input. It cannot prove the criterion values were built without a forbidden field; OR-1 adds that guard where it builds the values from the database row (mutate the forbidden columns, assert identical values, scores and order).
8. **OpportunityScore with every part missing** is NULL rather than a meaningless 50 (an explicit exception to "missing = 0.5", because no part was computed at all).
9. **Price score below 0.8·Bt:** `max(0.85, 1 − 0.15·(0.8·Bt − P)/(0.8·Bt))` never reaches the 0.85 floor for P ≥ 0, so the `max` never binds (the lowest value is 0.85 at P = 0). The intent, that a much cheaper listing never scores below 0.85, holds; confirm it is intended (raised by the 2026-12-14 proposal). **Closed (v7.2, §14):** the owner replaced the price function by one symmetric around the user's price (§1); a much cheaper listing now loses points like a dearer one, and the `max` is gone.
10. **Symbols:** `ĝ` is the asking → closed gap only. The area momentum in §4 is `ĝ12` and the exit growth in §5 is `g`; they will be renamed `m12` and `g_exit` when the code is next touched, to avoid reading them as the gap.

## 12. Changes against v6.1 / v6.4

**The v6.1 and v6.4 sheets are not in the repository.** The "v7 rule" column is exact; the "why" column is my reading of the rule and has to be checked against the v6 sheets by the owner before this table is treated as a record of v6 behaviour. Counts: 6 errors fixed, 16 improvements, 8 new sets.

### Errors fixed (6)

| # | v7 rule | Why |
|---|---|---|
| E1 | A missing value scores 0.5 with reason `missing`; nothing is dropped and renormalised | dropping a criterion rewards listings that hide data |
| E2 | Price fit is continuous at 0.8·Bt and at Bt | no jump in the score at the band edges |
| E3 | Leveraged payback = E/(NOI − DS), "no payback" when NOI ≤ DS | payback of a leveraged deal is on the equity, not the total cost |
| E4 | Cap rate = NOI/P (price); yield on cost = NOI/TC | the two ratios have different denominators |
| E5 | Prices are averaged, blended and compared in log space | arithmetic means of prices are biased by expensive outliers |
| E6 | Weights are floored at 0.02 and renormalised to sum 1 after learning | a weight can no longer reach 0 or go negative |

### Improvements (16)

| # | v7 rule |
|---|---|
| I1 | Purpose priors per purpose (family home, investment, rent, commercial) |
| I2 | δ (over-budget tolerance) per purpose |
| I3 | Location = area match + travel time to the user's anchors + activity |
| I4 | Travel estimate (1.3 × straight line at 30 km/h) until routing exists, labelled an estimate |
| I5 | Area score with a soft bedroom preference (r = 1 / 0.5 / 0) separate from a hard filter |
| I6 | Amenity decay per category (τ from 400 m to 2,500 m) |
| I7 | Poor OSM coverage scores 0.5 `missing`, not 0 |
| I8 | Building specs: age decay, finishing grade, requested extras |
| I9 | Land specs: zoning and services |
| I10 | Reasons (top 3) and weaknesses (≥ 0.10) from the weighted contributions |
| I11 | Learning signal strength by event (card open … offer) with the investment-purpose passive discount |
| I12 | Position correction ψ and saturation 1 − σ(10Δ) in the BPR step |
| I13 | Evidence-based learning rate η and trust τ, with 30-day decay |
| I14 | Hierarchical shrinkage of area effects and of the asking → closed gap |
| I15 | Comparable weights by distance, size, age and tier, adjusted to the subject and to today |
| I16 | Conformal interval with `q_eff = q·sqrt(1 + 1/N_eff)` and a pre-calibration fallback |

### New sets (8)

| # | Set |
|---|---|
| N1 | Provenance tiers T1–T6 and the explanation line (SPEC §40.2) |
| N2 | Six risk indicators with worst-band overall |
| N3 | OpportunityScore (internal / subscribed investor) |
| N4 | Financial engine: DSCR, break-even, NPV, IRR, MIRR, scenarios, gated Monte Carlo |
| N5 | Market index, demand, competitiveness and the price–time curve with its data gate |
| N6 | Multi-party exchange engine (cycles, cash, ILP) |
| N7 | "Where to live" commute cost and zone ranking |
| N8 | MMR, portfolio CVaR, offer optimizer, VRPTW, and the backtesting protocol |

## 13. v7.1 (2026-12-15): corrections from the owner's enhancement proposal

The proposal of 2026-12-14 reviewed an older copy of v7. Checked against this sheet and the reference code:

| # | Proposal item | Status in v7 | v7.1 |
|---|---|---|---|
| 1 | Position weight ψ | already fixed (ψ on the 1-based position of p+, §2) | unchanged; estimating the position bias ρ from impressions and weighting ignored items by ρ is an OR-1 improvement (SPEC §41.7) |
| 2 | Asking price against V | already fixed (`V·e^−ĝ`, §3, §4, §6) | unchanged |
| 3 | Opportunity renormalisation | already fixed (missing = 0.5, NULL only when every part is missing, §4, §11.8) | unchanged |
| 4 | Omitting a weak attribute scores 0.5 | **real** | missing = `min(0.5, candidate-set median)` (§0); finishing and condition required for residential listings (SPEC §4.1) |
| 5 | Conformal interval scaled after calibration | **real** | calibrate on residuals divided by `sqrt(1 + 1/N_eff)` (§3) |
| 6 | "High" reliability unreachable before calibration | already documented as intended (§3) | unchanged; thresholds revisited after the first backtest |
| 7 | Bias in asking-price data | improvement | first asking price, deduplication, ĝ per days-on-market bucket (§3) |
| C11 | Demand inflated by cookie resets | improvement | consented users only (§6) |
| C13 | Swap match uses the budget criterion | improvement | swap match without price and learned weights; top K edges (§7) |
| D9 | Solvers | change | HiGHS WASM and exact DP, no Python (§9) |

**The reference code still implements v7 on items 4, 5, 7 and C13** (`valuation.ts` `conformalQuantile` / `effectiveQ`, the missing handling in `matchScore.ts`, `exchange.ts`). This PR changes documentation only. The code and its hand-computed tests are updated in the first PR that touches each file (OR-1 for matching and the swap match, 12b for valuation), and until then this sheet, not the code, is the specification.


## 14. v7.2 (2026-12-18): the owner's OR logic review

Twenty-eight changes decided by the owner on 2026-12-17 ("OR logic review: changes to apply"). Every new number is a starting value in `intelligence_params` (namespace `or` or `behavior`, per country, versioned), tuned from data once traffic and deals exist; the data gates of SPEC §40.13 are otherwise unchanged.

| # | Change | Here |
|---|---|---|
| 1 | Price: one symmetric function, τ 0.15 for a single budget, 0.05 beyond a from–to range; δ per purpose removed | §1, §11.9 closed |
| 2 | The 5 % range margin only where MatchScore orders results; manual sorts strict | §1 (SPEC §5.4) |
| 3, 4 | Event schema version; late-arrival cutoff and server `received_at` | SPEC §41.3–41.6 |
| 5 | Engagement score of a visit | §2a |
| 6 | Learned budget ceiling (`τ_up`) | §1 |
| 7, 11 | Location: weighted mean over active terms, no learned `a` in the default order, input combinations, market term | §1 |
| 8 | Area: 5 % in both directions | §1 |
| 9, 10 | Facade direction; land frontage and shape | §1 |
| 12 | Factor register of the hedonic model, keep-or-remove rule | §3, §10 |
| 13 | Nine new property fields | SPEC §4.1 |
| 14 | Amenities: flat top, cut-off at 3τ, "away" categories, main road | §1 |
| 15 | Learning limits: location without `a`, trust capped at 0.8, no cross-visitor signal, trending rail | §2 |
| 16 | Predicting the visitor's next step | §2b, §10 |
| 17 | Leave-one-out, cleaning, scales by type, administrative-price anchor and ratio study | §3, §10 |
| 18 | DLS parcel data mandatory for land, houses and villas in Jordan | SPEC §2.4, §4.1 |
| 19 | OpportunityScore: μ12, review of prices far below value, momentum by hierarchy, display switches, investor interest out | §4 |
| 20 | Price review for outliers | §3, §4, §10 |
| 21 | Contracted rent, 16 % rent tax, discount rate, LTV on min(P, V), scenarios | §4, §5 |
| 22 | Quarterly index, demand, competitiveness minimum, censored price–time curve, lister concentration cap | §4, §6 |
| 23 | Archive deals from real estate companies | §3, §6, §10 |
| 24 | Exchange: closing-basis value, indicative cash, fees, locking, 72-hour acceptance, privacy | §7 |
| 25 | Where to live: travel mode, zones and margin, distinct areas, optional anchors | §8 |
| 26 | Optimisers: MMR scope, portfolio inputs and profiles, offer gate and pre-gate range, viewing time by type | §9 |
| 27 | Backtesting: segments, bootstrap, quarterly origin, which deals count, NDCG relevance | §10 |
| 28 | Next best action: eligibility, priority, reaction rule instead of caps, learning gate, exposure audit | SPEC §41.8 |

**This PR changes documentation only.** The reference code (`server/modules/intelligence/reference/`) and its hand-computed tests still implement v7 / v7.1 on every point above; they are updated in the first PR that touches each file (OR-1 for `matchScore.ts`, `bestFit.ts`, `learning.ts` and `exchange.ts`, 12b for `valuation.ts`, OR-2 / OR-3 for `financial.ts`, `opportunity.ts`, `market.ts` and `optimization.ts`, the backtest PR for `backtest.ts`), as in §13. Until then this sheet, not the code, is the specification.
