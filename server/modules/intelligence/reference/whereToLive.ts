// "Where to live" (SPEC §40.10). Anchors are stored only with consent, rounded to 200 m, and never sent to the LLM.
export interface Trip { weight: number; peakMinutes: number }
export const PEAK_FACTOR = 1.3;
export const RHO = 0.3;
/** Trips per week ω_j by anchor kind. */
export const TRIPS_PER_WEEK = { work: 5, school: 5, family: 1 } as const;

/** C(z) = (1−ρ)·Σ ω_j T_peak(z,j) / Σ ω_j + ρ·max_j T_peak(z,j) */
export function commuteCost(trips: readonly Trip[], rho = RHO): number {
  const w = trips.reduce((a, t) => a + t.weight, 0);
  if (trips.length === 0 || !(w > 0)) throw new Error("commuteCost: at least one anchor with a positive weight is needed");
  return (1 - rho) * (trips.reduce((a, t) => a + t.weight * t.peakMinutes, 0) / w) + rho * Math.max(...trips.map((t) => t.peakMinutes));
}
/** T_peak = routing time × peak factor (1.3). */
export const peakMinutes = (routingMinutes: number): number => routingMinutes * PEAK_FACTOR;

/** Round a coordinate to the 200 m grid before storing (≈ 0.0018° of latitude). */
export const roundToGrid200 = (deg: number): number => Math.round(deg / 0.0018) * 0.0018;

export interface Zone { id: string; eligibleInBudget: number; trips: Trip[] }
/** Zones with ≥ 3 eligible listings in budget (and optionally max_j T ≤ limit), best 5 by C(z). */
export function topZones(zones: readonly Zone[], maxMinutes?: number): { id: string; cost: number }[] {
  return zones
    .filter((z) => z.trips.length > 0 && z.eligibleInBudget >= 3 && (maxMinutes === undefined || Math.max(...z.trips.map((t) => t.peakMinutes)) <= maxMinutes))
    .map((z) => ({ id: z.id, cost: commuteCost(z.trips) }))
    .sort((a, b) => a.cost - b.cost || (a.id < b.id ? -1 : 1))
    .slice(0, 5);
}
