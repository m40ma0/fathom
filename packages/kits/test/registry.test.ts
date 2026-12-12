import { describe, expect, it } from "vitest";
import { getMaterialKit, MATERIAL_KITS } from "../src/registry";

describe("material kit registry", () => {
  it("provides visual kits without inventing density conversions", () => {
    expect(Object.keys(MATERIAL_KITS)).toHaveLength(10);
    expect(getMaterialKit("people_diverse").category).toBe("people");
    expect(getMaterialKit("people_diverse").bulkDensity).toBeUndefined();
  });

  it("lists cited density values for loose plastic and food materials", () => {
    expect(getMaterialKit("plastic_mixed").bulkDensity?.map((item) => item.value)).toEqual([90, 50]);
    expect(getMaterialKit("food_waste_bagged").bulkDensity?.[0]).toMatchObject({ value: 120, unit: "kg/m³", evidenceValues: [120] });
    for (const id of ["plastic_mixed", "food_waste_bagged"] as const) {
      for (const density of getMaterialKit(id).bulkDensity ?? []) expect(density.sourceUrl).toMatch(/^https:\/\//);
    }
  });
});
