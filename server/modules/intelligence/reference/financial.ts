// Financial engine (SPEC §40.7). Money in the listing's currency, rates as fractions. Fees and taxes are dated per-country settings.
import { mulberry32, percentile } from "./math";


export interface Deal {
  price: number;
  acquisitionCosts: number;
  renovation: number;
  loan: number;
  /** Annual nominal loan rate (Murabaha/Ijara converted to an equivalent annual rate per product setting). */
  annualRate: number;
  years: number;
  monthlyRent: number;
  /** Vacancy as a fraction of the year. */
  vacancy: number;
  opex: number;
  /** Fixed annual management cost. */
  mgmt: number;
  /** Management as a fraction of the rent collected (0 when management is a fixed cost only). Default 0. */
  mgmtRate?: number;
  tax: number;
}

export const totalCost = (d: Deal): number => d.price + d.acquisitionCosts + d.renovation;
export const equity = (d: Deal): number => totalCost(d) - d.loan;
/** NOI = 12R(1−v)(1−m) − OpEx − Mgmt − Tax (annual); m = management as a share of the rent collected (default 0). */
export const noi = (d: Deal): number => 12 * d.monthlyRent * (1 - d.vacancy) * (1 - (d.mgmtRate ?? 0)) - d.opex - d.mgmt - d.tax;
export const grossYield = (d: Deal): number => (12 * d.monthlyRent) / d.price;
/** Cap rate uses the PRICE, yield on cost uses the total cost. */
export const capRate = (d: Deal): number => noi(d) / d.price;
export const yieldOnCost = (d: Deal): number => noi(d) / totalCost(d);

/** PMT = L·i / (1 − (1+i)^−n), i = annual/12, n = years·12. i = 0 → L/n. */
export function monthlyPayment(loan: number, annualRate: number, years: number): number {
  const n = years * 12;
  const i = annualRate / 12;
  return i === 0 ? loan / n : (loan * i) / (1 - (1 + i) ** -n);
}
export const debtService = (d: Deal): number => 12 * monthlyPayment(d.loan, d.annualRate, d.years);
export const dscr = (d: Deal): number => noi(d) / debtService(d);
export const cashOnCash = (d: Deal): number => (noi(d) - debtService(d)) / equity(d);
/** Unlevered payback = TC / NOI. */
export const paybackUnlevered = (d: Deal): number | null => (noi(d) <= 0 ? null : totalCost(d) / noi(d));
/** Levered payback = E / (NOI − DS) — uses EQUITY; null ("no payback") if NOI ≤ DS. */
export function paybackLevered(d: Deal): number | null {
  const free = noi(d) - debtService(d);
  return free <= 0 ? null : equity(d) / free;
}
/** Break-even occupancy = (OpEx + Mgmt + Tax + DS) / (12R·(1−m)): a rent-based management fee scales with occupancy, so it divides; a fixed one adds. */
export const breakEvenOccupancy = (d: Deal): number => (d.opex + d.mgmt + d.tax + debtService(d)) / (12 * d.monthlyRent * (1 - (d.mgmtRate ?? 0)));
export const ltv = (d: Deal): number => d.loan / d.price;

/** NPV of monthly flows [CF0, CF1, …] at monthly rate r_m; CF0 is the (negative) outlay at t = 0. */
export const npv = (cashflows: readonly number[], rm: number): number => cashflows.reduce((a, cf, m) => a + cf / (1 + rm) ** m, 0);

/** X_T = P(1+g)^T(1−c_exit) − B_T  (exit proceeds; B_T the loan balance, 0 unlevered). g = 0 in the base case. */
export const exitProceeds = (price: number, g: number, years: number, exitCost: number, balance: number): number => price * (1 + g) ** years * (1 - exitCost) - balance;

/** Remaining loan balance after m payments. */
export function loanBalance(loan: number, annualRate: number, years: number, paid: number): number {
  const i = annualRate / 12;
  const n = years * 12;
  if (i === 0) return loan * (1 - paid / n);
  const pmt = monthlyPayment(loan, annualRate, years);
  return loan * (1 + i) ** paid - pmt * (((1 + i) ** paid - 1) / i);
}

/**
 * IRR on the monthly rate: bracket outward from 0, then bisect.
 *
 * The bracket is searched on 0, ±0.001, ±0.002, ±0.004, … up to +1 and down to −0.5, nearest to 0 first. The lower
 * bound is −0.5, not −0.99: at r = −0.99 the discount factor 0.01^m underflows to 0 after ~160 months and the NPV turns
 * into ±Infinity or NaN, which used to walk the bisection to the upper bound (a 20-year negative-carry deal came back at
 * ~100 %/month). A non-finite NPV ends the search in that direction ("no bracket"). null when no sign change is found.
 */
