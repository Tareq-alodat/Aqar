import { describe, expect, it } from "vitest";
import { DEAL_COLUMNS, dealInputSchema, dealIssueCodes, formatFormNumber, FORM_NUMBER, todayInAmman } from "../../../../app/modules/intelligence/shared";
import { PROPERTY_TYPES } from "../../../../app/modules/listings/shared";
import { readXlsx } from "../official/xlsx";
import { answerText, buildFormDocx, buildTemplateXlsx } from "./documents";
import { readDate, readDealWorkbook } from "./excel";
import { setFeatureFlagRowsForTests } from "../../../kernel";
import { referenceDealsEnabled } from "./flag";
import { writeXlsx } from "./xlsxWriter";
import { inflateRawSync } from "node:zlib";

/** Reference deals (SPEC §28.9): the deal checks, the Excel template and reader, the Word form, the flag. */

const t = (key: string, vars?: Record<string, string | number>) => (vars ? `${key}:${JSON.stringify(vars)}` : key);
const apartment = { dealType: "sale", dealDate: "2026-11-01", propertyType: "apartment", adminAreaId: 5, finalPrice: "85,000", areaSqm: "150", evidenceType: "sale_contract_or_title_deed" };
const issues = (raw: Record<string, unknown>) => {
  const r = dealInputSchema.safeParse(raw);
  return r.success ? {} : dealIssueCodes(r.error);
};

/** The text of one entry of a ZIP (stored or deflated), for checking generated files. */
function zipEntry(zip: Buffer, name: string): string {
  let eocd = zip.length - 22;
  while (zip.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  let p = zip.readUInt32LE(eocd + 16);
  for (let n = 0; n < zip.readUInt16LE(eocd + 10); n++) {
    const method = zip.readUInt16LE(p + 10);
    const size = zip.readUInt32LE(p + 20);
    const nameLen = zip.readUInt16LE(p + 28);
    const local = zip.readUInt32LE(p + 42);
    const entry = zip.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    p += 46 + nameLen + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);
    if (entry !== name) continue;
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + size);
    return (method === 8 ? inflateRawSync(data) : data).toString("utf8");
  }
  throw new Error(`no ${name}`);
}

describe("deal checks", () => {
  it("accepts a complete apartment deal and reads prices with separators and Arabic digits", () => {
    const r = dealInputSchema.parse({ ...apartment, askingPrice: "٩٠٬٠٠٠" });
    expect(r).toMatchObject({ finalPrice: "85000", askingPrice: "90000", areaSqm: 150, paymentMethod: "unknown", buyerCategory: "unknown", verificationStatus: "unverified" });
  });

  it("needs the land area for land and the built area otherwise; options only where the type has them", () => {
    expect(issues({ ...apartment, areaSqm: "" })).toMatchObject({ areaSqm: "required" });
    expect(issues({ ...apartment, propertyType: "land", areaSqm: "", evidenceType: "office_records_only" })).toMatchObject({ landAreaSqm: "required" });
    expect(issues({ ...apartment, landZoning: "residential_a" })).toMatchObject({ landZoning: "not_for_type" });
    expect(issues({ ...apartment, propertyType: "land", landAreaSqm: "500", bedrooms: "3" })).toMatchObject({ bedrooms: "not_for_type" });
    expect(issues({ ...apartment, propertyType: "land", landAreaSqm: "500", landZoning: "residential_b" })).toEqual({});
  });

  it("refuses evidence that doesn't fit the deal, a partial parcel, future dates and contact details in notes", () => {
    expect(issues({ ...apartment, evidenceType: "lease_contract" })).toMatchObject({ evidenceType: "not_for_deal" });
    expect(issues({ ...apartment, dealType: "annual_lease" })).toMatchObject({ evidenceType: "not_for_deal" });
    expect(issues({ ...apartment, parcelVillage: "12", parcelBasin: "3" })).toMatchObject({ parcelNumber: "parcel_incomplete" });
    expect(issues({ ...apartment, dealDate: "2999-01-01" })).toMatchObject({ dealDate: "out_of_range" });
    expect(issues({ ...apartment, dealDate: "2026-02-30" })).toMatchObject({ dealDate: "invalid" });
    expect(issues({ ...apartment, notes: "اتصل على 0791234567" })).toMatchObject({ notes: "contact_details" });
    expect(issues({ ...apartment, finalPrice: "0" })).toMatchObject({ finalPrice: "invalid" });
    expect(issues({ ...apartment, dealType: "" })).toMatchObject({ dealType: expect.any(String) });
  });

  it("formats and checks printed form numbers", () => {
    expect(formatFormNumber(45)).toBe("TX-FORM-000045");
    expect(FORM_NUMBER.test("TX-FORM-000045")).toBe(true);
    expect(FORM_NUMBER.test("TX-FORM-45")).toBe(false);
    expect(todayInAmman(new Date("2026-12-31T22:30:00Z"))).toBe("2027-01-01");
  });
});

