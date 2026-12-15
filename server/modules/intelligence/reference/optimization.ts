// Optimization (SPEC §40.11): MMR re-ranking, portfolio CVaR, offer optimizer, VRPTW.
// The portfolio and VRPTW here are exhaustive reference solvers for tiny instances; production uses HiGHS / OR-Tools (a small Python service, OR-8).
import { sigmoid } from "./math";

export interface Item { id: string; match: number; lng: number; lat: number; price: number }

/** Great-circle distance in metres. */
export function haversineM(a: { lng: number; lat: number }, b: { lng: number; lat: number }): number {
  const R = 6371008.8;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Sim = 0.6·exp(−d/1500) + 0.4·(1 − min(1, |ln(P_p/P_s)| / ln 2)) */
export const similarity = (p: Item, s: Item): number => 0.6 * Math.exp(-haversineM(p, s) / 1500) + 0.4 * (1 - Math.min(1, Math.abs(Math.log(p.price / s.price)) / Math.LN2));

/** MMR (user opt-in only): argmax λ·M(p) − (1−λ)·max Sim(p,s), λ = 0.75. M is the MatchScore on 0..1. Reorders only; never removes a result. */
export function mmrOrder(items: readonly Item[], lambda = 0.75): string[] {
  const rest = [...items];
  const picked: Item[] = [];
  while (rest.length) {
    let bi = 0;
    let bv = -Infinity;
    rest.forEach((p, i) => {
      const red = picked.length ? Math.max(...picked.map((s) => similarity(p, s))) : 0;
      const v = lambda * (p.match / 100) - (1 - lambda) * red;
      if (v > bv) { bv = v; bi = i; }
    });
    picked.push(rest.splice(bi, 1)[0]!);
  }
  return picked.map((p) => p.id);
}

export interface Candidate { id: string; area: string; cost: number; mu: number; /** R_is: return per scenario */ returns: number[] }

/** CVaR_α of losses over scenarios (empirical): ζ + Σ u_s / ((1−α)S) at the optimal ζ. */
export function cvar(losses: readonly number[], alpha = 0.9): number {
  const S = losses.length;
  const sorted = [...losses].sort((a, b) => a - b);
  const zeta = sorted[Math.min(S - 1, Math.ceil(alpha * S) - 1)]!;
  return zeta + losses.reduce((a, l) => a + Math.max(0, l - zeta), 0) / ((1 - alpha) * S);
}

/** max Σ μ_i z_i − λ_r·CVaR_α(−Σ R_is z_i), Σ TC_i z_i ≤ B, Σ_{i∈a} TC_i z_i ≤ 0.5B, z binary. Exhaustive (≤ 16 candidates). */
export function portfolioBest(cands: readonly Candidate[], budget: number, lambdaR: number, alpha = 0.9): { chosen: string[]; objective: number } {
  const n = cands.length;
  if (n > 16) throw new Error("reference portfolio solver: at most 16 candidates");
  const S = cands[0]?.returns.length ?? 0;
  let best = { chosen: [] as string[], objective: 0 };
  for (let mask = 1; mask < 1 << n; mask++) {
    const sel = cands.filter((_, i) => mask & (1 << i));
    if (sel.reduce((a, c) => a + c.cost, 0) > budget) continue;
    const perArea = new Map<string, number>();
    for (const c of sel) perArea.set(c.area, (perArea.get(c.area) ?? 0) + c.cost);
    if ([...perArea.values()].some((x) => x > 0.5 * budget)) continue;
    const losses = Array.from({ length: S }, (_, s) => -sel.reduce((a, c) => a + c.returns[s]!, 0));
    const obj = sel.reduce((a, c) => a + c.mu, 0) - lambdaR * cvar(losses, alpha);
    if (obj > best.objective) best = { chosen: sel.map((c) => c.id), objective: obj };
  }
  return best;
}

export interface OfferParams { t0: number; t1: number; t2: number; t3: number; t4: number }
/** P_acc(x) = σ(θ0 + θ1·x/V + θ2·x/P_ask + θ3·ln(DOM+1) + θ4·cuts) */
export const acceptProbability = (x: number, V: number, ask: number, dom: number, cuts: number, t: OfferParams): number =>
  sigmoid(t.t0 + t.t1 * (x / V) + t.t2 * (x / ask) + t.t3 * Math.log(dom + 1) + t.t4 * cuts);

/** x* = argmax_{x ≥ r_c·P_ask} P_acc(x)·(U − x), U = min(buyer max budget, interval high). Neither side ever sees the other's limit. */
export function optimalOffer(args: { ask: number; V: number; dom: number; cuts: number; buyerMax: number; intervalHigh: number; minRatio: number; theta: OfferParams; step?: number }): { x: number; expected: number } | null {
  const U = Math.min(args.buyerMax, args.intervalHigh);
  const lo = args.minRatio * args.ask;
  const step = args.step ?? 500;
  let best: { x: number; expected: number } | null = null;
  for (let x = lo; x <= U; x += step) {
    const e = acceptProbability(x, args.V, args.ask, args.dom, args.cuts, args.theta) * (U - x);
    if (!best || e > best.expected) best = { x, expected: e };
  }
  return best;
}

export interface Stop { id: string; earliest: number; latest: number; service?: number }
export const SERVICE_MINUTES = 25;
export const MAX_STOPS = 12;

/** VRPTW for one tour: minimise Σ τ_ij subject to windows a_i ≤ t_i ≤ b_i, service 25 min, total span ≤ H. Exhaustive (≤ 8 stops). Times in minutes. */
export function bestTour(stops: readonly Stop[], travel: (i: string, j: string) => number, start: { time: number; from: string }, horizon: number): { order: string[]; travel: number } | null {
  if (stops.length > 8) throw new Error("reference VRPTW solver: at most 8 stops");
  let best: { order: string[]; travel: number } | null = null;
  const go = (order: Stop[], time: number, at: string, trav: number): void => {
    if (best && trav >= best.travel) return;
    if (order.length === stops.length) { best = { order: order.map((s) => s.id), travel: trav }; return; }
    for (const s of stops) {
      if (order.includes(s)) continue;
      const tau = travel(at, s.id);
      const t = Math.max(time + tau, s.earliest);
      if (t > s.latest) continue;
      const end = t + (s.service ?? SERVICE_MINUTES);
      if (end - start.time > horizon) continue;
      go([...order, s], end, s.id, trav + tau);
    }
  };
  go([], start.time, start.from, 0);
  return best;
}