export const IRR_MIN = -0.5;
export const IRR_MAX = 1;
export function irrMonthly(cashflows: readonly number[], tol = 1e-12): number | null {
  const f = (r: number) => npv(cashflows, r);
  const f0 = f(0);
  if (!Number.isFinite(f0)) return null;
  if (f0 === 0) return 0;
  const grid = (limit: number, sign: 1 | -1): number[] => {
    const out: number[] = [];
    for (let s = 0.001; s < Math.abs(limit); s *= 2) out.push(sign * s);
    out.push(limit);
    return out;
  };
  const up = grid(IRR_MAX, 1);
  const down = grid(IRR_MIN, -1);
  const sides = [
    { pts: up, prev: 0, fprev: f0, open: true },
    { pts: down, prev: 0, fprev: f0, open: true },
  ];
  let bracket: [number, number, number] | null = null; // lo, hi, f(lo)
  for (let k = 0; k < Math.max(up.length, down.length) && !bracket; k++) {
    for (const side of sides) {
      const r = side.pts[k];
      if (!side.open || r === undefined) continue;
      const fr = f(r);
      if (!Number.isFinite(fr)) {
        side.open = false;
        continue;
      }
      if (fr === 0) return r;
      if (Math.sign(fr) !== Math.sign(side.fprev)) {
        bracket = side.prev < r ? [side.prev, r, side.fprev] : [r, side.prev, fr];
        break;
      }
      side.prev = r;
      side.fprev = fr;
    }
  }
  if (!bracket) return null;
  let [lo, hi, flo] = bracket;
  for (let k = 0; k < 200 && hi - lo > tol; k++) {
    const mid = (lo + hi) / 2;
    const fm = f(mid);
    if (fm === 0) return mid;
    if (Math.sign(fm) !== Math.sign(flo)) hi = mid;
    else {
      lo = mid;
      flo = fm;
    }
  }
  return (lo + hi) / 2;
}
/** annual = (1 + r_m)^12 − 1 */
export const annualise = (rm: number): number => (1 + rm) ** 12 - 1;

export const signChanges = (cashflows: readonly number[]): number => {
  let n = 0;
  let prev = 0;
  for (const cf of cashflows) {
    const s = Math.sign(cf);
    if (s !== 0) {
      if (prev !== 0 && s !== prev) n++;
      prev = s;
    }
  }
  return n;
};

/** MIRR (monthly) with finance and reinvest rates (settings): used when the flows change sign more than once. */
export function mirrMonthly(cashflows: readonly number[], financeRate: number, reinvestRate: number): number | null {
  const n = cashflows.length - 1;
  let fvPos = 0;
  let pvNeg = 0;
  cashflows.forEach((cf, m) => {
    if (cf > 0) fvPos += cf * (1 + reinvestRate) ** (n - m);
    else if (cf < 0) pvNeg += -cf / (1 + financeRate) ** m;
  });
  return fvPos === 0 || pvNeg === 0 ? null : (fvPos / pvNeg) ** (1 / n) - 1;
}

export interface Scenario { rentChange: number; vacancyDelta: number; rateDelta: number; exitChange: number }
/** Conservative: rent −10 %, vacancy +5 pts, rate +2 pts, exit −10 %. Base: no change. Optimistic: rent +8 %, vacancy −2 pts (g is the user's named value). */
export const SCENARIOS: Record<"conservative" | "base" | "optimistic", Scenario> = {
  conservative: { rentChange: -0.1, vacancyDelta: 0.05, rateDelta: 0.02, exitChange: -0.1 },
  base: { rentChange: 0, vacancyDelta: 0, rateDelta: 0, exitChange: 0 },
  optimistic: { rentChange: 0.08, vacancyDelta: -0.02, rateDelta: 0, exitChange: 0 },
};
export function applyScenario(d: Deal, s: Scenario): { deal: Deal; exitFactor: number } {
  return {
    deal: { ...d, monthlyRent: d.monthlyRent * (1 + s.rentChange), vacancy: Math.max(0, d.vacancy + s.vacancyDelta), annualRate: d.annualRate + s.rateDelta },
    exitFactor: 1 + s.exitChange,
  };
}

/** Lower-triangular Cholesky factor of a symmetric positive-definite matrix. */
export function cholesky(a: readonly (readonly number[])[]): number[][] {
  const n = a.length;
  const l = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = a[i]![j]!;
      for (let k = 0; k < j; k++) s -= l[i]![k]! * l[j]![k]!;
      if (i === j) {
        if (s <= 0) throw new Error("cholesky: matrix is not positive definite");
        l[i]![j] = Math.sqrt(s);
      } else l[i]![j] = s / l[j]![j]!;
    }
  }
  return l;
}

/** Correlated standard-normal draws via Box–Muller and the Cholesky factor (gated Monte Carlo, 1,000 trials). */
export function correlatedDraws(corr: readonly (readonly number[])[], trials: number, seed: number): number[][] {
  const L = cholesky(corr);
  const u = mulberry32(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
  return Array.from({ length: trials }, () => {
    const z = L.map(() => normal());
    return L.map((row) => row.reduce((a, c, k) => a + c * z[k]!, 0));
  });
}

/** P(IRR ≥ target) and P10/P50/P90 of simulated annual IRRs. */
export function summariseIrr(irrs: readonly number[], target: number): { pTarget: number; p10: number; p50: number; p90: number } {
  return { pTarget: irrs.filter((x) => x >= target).length / irrs.length, p10: percentile(irrs, 0.1), p50: percentile(irrs, 0.5), p90: percentile(irrs, 0.9) };
}
