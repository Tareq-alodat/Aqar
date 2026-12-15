import type { HttpClient } from "../ingest";
import { postOk, sha256 } from "./common";

/**
 * The Department of Statistics PxWeb API (`jorinfo.dos.gov.jo/Databank/api/v1/en/DOS_Database/<folder>/<table>`), read as
 * JSON-stat 1.0 (`"format": "json-stat"`). Seen on the real server (2026-12-12): its `json-stat2` output is broken (every
 * query answers a single value of 1.0), so it is never used; the folders are numbered (`15`, `19`); `updated` in the
 * answer is the time of the query, not of the data.
 */

export interface JsonStatDim {
  /** Category codes in index order. */
  codes: string[];
  labels: Record<string, string>;
}
export interface JsonStatTable {
  ids: string[];
  sizes: number[];
  dims: Record<string, JsonStatDim>;
  values: Array<number | null>;
  label: string;
  /** The value at the given category code of every dimension; undefined for an unknown code. */
  at(sel: Record<string, string>): number | null | undefined;
}

type Raw = {
  dataset?: {
    dimension?: Record<string, unknown> & { id?: string[]; size?: number[] };
    value?: Array<number | null> | Record<string, number | null>;
    label?: string;
    updated?: string;
  };
};

/** Reads a JSON-stat 1.0 answer; throws when its shape is not the one the API serves. */
export function parseJsonStat(text: string): JsonStatTable {
  const raw = JSON.parse(text) as Raw;
  const ds = raw.dataset;
  const ids = ds?.dimension?.id;
  const sizes = ds?.dimension?.size;
  if (!ds || !Array.isArray(ids) || !Array.isArray(sizes) || ids.length !== sizes.length) throw new Error("not a JSON-stat 1.0 dataset");
  const dims: Record<string, JsonStatDim> = {};
  ids.forEach((id, i) => {
    const cat = (ds.dimension![id] as { category?: { index?: unknown; label?: Record<string, string> } } | undefined)?.category;
    const index = cat?.index;
    const codes = Array.isArray(index)
      ? (index as string[])
      : index && typeof index === "object"
        ? Object.entries(index as Record<string, number>).sort((a, b) => a[1] - b[1]).map(([k]) => k)
        : cat?.label ? Object.keys(cat.label) : [];
    if (codes.length !== sizes[i]) throw new Error(`dimension ${id}: ${codes.length} categories, size says ${sizes[i]}`);
    dims[id] = { codes, labels: cat?.label ?? {} };
  });
  const total = sizes.reduce((a, b) => a * b, 1);
  const values: Array<number | null> = Array.isArray(ds.value) ? ds.value : Array.from({ length: total }, (_, k) => (ds.value as Record<string, number | null> | undefined)?.[String(k)] ?? null);
  if (values.length !== total) throw new Error(`${values.length} values for ${total} cells`);
  const at = (sel: Record<string, string>) => {
    let k = 0;
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i]!;
      const pos = dims[id]!.codes.indexOf(sel[id] ?? "");
      if (pos < 0) return undefined;
      k = k * sizes[i]! + pos;
    }
    return values[k];
  };
  return { ids, sizes, dims, values, label: ds.label ?? "", at };
}

/**
 * The bytes kept for a PxWeb answer: as received, but without `updated` (the query time), so the same data has the same hash
 * every day and is not stored again.
 */
export function stableBytes(text: string): Buffer {
  const raw = JSON.parse(text) as Raw;
  if (raw.dataset) delete raw.dataset.updated;
  return Buffer.from(JSON.stringify(raw), "utf8");
}

/** POST a PxWeb query for JSON-stat 1.0 and return the answer's text and its stable bytes / hash. */
export async function queryPxweb(http: HttpClient, url: string, query: Array<{ code: string; values: string[] }>) {
  const res = await postOk(http, url, { query: query.map((q) => ({ code: q.code, selection: { filter: "item", values: q.values } })), response: { format: "json-stat" } });
  const text = res.text();
  const bytes = stableBytes(text);
  return { text, bytes, hash: sha256(bytes) };
}

/** Checks that a dimension has the codes the parser relies on, each with a label that matches (so a renumbered table is refused). */
export function expectCategories(t: JsonStatTable, dim: string, expected: Record<string, RegExp>): void {
  const d = t.dims[dim];
  if (!d) throw new Error(`dimension ${dim} not found`);
  for (const [code, re] of Object.entries(expected)) {
    if (!d.codes.includes(code)) throw new Error(`dimension ${dim}: code ${code} not found`);
    if (!re.test(d.labels[code] ?? "")) throw new Error(`dimension ${dim}: code ${code} is "${d.labels[code] ?? ""}", expected ${re}`);
  }
}
