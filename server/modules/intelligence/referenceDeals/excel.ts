import { toWesternDigits } from "../../../../app/kernel/shared";
import { DEAL_COLUMNS, type DealColumn } from "../../../../app/modules/intelligence/shared";
import { cellText, excelSerialDate, readXlsx, type Cell } from "../official/xlsx";

/**
 * Reading an office's Excel file (SPEC §28.9): the same columns as the printed form, in any order, found by their
 * header. A header cell is the column key (`deal_type`) or ends with it in brackets (`نوع الصفقة (deal_type)`, as in
 * our template). An option is its key or ends with it in brackets (`بيع (sale)`, as in the template's lists). Area
 * names are matched afterwards by the geo module. Nothing here touches the database.
 */

export interface ExcelRow {
  /** The row number in the sheet (1-based, as Excel shows it). */
  line: number;
  /** Field → raw value, ready for `dealInputSchema` (areas still as names). */
  values: Record<string, string | undefined>;
  /** Field → error code found while reading (a date or option that can't be read). */
  errors: Record<string, string>;
}

export class ExcelReadError extends Error {
  constructor(readonly reason: "not_xlsx" | "no_header" | "too_many_rows") {
    super(reason);
  }
}

export const EXCEL_MAX_ROWS = 500;
const KEY_IN_BRACKETS = /\(\s*([a-z0-9_]+)\s*\)\s*$/i;

export function headerKey(cell: Cell): string | null {
  const text = cellText(cell) || (typeof cell === "number" ? String(cell) : "");
  if (!text) return null;
  const bracket = KEY_IN_BRACKETS.exec(text)?.[1]?.toLowerCase();
  const key = bracket ?? text.toLowerCase();
  return DEAL_COLUMNS.some((c) => c.key === key) ? key : null;
}

/** "YYYY-MM-DD", "D/M/YYYY" (Jordan's order), "D-M-YYYY" or an Excel date serial → "YYYY-MM-DD"; null when unreadable. */
export function readDate(cell: Cell): string | null {
  if (typeof cell === "number" && Number.isFinite(cell) && cell > 20_000 && cell < 80_000) return excelSerialDate(cell);
  const text = toWesternDigits(cellText(cell));
  if (!text) return null;
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text);
  if (m) return `${m[1]}-${m[2]!.padStart(2, "0")}-${m[3]!.padStart(2, "0")}`;
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(text);
  if (m) return `${m[3]}-${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
  return null;
}

function readOption(col: DealColumn, cell: Cell): string | null {
  const text = cellText(cell);
  if (!text) return null;
  const key = (KEY_IN_BRACKETS.exec(text)?.[1] ?? text).toLowerCase().replace(/[\s-]+/g, "_");
  return col.values!.includes(key) ? key : null;
}

const cellString = (cell: Cell): string => (typeof cell === "number" ? String(cell) : typeof cell === "boolean" ? "" : toWesternDigits(cellText(cell)));

/** The deal rows of the first sheet that has a header row (blank rows skipped). */
export function readDealWorkbook(bytes: Buffer): ExcelRow[] {
  let sheets;
  try {
    sheets = readXlsx(bytes);
  } catch {
    throw new ExcelReadError("not_xlsx");
  }
  for (const sheet of sheets) {
    // The header: the first of the first 10 rows with at least 3 known column keys.
    const headerIndex = sheet.rows.slice(0, 10).findIndex((r) => (r ?? []).filter((c) => headerKey(c) !== null).length >= 3);
    if (headerIndex < 0) continue;
    const columns = new Map<number, DealColumn>();
    (sheet.rows[headerIndex] ?? []).forEach((c, i) => {
      const key = headerKey(c);
      const col = DEAL_COLUMNS.find((d) => d.key === key);
      if (col && ![...columns.values()].includes(col)) columns.set(i, col);
    });
    const out: ExcelRow[] = [];
    for (let r = headerIndex + 1; r < sheet.rows.length; r++) {
      const cells = sheet.rows[r] ?? [];
      if (!cells.some((c) => c !== null && cellString(c) !== "")) continue;
      if (out.length >= EXCEL_MAX_ROWS) throw new ExcelReadError("too_many_rows");
      const row: ExcelRow = { line: r + 1, values: {}, errors: {} };
      for (const [i, col] of columns) {
        const cell = cells[i] ?? null;
        if (cell === null || cellString(cell) === "") continue;
        if (col.kind === "date") {
          const d = readDate(cell);
          if (d) row.values[col.field] = d;
          else row.errors[col.field] = "invalid";
        } else if (col.kind === "enum") {
          const v = readOption(col, cell);
          if (v) row.values[col.field] = v;
          else row.errors[col.field] = "invalid";
        } else {
          row.values[col.field] = cellString(cell);
        }
      }
      out.push(row);
    }
    return out;
  }
  throw new ExcelReadError("no_header");
}
