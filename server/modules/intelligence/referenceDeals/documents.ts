import { AlignmentType, BorderStyle, Document, Footer, Header, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } from "docx";
import { DEAL_COLUMNS, SHARING_TERMS_VERSION, type DealColumn } from "../../../../app/modules/intelligence/shared";
import { columnLetter, writeXlsx, type SheetSpec } from "./xlsxWriter";

/**
 * The printable Word form and the Excel template for partner offices (SPEC §28.9). Both are built from
 * `DEAL_COLUMNS` and the platform's option lists (property types, land zoning, governorates from `admin_areas`), so
 * the paper never drifts from the data entry. Texts come from the platform's i18n through `t` (the caller's language).
 * Staff only: the form carries the office's own details, never a buyer's or seller's.
 */

export type Translate = (key: string, vars?: Record<string, string | number>) => string;

export interface FormOffice {
  nameAr: string;
  nameEn: string | null;
  areaName: string;
  phone: string | null;
}

export interface FormSpec {
  lang: "ar" | "en";
  formNumber: string;
  deals: number;
  office: FormOffice | null;
  periodFrom: string | null;
  periodTo: string | null;
  governorates: string[];
  currency: string;
  /** The terms printed on the cover page, one paragraph each. */
  terms: string[];
}

const FONT = "Arial";
const BOX = "☐";
const BLANK = "....................................";

/** One field's answer area: the options with a box each, or a line to write on. */
export function answerText(col: DealColumn, spec: Pick<FormSpec, "governorates" | "currency">, t: Translate): string {
  if (col.key === "governorate") return spec.governorates.map((g) => `${BOX} ${g}`).join("    ");
  if (col.kind === "enum") return col.values!.map((v) => `${BOX} ${t(`${col.labelPrefix}.${v}`)}`).join("    ");
  if (col.kind === "money") return `${BLANK} ${spec.currency}`;
  if (col.kind === "date") return "..... / ..... / ..........";
  if (col.key === "area_sqm" || col.key === "land_area_sqm") return `${BLANK} m²`;
  return BLANK;
}

