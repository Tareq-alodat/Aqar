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
  mgmt: number;
  tax: number;
}

export const totalCost = (d: Deal): number => d.price + d.acquisitionCosts + d.renovation;
export const equity = (d: Deal): number => totalCost(d) - d.loan;
/** NOI = 12R(1−v) − OpEx − Mgmt − Tax (annual) */
export const noi = (d: Deal): number => 12 * d.monthlyRent * (1 - d.vacancy) - d.opex - d.mgmt - d.tax;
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
/** Break-even occupancy = (OpEx + Mgmt + Tax + DS) / (12R) */
export const breakEvenOccupancy = (d: Deal): number => (d.opex + d.mgmt + d.tax + debtService(d)) / (12 * d.monthlyRent);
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

/** IRR by bisection on the monthly rate in [−0.99, 1]. null when NPV has no sign change on the interval. */
export function irrMonthly(cashflows: readonly number[], tol = 1e-12): number | null {
  let lo = -0.99;
  let hi = 1;
  let flo = npv(cashflows, lo);
  const fhi = npv(cashflows, hi);
  if (flo === 0) return lo;
  if (fhi === 0) return hi;
  if (flo * fhi > 0) return null;
  for (let k = 0; k < 200 && hi - lo > tol; k++) {
    const mid = (lo + hi) / 2;
    const fm = npv(cashflows, mid);
    if (fm === 0) return mid;
    if (flo * fm < 0) hi = mid;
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
