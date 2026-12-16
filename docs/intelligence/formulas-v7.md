# Aqar Intelligence — formula sheet v7

The reference implementation is `server/modules/intelligence/reference/` (pure TypeScript, no database, no I/O) with hand-computed tests. SPEC §40 holds the rules; this file is the formulas and the change log. **Every constant below is the v7 default of a per-country versioned setting** (`intelligence_params`: key, country, value, version, effective from), never a constant in production code.

## 0. General

- A missing attribute value is **`v = min(0.5, m)`** with reason code `missing`, where `m` is the median of that criterion's value over the candidate set of the same search; `v = 0.5` where there is no candidate set (a single report, OpportunityScore parts). It is never dropped and renormalised. A criterion is dropped only when the user has no request for it. (**v7.1**, §13: plain 0.5 rewarded leaving out a weak attribute.)
- Prices are averaged, blended and compared in **log space**. Rent is compared monthly.
- `clamp(x, lo, hi)`, `σ(x) = 1/(1+e^−x)`, `Φ` = the standard normal CDF, `Φ⁻¹(0.9) = 1.2816`.

## 1. MatchScore (`matchScore.ts`, `bestFit.ts`)

`MatchScore = 100 · Σ_{k∈K_u} w_k v_k / Σ_{k∈K_u} w_k` over five criteria: price, location, area, amenities, specs. **No** listing-quality, freshness, yield, lister, plan or commission term, ever.

**Price.** `Bt` = the user's budget (rent: monthly).

```
P < 0.8·Bt        v = max(0.85, 1 − 0.15·(0.8·Bt − P)/(0.8·Bt))
0.8·Bt ≤ P ≤ Bt   v = 1
P > Bt            v = max(0, 1 − ((P − Bt)/(δ·Bt))^1.5)
```

δ by purpose: family_home 0.05, investment 0.03, residential_rent 0.05, commercial 0.04. Continuous at 0.8·Bt and at Bt (both 1).

**Location.** `v_loc = 0.45·π + 0.35·exp(−C/25) + 0.20·a`.
- `π` = 1 preferred area, 0.5 adjacent, 0 other.
- `C = Σ ω_j T(p,j) / Σ ω_j`: minutes to the anchors j. Before routing exists, `T ≈ 1.3 · straight-line distance at 30 km/h`, labelled an estimate.
- `a = A_area / max A` (decayed signal sum per area).
- No anchors: drop the C term and divide the rest by 0.65.

**Area.** `v_area = 0.70·min(1, A/A_t) + 0.30·r`; `r = 1` if `b ≥ b_req`, `0.5` if `b = b_req − 1`, else 0. `r` applies only when bedrooms is a **soft** preference; with a hard filter `v_area = min(1, A/A_t)`. Land uses the land area.

**Amenities.** `v_amen = Σ_c (u_c/Σu)·exp(−d_c/τ_c)`; τ in metres: transit 400, supermarket / pharmacy / mosque 500, school 700, park 800, hospital 2500. Nothing within 2 km in a well-covered area → that category scores 0; in a poorly covered OSM area → 0.5 (`missing`).

