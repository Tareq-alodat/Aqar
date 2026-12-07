import { describe, expect, it } from "vitest";
import { decisionStatus, reviewDecisionColumns, typeCorrectionColumns } from "./listingWriteService";

const trx = { raw: (sql: string) => ({ sql }) };

describe("review decision columns", () => {
  it("publishing keeps the first publication date and resets the reason, the returned fields and the location flag", () => {
    const c = reviewDecisionColumns({ kind: "publish" }, trx as never);
    expect(c).toMatchObject({ status: "published", status_reason: null, returned_fields: null, returned_snapshot: null, needs_location_review: false });
    expect(c.published_at).toEqual({ sql: "COALESCE(published_at, now())" });
  });

  it("rejecting stores the reason and clears the returned fields", () => {
    expect(reviewDecisionColumns({ kind: "reject", reason: "duplicate" }, trx as never)).toEqual({
      status: "rejected",
      status_reason: "duplicate",
      returned_fields: null,
      returned_snapshot: null,
    });
  });

  it("returning stores the reason, the fields and the snapshot as JSON", () => {
    expect(reviewDecisionColumns({ kind: "return", reason: "fix", fields: ["price"], snapshot: { price: 1 } }, trx as never)).toEqual({
      status: "returned",
      status_reason: "fix",
      returned_fields: ["price"],
      returned_snapshot: '{"price":1}',
    });
  });

  it("maps a decision to its status", () => {
    expect(decisionStatus({ kind: "publish" })).toBe("published");
    expect(decisionStatus({ kind: "reject", reason: "x" })).toBe("rejected");
    expect(decisionStatus({ kind: "return", reason: "x", fields: [], snapshot: {} })).toBe("returned");
  });
});

describe("type correction columns", () => {
  it("clears the old type's fields only when the type changes", () => {
    const same = typeCorrectionColumns("apartment", { propertyType: "apartment", landZoning: null });
    expect(same).toEqual({ property_type: "apartment", land_zoning: null, needs_type_review: false });
    const changed = typeCorrectionColumns("apartment", { propertyType: "land", landZoning: null });
    expect(Object.keys(changed).length).toBeGreaterThan(3);
    expect(changed).toMatchObject({ property_type: "land", needs_type_review: false });
  });
});
