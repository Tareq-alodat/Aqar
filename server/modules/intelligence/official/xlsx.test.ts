import { readFileSync } from "node:fs";
import path from "node:path";
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { cellText, excelSerialDate, readXlsx } from "./xlsx";

/** The minimal workbook reader of the official-statistics fetchers, on a real CBJ workbook and on hand-made ZIPs. */
describe("xlsx reader", () => {
  it("reads the real CBJ residential price index workbook: shared strings, numbers, and date serials", () => {
    const [sheet, ...rest] = readXlsx(readFileSync(path.join(__dirname, "fixtures/cbj-residential-price-index.xlsx")));
    expect(rest).toHaveLength(0);
    expect(sheet!.name).toBe("Sheet (1)");
    expect(cellText(sheet!.rows[7]![4])).toBe("Amman Apartments");
    expect(sheet!.rows[9]).toEqual(expect.arrayContaining([2023]));
    expect(sheet!.rows.some((r) => r[1] === 44927)).toBe(true); // 2023-01-01
  });
  it("turns Excel serials into plain dates in UTC", () => {
    expect(excelSerialDate(44927)).toBe("2023-01-01");
    expect(excelSerialDate(46140)).toBe("2026-04-28");
    expect(excelSerialDate(46296.75)).toBe("2026-10-01");
  });
  it("reads inline strings, booleans and entities; refuses what is not an xlsx file", () => {
    const zip = (files: Record<string, string>): Buffer => {
      const locals: Buffer[] = [];
      const central: Buffer[] = [];
      let offset = 0;
      for (const [name, text] of Object.entries(files)) {
        const data = deflateRawSync(Buffer.from(text));
        const n = Buffer.from(name);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(8, 8);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(Buffer.byteLength(text), 22);
        local.writeUInt16LE(n.length, 26);
        const c = Buffer.alloc(46);
        c.writeUInt32LE(0x02014b50, 0);
        c.writeUInt16LE(8, 10);
        c.writeUInt32LE(data.length, 20);
        c.writeUInt32LE(Buffer.byteLength(text), 24);
        c.writeUInt16LE(n.length, 28);
        c.writeUInt32LE(offset, 42);
        locals.push(local, n, data);
        central.push(c, n);
        offset += 30 + n.length + data.length;
      }
      const cd = Buffer.concat(central);
      const end = Buffer.alloc(22);
      end.writeUInt32LE(0x06054b50, 0);
      end.writeUInt16LE(Object.keys(files).length, 10);
      end.writeUInt32LE(cd.length, 12);
      end.writeUInt32LE(offset, 16);
      return Buffer.concat([...locals, cd, end]);
    };
    const book = zip({
      "xl/workbook.xml": '<workbook><sheets><sheet name="A &amp; B" sheetId="1" r:id="rId1"/></sheets></workbook>',
      "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
      "xl/worksheets/sheet1.xml": '<worksheet><sheetData><row r="2"><c r="B2" t="inlineStr"><is><t>x &lt; y</t></is></c><c r="C2" t="b"><v>1</v></c><c r="D2"><v>7.5</v></c></row></sheetData></worksheet>',
    });
    expect(readXlsx(book)).toEqual([{ name: "A & B", rows: [[], [null, "x < y", true, 7.5]] }]);
    expect(() => readXlsx(Buffer.from("<html>Expired</html>"))).toThrow(/not an xlsx file/);
  });
});