**Specs.** Buildings: `v_specs = 0.50·exp(−age/25) + 0.30·f + 0.20·e_x`; f: super deluxe 1.0, deluxe 0.8, standard 0.55, unfinished 0.3; `e_x` = share of requested extras present; none requested → drop that term and divide by 0.80. Land: `0.60·z + 0.40·s` (z: zoning in the requested set; s: share of paved road, power, water).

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
τ  = N / (N + 15)
w_eff = (1 − τ)·w_prior + τ·proj(w̃)
```

- **The stored learned state is the raw `w̃`**, initialised to the purpose prior. The floor and the normalisation (`proj`) are applied only where the weights are used (Δ and `w_eff`), never written back. `proj` is the identity on an allowed vector (every weight ≥ 0.02, sum 1), so a prior is never eroded: 60 zero-gradient updates leave it unchanged (test).
- **Position:** ψ uses the 1-based position of **p+**, the engaged item. A click on a lower-ranked item while the user skipped higher-ranked ones is the strong signal and counts more; a click on the first card (ψ = 1) counts least, because users click the top card partly because it is first.

s: card open 1, dwell > 20 s 1, photos 1 (once), save 3, share 3, compare 4, enquiry 6, viewing 8, offer 10; passive signals (card open, dwell, photos) ×0.5 in the investment purpose. A weight the user sets explicitly is used as is and not learned.

## 3. Valuation and rent (`valuation.ts`)

- Hedonic model (ridge first): `ln(P/A) = α_area + xᵀβ + γ_month + ε`.
- Hierarchy: `α_a = n_a/(n_a+10)·ᾱ_a + 10/(n_a+10)·α_parent` (neighbourhood → city → governorate).
- Observation weights by tier: T1 1.0, T2 0.8, T5 0.4. Before enough platform deals, the month effects γ take their priors from the official governorate price index and ARPI (T3).
- **Asking-price observations (v7.1):** a T5 observation uses the listing's **first** asking price (`price_history`); listings of one property are deduplicated (the §31.2 fingerprints, the OR-0c property match); one observation per property and period.
- Asking → closed gap: `g_a = median ln(P_close / P_ask_first)`, estimated **per days-on-market bucket** `b` (edges are parameters, e.g. < 30, 30–90, 90–180, > 180 days) and shrunk to the area's overall gap (`ĝ_a,b = n_b/(n_b+15)·g_a,b + 15/(n_b+15)·ĝ_a`; v7.1, replacing the last asking price); `ĝ_a = n/(n+15)·g_a + 15/(n+15)·ĝ_parent`; country prior −0.05; `y_close = y_ask + ĝ`.
- Comparables: `ln P̂_c = ln P_c + βᵀ(x_p − x_c) + (I_now − I_tc) + [tier = T5]·ĝ` (an asking-price comparable enters only after the asking → closed gap); `w_c = exp(−d/1000)·exp(−|ln(A_c/A_p)|/0.15)·exp(−age_days/180)·ω_tier`; `V_comps = A_p·exp(weighted median of ln(P̂_c/A_c))`; `N_eff = (Σw)²/Σw²`.
- Blend: `ln V = ω·ln V_comps + (1−ω)·ln V_hed`, `ω = min(0.75, N_eff/8)`.
- Interval: `[V·e^−q_eff, V·e^+q_eff]`, `q_eff = q·sqrt(1 + 1/N_eff)`; `q` = the split-conformal quantile at rank `⌈(n+1)·0.8⌉` of the **scaled** residuals `|ln P − ln V̂| / sqrt(1 + 1/N_eff,i)` on recent held-out deals per type × governorate (**v7.1**: calibrating on raw residuals and then multiplying by `sqrt(1 + 1/N_eff)` over-covers); before 30 calibration deals `q = 1.2816·max(σ, 0.10)`.
- **Basis:** V and its interval are closed-price estimates. An **asking** price is always compared with the asking equivalent `V_ask = V·e^−ĝ` (interval `[low·e^−ĝ, high·e^−ĝ]`), never with V itself; with the prior ĝ = −0.05 the direct comparison would push every listing about 5 % toward "above range".
- Labels below / within / above the range: the asking price against the interval on the asking basis (SPEC §28.2 wording).
- Reliability, with `W = 2·q_eff`: **high** N_eff ≥ 6 and W ≤ 0.25; **medium** N_eff ≥ 3 and W ≤ 0.40; **insufficient** N_eff < 3 and area sample < 10 (numbers NULL by DB CHECK); otherwise **low** (computed). **By design, "high" is unreachable before 30 calibration deals:** the fallback `q = 1.2816·max(σ, 0.10) ≥ 0.128` gives `W = 2·q·sqrt(1 + 1/N_eff) > 0.256 > 0.25` for any N_eff.
- Rent: the same model on `ln(monthly rent / m²)` with its own advertised → contracted gap. Short-term rent is a separate model.

## 4. Opportunity and risk (`opportunity.ts`)

`Opportunity = 100·(0.40·v_value + 0.40·v_yield + 0.20·v_mom)`; a part that cannot be computed is 0.5 with reason `missing` (§0: never dropped and renormalised); NULL when no part can be computed. `v_value = Φ((ln V − ĝ − ln P)/σ_eff)` (asking P against `V·e^−ĝ`), `σ_eff = q_eff/1.2816`; `v_yield = σ((Y_net − Y_ref,area)/0.01)`; `v_mom = clamp((ĝ12 + 0.05)/0.15, 0, 1)` from the hedonic area index. **NULL** if reliability < medium or any risk flag is open. Internal and subscribed-investor wording only.

Risk: six separate indicators, bands low / medium / high / unknown; **overall = worst band, never an average**.
- market: sd of monthly Δln(area index) over 24 months (shrunk) plus upcoming supply from monthly building permits (T3);
- liquidity: `closed/(closed+expired+withdrawn)` in 12 months and median days on market, with DLS monthly sales counts vs stock as the prior (T3);
- vacancy: `DTL/(DTL+365)`;
- valuation uncertainty: W;
- financing: DSCR and LTV;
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
break-even occupancy = (OpEx + Mgmt + Tax + DS)/(12R(1−m))     LTV = L/P
NPV = −CF0 + Σ CF_m/(1+r_m)^m + X_T/(1+r_m)^(12T)
X_T = P(1+g)^T(1−c_exit) − B_T
```

