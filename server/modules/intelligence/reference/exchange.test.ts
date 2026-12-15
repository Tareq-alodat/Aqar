import { describe, expect, it } from "vitest";
import { buildEdges, cycleCash, findCycles, selectCycles, type Edge, type ExchangeNode } from "./exchange";

const node = (id: string, value: number, extra: Partial<ExchangeNode> = {}): ExchangeNode => ({ id, value, reliabilityOk: true, maxPay: 1e9, maxReceive: 1e9, ...extra });
const nodes = [node("A", 100), node("B", 110), node("C", 120), node("D", 100), node("E", 50), node("F", 50)];
const edge = (from: string, to: string, match: number): Edge => ({ from, to, match });
// A→B→C→A (3-cycle, match 80 each), A↔D (2-cycle, 70), E↔F (2-cycle, 90).
const edges = [edge("A", "B", 80), edge("B", "C", 80), edge("C", "A", 80), edge("A", "D", 70), edge("D", "A", 70), edge("E", "F", 90), edge("F", "E", 90)];

describe("exchange cycles (SPEC §40.9)", () => {
  it("finds the 3-cycle once, and the cash in it sums to 0", () => {
    const cycles = findCycles(nodes, edges, 3);
    const three = cycles.filter((c) => c.members.length === 3);
    expect(three).toHaveLength(1);
    // A receives B's (110): pays 10; B receives C's (120): pays 10; C receives A's (100): receives 20.
    expect(three[0]!.cash).toEqual({ A: 10, B: 10, C: -20 });
    expect(Object.values(three[0]!.cash).reduce((a, b) => a + b, 0)).toBe(0);
    // weight = 3·0.8 − 0.5·(10/100 + 10/110 + 20/120) = 2.4 − 0.5·0.357576 = 2.221212.
    expect(three[0]!.weight).toBeCloseTo(2.221212, 6);
    expect(cycles).toHaveLength(3); // + A↔D and E↔F
  });
  it("cycle length is capped by the setting", () => {
    expect(findCycles(nodes, edges, 2).every((c) => c.members.length === 2)).toBe(true);
  });
  it("drops a cycle when a party's cash limit is exceeded", () => {
    const limited = nodes.map((n) => (n.id === "B" ? { ...n, maxPay: 5 } : n)); // B would pay 10
    expect(findCycles(limited, edges, 3).some((c) => c.members.length === 3)).toBe(false);
  });
  it("cycleCash always sums to 0", () => {
    const cash = cycleCash(["A", "B", "C", "D"], (id) => ({ A: 3, B: 9, C: 4, D: 8 })[id as "A"]!);
    expect(Object.values(cash).reduce((a, b) => a + b, 0)).toBe(0);
  });
});

describe("selection", () => {
  it("uses each node at most once and maximises the total weight", () => {
    const { chosen, total } = selectCycles(findCycles(nodes, edges, 3));
    const used = chosen.flatMap((c) => c.members);
    expect(new Set(used).size).toBe(used.length); // a node used once
    // A is in the 3-cycle (2.2212) and in A↔D (2·0.7 = 1.4): the 3-cycle wins; E↔F (2·0.9 = 1.8) is disjoint.
    expect(chosen.map((c) => c.members.join("")).sort()).toEqual(["ABC", "EF"]);
    expect(total).toBeCloseTo(2.221212 + 1.8, 6);
  });
});

describe("edges", () => {
  it("need the hard criteria, Match ≥ 60 and reliable valuations on both sides", () => {
    const ns = [node("X", 100), node("Y", 100), node("Z", 100, { reliabilityOk: false })];
    const e = buildEdges(ns, () => true, (i, j) => (i === "X" && j === "Y" ? 59.9 : 60));
    expect(e.map((x) => `${x.from}>${x.to}`)).toEqual(["Y>X"]); // X>Y is 59.9; Z is unreliable
    expect(buildEdges(ns, () => false, () => 100)).toEqual([]);
  });
});