describe("Excel template and reader", () => {
  it("the template has every form column (keyed) and drop-downs that read back", () => {
    const bytes = buildTemplateXlsx({ lang: "ar", governorates: ["عمان", "إربد"] }, t);
    const [deals, options] = readXlsx(bytes);
    expect(deals!.name).toBe("Deals");
    expect(deals!.rows[0]).toEqual(DEAL_COLUMNS.map((c) => `referenceDeals.fields.${c.key} (${c.key})`));
    expect(options!.rows.map((r) => r[0]).filter(Boolean)).toContain("referenceDeals.dealTypes.sale (sale)");
    const sheet = zipEntry(bytes, "xl/worksheets/sheet1.xml");
    expect(sheet).toContain('rightToLeft="1"');
    expect(sheet).toContain("<dataValidation type=\"list\"");
    // An empty template has no deal rows.
    expect(readDealWorkbook(bytes)).toEqual([]);
  });

  it("reads rows by header (any order), options by key or 'label (key)', dates in several forms", () => {
    const header = ["notes", "نوع الصفقة (deal_type)", "deal_date", "property_type", "governorate", "area", "final_price", "area_sqm", "evidence_type"];
    const bytes = writeXlsx([
      {
        name: "Sheet1",
        rows: [
          ["Office X deals"],
          header,
          ["", "بيع (sale)", "05/11/2026", "apartment", "عمان", "عبدون", "120000", "180", "sale_contract_or_title_deed"],
          [],
          ["n", "rent", "2026-11-07", "شقة", "Irbid", "", "5000", "100", "lease_contract"],
        ],
      },
    ]);
    const rows = readDealWorkbook(bytes);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ line: 3, errors: {}, values: { dealType: "sale", dealDate: "2026-11-05", propertyType: "apartment", governorate: "عمان", area: "عبدون", finalPrice: "120000", areaSqm: "180" } });
    expect(rows[1]).toMatchObject({ line: 5, errors: { dealType: "invalid", propertyType: "invalid" }, values: { notes: "n", dealDate: "2026-11-07" } });
    expect(readDate(46_000)).toBe("2025-12-09");
    expect(readDate("٢٠٢٦/١١/٠١")).toBe("2026-11-01");
    expect(readDate("yesterday")).toBeNull();
  });

  it("refuses a file that isn't a workbook or has no header", () => {
    expect(() => readDealWorkbook(Buffer.from("not a zip at all, definitely not"))).toThrow("not_xlsx");
    expect(() => readDealWorkbook(writeXlsx([{ name: "S", rows: [["a", "b"]] }]))).toThrow("no_header");
  });
});

describe("Word form", () => {
  it("has a cover page, one page per deal with every option boxed, and the form number on every page", async () => {
    const docx = await buildFormDocx(
      { lang: "ar", formNumber: "TX-FORM-000045", deals: 3, office: { nameAr: "مكتب الاختبار", nameEn: null, areaName: "عبدون", phone: "+962790000123" }, periodFrom: "2026-10-01", periodTo: "2026-10-31", governorates: ["عمان", "إربد"], currency: "JOD", terms: ["term one", "term two"] },
      t,
    );
    const xml = zipEntry(docx, "word/document.xml");
    expect(xml).toContain("TX-FORM-000045");
    expect(xml).toContain("مكتب الاختبار");
    expect(xml).toContain("term two");
    expect(xml.match(/w:pageBreakBefore/g)).toHaveLength(3);
    for (const type of PROPERTY_TYPES) expect(xml).toContain(`☐ propertyTypes.${type}`);
    expect(xml).toContain("☐ إربد");
    expect(xml).toContain("w:bidi");
    expect(xml).not.toMatch(/buyer.?name|seller.?name/i);
    const header = zipEntry(docx, "word/header1.xml");
    expect(header).toContain("TX-FORM-000045");
  });

  it("answer areas: boxes for options, a line with the currency for prices", () => {
    const col = (key: string) => DEAL_COLUMNS.find((c) => c.key === key)!;
    expect(answerText(col("deal_type"), { governorates: [], currency: "JOD" }, t)).toBe("☐ referenceDeals.dealTypes.sale    ☐ referenceDeals.dealTypes.annual_lease    ☐ referenceDeals.dealTypes.investment_lease");
    expect(answerText(col("final_price"), { governorates: [], currency: "JOD" }, t)).toMatch(/\.\.\. JOD$/);
  });
});

describe("flag reference_deals", () => {
  it("follows the reference_deals flag: on by its development default, off with a kill switch", () => {
    expect(referenceDealsEnabled()).toBe(true);
    setFeatureFlagRowsForTests([{ key: "reference_deals", level: "global", levelValue: null, enabled: null, killSwitch: true }]);
    try {
      expect(referenceDealsEnabled()).toBe(false);
    } finally {
      setFeatureFlagRowsForTests();
    }
  });
});
