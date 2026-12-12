import { inflateRawSync } from "node:zlib";

/**
 * A minimal, dependency-free reader for the official statistics workbooks (SPEC §40.15): the cell values of every sheet,
 * nothing else (no styles, no formulas). Dates come back as the Excel serial number they are stored as; `excelSerialDate`
 * turns one into a plain "YYYY-MM-DD" string (no time zone involved).
 *
 * Only what real .xlsx files use: a ZIP without ZIP64, entries stored or deflated, shared / inline / formula strings,
 * numbers and booleans. Anything else throws, so the caller skips the file.
 */

export type Cell = string | number | boolean | null;
export interface Sheet {
  name: string;
  /** rows[r][c], 0-based (row 1 / column A is [0][0]); missing cells are null. */
  rows: Cell[][];
}

/** Uncompressed size cap per entry: a workbook that inflates past it is refused (zip bomb guard). */
const MAX_ENTRY_BYTES = 200 * 1024 * 1024;

function unzip(bytes: Buffer): Map<string, Buffer> {
  // End of central directory: the last 0x06054b50 within the final 64 KiB + 22 bytes.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
    if (bytes.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("not an xlsx file (no ZIP directory)");
  const count = bytes.readUInt16LE(eocd + 10);
  let p = bytes.readUInt32LE(eocd + 16);
  if (count === 0xffff || p === 0xffffffff) throw new Error("ZIP64 workbooks are not supported");
  const out = new Map<string, Buffer>();
  for (let n = 0; n < count; n++) {
    if (bytes.readUInt32LE(p) !== 0x02014b50) throw new Error("broken ZIP directory");
    const method = bytes.readUInt16LE(p + 10);
    const compressed = bytes.readUInt32LE(p + 20);
    const size = bytes.readUInt32LE(p + 24);
    const nameLen = bytes.readUInt16LE(p + 28);
    const extraLen = bytes.readUInt16LE(p + 30);
    const commentLen = bytes.readUInt16LE(p + 32);
    const local = bytes.readUInt32LE(p + 42);
    const name = bytes.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    p += 46 + nameLen + extraLen + commentLen;
    if (bytes.readUInt32LE(local) !== 0x04034b50) throw new Error(`broken ZIP entry ${name}`);
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const data = bytes.subarray(start, start + compressed);
    if (size > MAX_ENTRY_BYTES) throw new Error(`${name} is too large`);
    if (method === 0) out.set(name, data);
    else if (method === 8) out.set(name, inflateRawSync(data, { maxOutputLength: MAX_ENTRY_BYTES }));
    else throw new Error(`unsupported ZIP compression ${method} in ${name}`);
  }
  return out;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s: string): string =>
  s
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e: string) =>
      e[0] === "#" ? String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e]!,
    );
/** The text of a string item: every <t> run, without phonetic runs (<rPh>). */
const itemText = (xml: string): string =>
  [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decode(m[1]!)).join("");

/** "AB" → 27 (0-based column index). */
const columnIndex = (letters: string): number => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

function readSheet(xml: string, shared: readonly string[]): Cell[][] {
  const rows: Cell[][] = [];
  for (const row of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = Number(/\br="(\d+)"/.exec(row[1]!)?.[1] ?? rows.length + 1) - 1;
    const cells: Cell[] = [];
    let next = 0;
    for (const c of (row[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1]!;
      const ref = /\br="([A-Z]+)\d+"/.exec(attrs)?.[1];
      const col = ref ? columnIndex(ref) : next;
      next = col + 1;
      const type = /\bt="(\w+)"/.exec(attrs)?.[1] ?? "n";
      const body = c[2] ?? "";
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let value: Cell;
      if (type === "s") value = v === undefined ? null : (shared[Number(v)] ?? null);
      else if (type === "inlineStr") value = itemText(/<is>([\s\S]*?)<\/is>/.exec(body)?.[1] ?? "");
      else if (type === "str") value = v === undefined ? null : decode(v);
      else if (type === "b") value = v === undefined ? null : v === "1";
      else if (type === "e") value = null;
      else value = v === undefined || v === "" ? null : Number(v);
      while (cells.length < col) cells.push(null);
      cells[col] = value;
    }
    while (rows.length < r) rows.push([]);
    rows[r] = cells;
  }
  return rows;
}

/** Every sheet of the workbook, in workbook order. */
export function readXlsx(bytes: Buffer): Sheet[] {
  const files = unzip(bytes);
  const text = (name: string): string | null => files.get(name)?.toString("utf8") ?? null;
  const workbook = text("xl/workbook.xml");
  const rels = text("xl/_rels/workbook.xml.rels");
  if (!workbook || !rels) throw new Error("not an xlsx file (no workbook)");
  const shared = [...(text("xl/sharedStrings.xml") ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => itemText(m[1]!));
  const targets = new Map([...rels.matchAll(/<Relationship\b([^>]*)\/?>/g)].map((m) => [/\bId="([^"]+)"/.exec(m[1]!)?.[1], /\bTarget="([^"]+)"/.exec(m[1]!)?.[1]] as const));
  return [...workbook.matchAll(/<sheet\b([^>]*)\/?>/g)].map((m) => {
    const name = decode(/\bname="([^"]*)"/.exec(m[1]!)?.[1] ?? "");
    const target = targets.get(/\br:id="([^"]+)"/.exec(m[1]!)?.[1]);
    if (!target) throw new Error(`sheet ${name}: no part`);
    const path = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
    const xml = text(path);
    if (xml === null) throw new Error(`sheet ${name}: missing ${path}`);
    return { name, rows: readSheet(xml, shared) };
  });
}

/** An Excel date serial (1900 date system) → "YYYY-MM-DD", computed in UTC so no time zone can shift the day. */
export function excelSerialDate(serial: number): string {
  return new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000).toISOString().slice(0, 10);
}

/** A cell's text, trimmed, with runs of whitespace (incl. no-break spaces and new lines) as one space. */
export const cellText = (c: Cell | undefined): string => (typeof c === "string" ? c.replace(/[\s\u00a0]+/g, " ").trim() : "");