export async function buildFormDocx(spec: FormSpec, t: Translate): Promise<Buffer> {
  const rtl = spec.lang === "ar";
  const run = (text: string, opts: { bold?: boolean; size?: number } = {}) =>
    new TextRun({ text, font: FONT, rightToLeft: rtl, bold: opts.bold, boldComplexScript: opts.bold, size: opts.size ?? 21, sizeComplexScript: opts.size ?? 21, language: rtl ? { bidirectional: "ar-JO" } : { value: "en-GB" } });
  const para = (text: string, opts: { bold?: boolean; size?: number; pageBreakBefore?: boolean; center?: boolean; after?: number } = {}) =>
    new Paragraph({
      bidirectional: rtl,
      alignment: opts.center ? AlignmentType.CENTER : AlignmentType.START,
      pageBreakBefore: opts.pageBreakBefore,
      spacing: { after: opts.after ?? 120 },
      children: [run(text, opts)],
    });
  const border = { style: BorderStyle.SINGLE, size: 4, color: "999999" };
  const borders = { top: border, bottom: border, left: border, right: border };
  const table = (rows: Array<[string, string]>) =>
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      visuallyRightToLeft: rtl,
      rows: rows.map(
        ([label, value]) =>
          new TableRow({
            cantSplit: true,
            children: [
              new TableCell({ width: { size: 28, type: WidthType.PERCENTAGE }, borders, children: [para(label, { bold: true, after: 60 })] }),
              new TableCell({ width: { size: 72, type: WidthType.PERCENTAGE }, borders, children: [para(value, { after: 60 })] }),
            ],
          }),
      ),
    });

  const period = (d: string | null) => d ?? "..... / ..... / ..........";
  const officeName = spec.office ? (rtl ? spec.office.nameAr : (spec.office.nameEn ?? spec.office.nameAr)) : BLANK;
  const cover = [
    para(t("referenceDeals.form.title"), { bold: true, size: 32, center: true, after: 200 }),
    para(`${t("referenceDeals.form.formNumber")}: ${spec.formNumber}`, { bold: true, center: true, after: 240 }),
    para(t("referenceDeals.form.officeHeading"), { bold: true, size: 24 }),
    table([
      [t("referenceDeals.form.officeName"), officeName],
      [t("referenceDeals.form.officeArea"), spec.office?.areaName || BLANK],
      [t("referenceDeals.form.officePhone"), spec.office?.phone ?? BLANK],
      [t("referenceDeals.form.period"), `${t("referenceDeals.form.from")} ${period(spec.periodFrom)}    ${t("referenceDeals.form.to")} ${period(spec.periodTo)}`],
      [t("referenceDeals.form.dealCount"), String(spec.deals)],
    ]),
    para("", { after: 120 }),
    para(t("referenceDeals.form.termsHeading", { version: SHARING_TERMS_VERSION }), { bold: true, size: 24 }),
    ...spec.terms.map((term, i) => para(`${i + 1}. ${term}`)),
    para(t("referenceDeals.form.noPersonalData"), { bold: true }),
    para("", { after: 120 }),
    table([
      [t("referenceDeals.form.signatoryRole"), BLANK],
      [t("referenceDeals.form.signature"), BLANK],
      [t("referenceDeals.form.stamp"), "\n\n\n"],
      [t("referenceDeals.form.signedOn"), "..... / ..... / .........."],
    ]),
  ];

  const dealPages = Array.from({ length: spec.deals }, (_, i) => [
    para(t("referenceDeals.form.dealHeading", { n: i + 1, total: spec.deals }), { bold: true, size: 26, pageBreakBefore: true, after: 160 }),
    table(DEAL_COLUMNS.map((col) => [`${t(`referenceDeals.fields.${col.key}`)}${col.required ? " *" : ""}`, answerText(col, spec, t)] as [string, string])),
    para("", { after: 80 }),
    para(t("referenceDeals.form.requiredNote")),
    para(t("referenceDeals.form.noPersonalData"), { bold: true }),
  ]).flat();

  const doc = new Document({
    creator: "Aqarest",
    title: `${t("referenceDeals.form.title")} ${spec.formNumber}`,
    styles: { default: { document: { run: { font: FONT } } } },
    sections: [
      {
        properties: { page: { margin: { top: 900, bottom: 900, left: 900, right: 900 } } },
        headers: { default: new Header({ children: [para(`${t("referenceDeals.form.headerLine")} · ${spec.formNumber}`, { size: 18 })] }) },
        footers: { default: new Footer({ children: [para(t("referenceDeals.form.footerLine"), { size: 16 })] }) },
        children: [...cover, ...dealPages],
      },
    ],
  });
  return Packer.toBuffer(doc);
}

/** The Excel template: a "Deals" sheet with the form's columns and drop-downs, and an "Options" sheet with the lists. */
export function buildTemplateXlsx(spec: { lang: "ar" | "en"; governorates: string[] }, t: Translate): Buffer {
  const header = DEAL_COLUMNS.map((c) => `${t(`referenceDeals.fields.${c.key}`)} (${c.key})`);
  const lists = DEAL_COLUMNS.filter((c) => c.kind === "enum" || c.key === "governorate");
  const optionColumns = lists.map((c) => ({
    col: c,
    values: c.key === "governorate" ? spec.governorates : c.values!.map((v) => `${t(`${c.labelPrefix}.${v}`)} (${v})`),
  }));
  const longest = Math.max(...optionColumns.map((o) => o.values.length));
  const optionRows: string[][] = [optionColumns.map((o) => `${t(`referenceDeals.fields.${o.col.key}`)} (${o.col.key})`)];
  for (let r = 0; r < longest; r++) optionRows.push(optionColumns.map((o) => o.values[r] ?? ""));
  const validations = optionColumns.map((o, i) => {
    const target = columnLetter(DEAL_COLUMNS.indexOf(o.col));
    const source = columnLetter(i);
    return { sqref: `${target}2:${target}501`, source: `Options!$${source}$2:$${source}$${o.values.length + 1}` };
  });
  const deals: SheetSpec = { name: "Deals", rows: [header], rightToLeft: spec.lang === "ar", widths: header.map((h) => Math.min(40, Math.max(14, h.length + 2))), validations, freezeHeader: true };
  const options: SheetSpec = { name: "Options", rows: optionRows, rightToLeft: spec.lang === "ar", widths: optionColumns.map(() => 30) };
  return writeXlsx([deals, options]);
}
