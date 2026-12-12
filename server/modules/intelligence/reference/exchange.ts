// Multi-party exchange (SPEC §40.9). Proposals go to supervisors only; no party is notified before supervisor approval.
export interface ExchangeNode {
  id: string;
  /** V_i: valuation of the property the party offers. */
  value: number;
  /** Both valuations must be at least medium reliability for an edge to exist. */
  reliabilityOk: boolean;
  /** κ_pay: most cash the party may pay; κ_rec: most cash the party may receive. */
  maxPay: number;
  maxReceive: number;
}
export interface Edge { from: string; to: string; match: number }

/** Edge i→j iff o_j meets i's hard criteria, Match_i(o_j) ≥ 60 and both valuations are reliable enough. */
export function buildEdges(nodes: readonly ExchangeNode[], hardOk: (i: string, j: string) => boolean, match: (i: string, j: string) => number, minMatch = 60): Edge[] {
  const edges: Edge[] = [];
  for (const a of nodes) for (const b of nodes) {
    if (a.id === b.id || !a.reliabilityOk || !b.reliabilityOk) continue;
    const m = match(a.id, b.id);
    if (hardOk(a.id, b.id) && m >= minMatch) edges.push({ from: a.id, to: b.id, match: m });
  }
  return edges;
}

export interface Cycle { members: string[]; cash: Record<string, number>; weight: number }

/** cash_i = V_succ(i) − V_i (positive: i pays). Always sums to 0 over a cycle. */
export function cycleCash(members: readonly string[], value: (id: string) => number): Record<string, number> {
  const out: Record<string, number> = {};
  members.forEach((id, k) => { out[id] = value(members[(k + 1) % members.length]!) - value(id); });
  return out;
}

/** DFS enumeration of simple cycles of length 2..maxLen, each reported once (started at its smallest node), with the cash and weight rules applied. */
export function findCycles(nodes: readonly ExchangeNode[], edges: readonly Edge[], maxLen = 3): Cycle[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const order = new Map(nodes.map((n, k) => [n.id, k]));
  const out = new Map<string, Edge[]>();
  for (const e of edges) (out.get(e.from) ?? out.set(e.from, []).get(e.from)!).push(e);
  const cycles: Cycle[] = [];
  const visit = (start: string, path: string[], matches: number[]): void => {
    const last = path[path.length - 1]!;
    for (const e of out.get(last) ?? []) {
      if (e.to === start && path.length >= 2) {
        const members = [...path];
        const cash = cycleCash(members, (id) => byId.get(id)!.value);
        const ok = members.every((id) => {
          const n = byId.get(id)!;
          return cash[id]! <= n.maxPay && cash[id]! >= -n.maxReceive;
        });
        if (!ok) continue;
        const ms = [...matches, e.match];
        const weight = ms.reduce((a, m) => a + m / 100, 0) - 0.5 * members.reduce((a, id) => a + Math.abs(cash[id]!) / byId.get(id)!.value, 0);
        cycles.push({ members, cash, weight });
      } else if (path.length < maxLen && !path.includes(e.to) && order.get(e.to)! > order.get(start)!) {
        visit(start, [...path, e.to], [...matches, e.match]);
      }
    }
  };
  for (const n of nodes) visit(n.id, [n.id], []);
  return cycles;
}

/** max Σ w_c x_c  s.t. every node in at most one chosen cycle. Exact branch and bound; the production ILP uses a solver, this is the reference. */
export function selectCycles(cycles: readonly Cycle[]): { chosen: Cycle[]; total: number } {
  const sorted = [...cycles].sort((a, b) => b.weight - a.weight);
  let best = { chosen: [] as Cycle[], total: 0 };
  const go = (k: number, used: Set<string>, chosen: Cycle[], total: number): void => {
    if (total > best.total) best = { chosen: [...chosen], total };
    for (let i = k; i < sorted.length; i++) {
      const c = sorted[i]!;
      if (c.weight <= 0 || c.members.some((m) => used.has(m))) continue;
      c.members.forEach((m) => used.add(m));
      go(i + 1, used, [...chosen, c], total + c.weight);
      c.members.forEach((m) => used.delete(m));
    }
  };
  go(0, new Set(), [], 0);
  return best;
}
