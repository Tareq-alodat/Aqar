import { describe, expect, it } from "vitest";
import { buildingKey, IdentifierError, normalizeIdentifier, type IdentifierScheme } from "./identifierService";

/** The DLS parcel identifier as configured by migration `…_review_tools_dls` (SPEC §2.4). */
const parcel: IdentifierScheme = {
  key: "jo_land_parcel",
  pattern: null,
  strip_leading_zeros: false,
  group_parts: 1,
  parts: [
    { key: "directorate_name", label_ar: "", label_en: "", required: false, numeric: false, required_group: "directorate" },
    { key: "directorate_no", label_ar: "", label_en: "", required: false, numeric: true, required_group: "directorate" },
    { key: "village_name", label_ar: "", label_en: "", required: false, numeric: false },
    { key: "village_no", label_ar: "", label_en: "", required: true, numeric: true, width: 4, in_key: true },
    { key: "basin_name", label_ar: "", label_en: "", required: false, numeric: false },
    { key: "basin_no", label_ar: "", label_en: "", required: true, numeric: true, width: 3, in_key: true },
    { key: "hay_name", label_ar: "", label_en: "", required: false, numeric: false },
    { key: "hay_no", label_ar: "", label_en: "", required: false, numeric: true, width: 3, in_key: true, default: "000" },
    { key: "parcel_no", label_ar: "", label_en: "", required: true, numeric: true, width: 5, in_key: true },
    { key: "apartment", label_ar: "", label_en: "", required: false, numeric: true },
  ],
};

const paci: IdentifierScheme = { key: "kw_paci", pattern: "^[0-9]{6,12}$", strip_leading_zeros: false, parts: null, group_parts: null };
const saudi: IdentifierScheme = { key: "sa_national_address", pattern: "^[A-Z]{4}[0-9]{4}$", strip_leading_zeros: false, parts: null, group_parts: null };

const land = { directorate_name: "عمان الغربية", village_name: "خلدا", village_no: "179", basin_name: "الرونق", basin_no: "9", parcel_no: "42" };

describe("jo_land_parcel: the DLS parcel key (SPEC §2.4)", () => {
  it("is village(4) + basin(3) + hay(3) + parcel(5), zero-padded; hay defaults to 000", () => {
    const n = normalizeIdentifier(parcel, land, "land");
    expect(n.value_normalized).toBe("017900900000042");
    expect(n.parts).toEqual({ directorate_name: "عمان الغربية", village_name: "خلدا", village_no: "0179", basin_name: "الرونق", basin_no: "009", hay_no: "000", parcel_no: "00042" });
    // The default hay is not shown in the display value.
    expect(n.value).toBe("عمان الغربية / خلدا / 0179 / الرونق / 009 / 00042");
  });

  it("names don't change the key; Arabic-Indic digits and padding are equal", () => {
    const a = normalizeIdentifier(parcel, land, "land");
    const b = normalizeIdentifier(parcel, { directorate_no: "11", village_no: "٠١٧٩", basin_no: "٠٠٩", hay_no: "000", parcel_no: "٤٢" }, "land");
    expect(b.value_normalized).toBe(a.value_normalized);
  });

  it("the directorate is required as a name or a number", () => {
    const { directorate_name: _, ...noDirectorate } = land;
    expect(() => normalizeIdentifier(parcel, noDirectorate, "land")).toThrow(expect.objectContaining({ code: "required", part: "directorate_name" }));
    expect(normalizeIdentifier(parcel, { ...noDirectorate, directorate_no: "11" }, "land").parts?.directorate_no).toBe("11");
  });

  it("numbers are required; names are optional", () => {
    expect(() => normalizeIdentifier(parcel, { ...land, basin_no: " " }, "land")).toThrow(expect.objectContaining({ code: "required", part: "basin_no" }));
    expect(normalizeIdentifier(parcel, { directorate_no: "3", village_no: "1", basin_no: "2", parcel_no: "3" }, "land").value_normalized).toBe("000100200000003");
  });

  it("refuses numbers longer than their width, letters and the separator", () => {
    expect(() => normalizeIdentifier(parcel, { ...land, village_no: "12345" }, "land")).toThrow(expect.objectContaining({ code: "invalid", part: "village_no" }));
    expect(() => normalizeIdentifier(parcel, { ...land, parcel_no: "12a" }, "land")).toThrow(expect.objectContaining({ code: "invalid", part: "parcel_no" }));
    expect(() => normalizeIdentifier(parcel, { ...land, village_name: "a/b" }, "land")).toThrow(expect.objectContaining({ code: "invalid", part: "village_name" }));
  });

  it("units in a building need the apartment number, after the key; other types may not have one", () => {
    expect(() => normalizeIdentifier(parcel, land, "apartment")).toThrow(expect.objectContaining({ code: "required", part: "apartment" }));
    expect(normalizeIdentifier(parcel, { ...land, apartment: "007" }, "apartment").value_normalized).toBe("017900900000042/7");
    expect(normalizeIdentifier(parcel, { ...land, apartment: "12" }, "office").value_normalized).toBe("017900900000042/12");
    expect(() => normalizeIdentifier(parcel, { ...land, apartment: "7" }, "villa")).toThrow(expect.objectContaining({ code: "not_allowed", part: "apartment" }));
  });

  it("rejects a plain string", () => {
    expect(() => normalizeIdentifier(parcel, "017900900000042", "land")).toThrow(IdentifierError);
  });
});

describe("buildingKey", () => {
  it("is the parcel key (the part before the apartment)", () => {
    expect(buildingKey(parcel, "017900900000042/7")).toBe("017900900000042");
    expect(buildingKey(parcel, "017900900000042")).toBe("017900900000042");
  });

  it("is null for schemes without grouping", () => {
    expect(buildingKey(paci, "123456")).toBeNull();
  });
});

describe("single-part schemes", () => {
  it("kw_paci keeps leading zeros and strips spaces", () => {
    expect(normalizeIdentifier(paci, " 0012 3456 ")).toEqual({ value: "0012 3456", value_normalized: "00123456" });
  });

  it("kw_paci accepts Arabic-Indic digits", () => {
    expect(normalizeIdentifier(paci, "١٢٣٤٥٦٧٨").value_normalized).toBe("12345678");
  });

  it("sa_national_address uppercases", () => {
    expect(normalizeIdentifier(saudi, "rrrd 2929").value_normalized).toBe("RRRD2929");
  });

  it("rejects values that do not match the pattern", () => {
    expect(() => normalizeIdentifier(paci, "12")).toThrow(expect.objectContaining({ code: "invalid" }));
    expect(() => normalizeIdentifier(saudi, "RRR2929")).toThrow(IdentifierError);
  });
});