Murabaha / Ijara convert to an equivalent annual rate per product setting; the default rate is the CBJ housing-loan rate (T3). Unlevered and levered flows are kept separate. `g = 0` in the base case unless an explicit scenario or a proven index. **IRR** on the monthly rate: bracket outward from 0 (0, ±0.001, ±0.002, ±0.004, … up to +1 and down to −0.5), then bisect; a non-finite NPV ends the search in that direction and no sign change means "no IRR" (the old lower bound −0.99 underflowed `0.01^m` after ~160 months and returned ≈ 100 %/month on negative-carry deals); annual `= (1+r_m)^12 − 1`; more than one sign change → also MIRR with finance and reinvest rate settings. Rent growth prior = DoS CPI actual-rent YoY (T3).

Scenarios: conservative (rent −10 %, vacancy +5 pts, rate +2 pts, exit −10 %); base; optimistic (rent +8 %, vacancy −2 pts, the user's named g). Monte Carlo (gated, ≥ 24 months area history): correlated annual draws (rent growth, value change, vacancy) via Cholesky, 1,000 trials, P(IRR ≥ target), P10 / P50 / P90. Fees and taxes are dated per-country settings.

## 6. Market index, demand, advertiser pricing (`market.ts`)

- Index: `I_a,t = 100·exp(γ̂_a,t − γ̂_a,base)` (hedonic month effect); median fallback; labelled the asking-price index until deals exist; benchmarked against ARPI for Amman (with permission).
- Demand: `D_a,s = Σ_users max_e c_e·exp(−Δt/30)` (each user once per area × segment; **only users with the `behavior_analytics` consent, or engaged sessions after bot filtering**, v7.1); `R = D/(S+1)`, S = active comparable listings; never shown under 10 distinct users; shrunk to the parent area; WorldPop density per H3 is the prior where no behaviour exists (T4).
- Competitiveness: `100·(1 − F̂(ln(P/V)))`, F̂ over active competing listings; not shown (NULL) when there is no competitor.
- Price–time curve: `logit h_t = α_t + β1·ln(p/V) + β2·ln R + β3·LQ` (weekly discrete-time hazard); `F_T(p) = 1 − Π(1−h_t)`; `p* = argmax p·e^ĝ·F_T(p)` s.t. `F_T(p) ≥ φ` (quick 0.7 @ 60 d, balanced 0.5 @ 90 d, patient 0.3 @ 180 d). Price-cut advice when F conditional on surviving to t0 drops below φ. **Before the gate** (≥ 200 closed or expired outcomes per country): three **asking-price** ranges only, centred on `V_a = V·e^−ĝ` — quick `[V_a·e^−q, V_a]`, balanced `[V_a·e^−q/2, V_a·e^q/2]`, patient `[V_a, V_a·e^q]`. Expected negotiation range = 25th–75th percentile of the area gap, only with ≥ 20 deals.

## 7. Multi-party exchange (`exchange.ts`)

Edge `i→j` iff `o_j` meets i's hard criteria, `Match_i(o_j) ≥ 60`, and both valuations have reliability ≥ medium. **Swap match (v7.1):** `Match_i` is MatchScore with i's stated weights only (no learned weights) and **without the price criterion** (renormalised over the other four requested criteria, as for any criterion the user did not request); the cash limits replace the budget. Each node keeps at most its top `K` edges by `Match_i` (default 20). `cash_i = V_succ(i) − V_i` within `[−κ_i_rec, κ_i_pay]`; the cash over a cycle sums to 0. `max Σ_c w_c x_c` s.t. `Σ_{c∋i} x_c ≤ 1`, cycle length ≤ 3 (setting, up to 4), `w_c = Σ Match_i(o_j)/100 − 0.5·Σ |cash_i|/V_i`. DFS cycle enumeration + ILP; nightly and on each new exchange listing; proposals to supervisors only; no party is notified before supervisor approval.

## 8. Where to live (`whereToLive.ts`)

`C(z) = (1−ρ)·Σ ω_j T_peak(z,j)/Σ ω_j + ρ·max_j T_peak(z,j)`, ρ = 0.3; ω_j trips per week (work 5, school 5, family 1); `T_peak` = routing time × peak factor 1.3. Zones with ≥ 3 eligible listings in budget, optional `max_j T ≤` the user's limit; the top 5 with each member's time. Anchors are stored only with consent, rounded to 200 m, and never sent to the LLM.

## 9. Optimization (`optimization.ts`)

- **MMR** (user opt-in only): `argmax λ·M(p) − (1−λ)·max_s Sim(p,s)`, λ = 0.75, `Sim = 0.6·exp(−d/1500) + 0.4·(1 − min(1, |ln(P_p/P_s)|/ln 2))`. Reorders only; never removes a qualifying result.
- **Portfolio:** `max Σ μ_i z_i − λ_r(ζ + Σ_s u_s/((1−α)S))`, `u_s ≥ −Σ_i R_is z_i − ζ`, `u_s ≥ 0`, `Σ TC_i z_i ≤ B`, `Σ_{i∈a} TC_i z_i ≤ 0.5B`, z binary, α = 0.9; scenarios share an area shock.
- **Offer optimizer** (gated, ≥ 200 verified offer outcomes): `P_acc(x) = σ(θ0 + θ1·x/V + θ2·x/P_ask + θ3·ln(DOM+1) + θ4·cuts)`; `x* = argmax_{x ≥ r_c·P_ask} P_acc(x)·(U − x)`, `U = min(buyer max budget, interval high)`, `r_c = countries.min_offer_ratio`. Neither side ever sees the other's limit.
- **VRPTW:** `min Σ τ_ij x_ij`, `t_i + s_i + τ_ij ≤ t_j + M(1 − x_ij)`, `a_i ≤ t_i ≤ b_i` (owner ∩ supervisor availability), `t_end − t_start ≤ H`, `s_i = 25 min`, ≤ 12 stops.

The reference code solves the portfolio and the tour by exhaustive search for tiny instances only; production uses **HiGHS compiled to WebAssembly** for the ILP / MILP (exchange, portfolio) and **exact dynamic programming** for tours of up to 12 stops, in the worker process (SPEC §40.1, decision D9; no Python service). Monte Carlo shrinks the covariance toward a constant correlation and checks positive definiteness before Cholesky.

## 10. Backtesting (`backtest.ts`)

`e = ln(P_actual / V̂)` using the estimate **frozen before the deal date**. Metrics: MdAPE, PPE10, PPE20, bias = median e, 80 % interval coverage (target 0.80 ± 0.03), Brier score for probabilities, NDCG@10 for matching. Rolling-origin holdout. Promotion only if the MdAPE is better on the held-out period, no governorate is worse than a set margin, **and** the candidate's 80 % interval coverage is within 0.80 ± 0.03; rollback kept.

## 11. Points the owner should confirm (found while writing the reference tests)

1. **Fixed (review of 2026-12-12): the BPR normalisation no longer contracts the weights.** The draft `0.02 + 0.90·max(0,w̃)/Σ max(0,w̃)` mapped a valid vector to `0.02 + 0.9·w` and, applied after every update, drifted every profile toward 0.2. Now the raw `w̃` is the stored state and the projection (§2, the identity on a valid vector) is applied only at use.
2. **Tie-break precision:** scores are compared at 4 decimals so that "equal" scores tie (`SCORE_PRECISION`); a setting.
3. **Overall risk with unknown indicators:** the worst *known* band, flagged `incomplete`; `unknown` only when every indicator is unknown.
4. **Reasons / weaknesses** use weights normalised over the requested criteria.
5. **Poor-coverage amenities:** the 0.5 `missing` value applies per category with no place within 2 km.
6. **Also changed in the review of 2026-12-12:** the IRR bracket (§5), ψ on the 1-based position of p+ (§2), asking prices compared with `V·e^−ĝ` (§3, §4, §6), ĝ on T5 comparables (§3), OpportunityScore without renormalisation (§4), management as a share of rent (§5), coverage in the promotion rule (§10), and inputs that used to give NaN now refuse (no anchors → the C term is dropped; no amenity or anchor requested → the caller drops the criterion; no competitor → competitiveness NULL).
7. **Neutrality guard scope:** the reference test proves the ranking reads only the allow-listed input. It cannot prove the criterion values were built without a forbidden field; OR-1 adds that guard where it builds the values from the database row (mutate the forbidden columns, assert identical values, scores and order).
8. **OpportunityScore with every part missing** is NULL rather than a meaningless 50 (an explicit exception to "missing = 0.5", because no part was computed at all).
9. **Price score below 0.8·Bt:** `max(0.85, 1 − 0.15·(0.8·Bt − P)/(0.8·Bt))` never reaches the 0.85 floor for P ≥ 0, so the `max` never binds (the lowest value is 0.85 at P = 0). The intent, that a much cheaper listing never scores below 0.85, holds; confirm it is intended (raised by the 2026-12-14 proposal).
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

