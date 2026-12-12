import { describe, expect, it } from "vitest";
import { normalizeUnit } from "../src/units";
import { solveCountLayout, solvePath } from "../src/solve";
import { encode } from "../src/encode";
import type { Assumption } from "@fathom/spec";

const source = [{ title: "Verified test source", publisher: "Test Publisher", url: "https://example.com/source", retrieved: "2025-01-01", verified: true }];
const q = (dimension: "count" | "length", value: number) => ({ value, unit: dimension === "count" ? "items" : "m", siValue: value, siUnit: dimension === "count" ? "item" : "m", dimension, subject: dimension === "count" ? "test items" : "test length", scope: "test scope" } as const);

describe("unit normalization", () => {
  it("normalizes supported units", () => {
    expect(normalizeUnit(2, "km")).toEqual({ siValue: 2000, siUnit: "m", dimension: "length" });
    expect(normalizeUnit(3, "tonnes")).toEqual({ siValue: 3000, siUnit: "kg", dimension: "mass" });
    expect(normalizeUnit(4, "kWh")).toEqual({ siValue: 14_400_000, siUnit: "J", dimension: "energy" });
    expect(() => normalizeUnit(1, "fathom")).toThrow(/unsupported/i);
  });
});

describe("layout solver", () => {
  it("keeps a natural count path within the budget at 1:1", () => {
    expect(solveCountLayout(30, 0.42).scaleFactor).toBe(1);
  });
  it("widens and groups an oversized count without exceeding the rendered instance ceiling", () => {
    const result = solveCountLayout(800_000, 0.42);
    expect(result.rows).toBeLessThanOrEqual(40);
    expect(result.itemsRendered).toBeLessThanOrEqual(150_000);
    expect(result.itemsRepresented).toBe(800_000);
    expect(result.scaleFactor).toBeGreaterThan(1);
  });
  it("lays population counts out as two parallel lines along a clear walking aisle", () => {
    const population = encode({ value: 783_000_000, unit: "people", siValue: 783_000_000, siUnit: "item", dimension: "count", subject: "hunger", scope: "worldwide, 2022" }, source, [], { id: "hunger-count" });
    expect(population.encoding.layout.rows).toBe(2);
    expect(population.encoding.layout.pathLengthM).toBeLessThanOrEqual(252);
    expect(population.encoding.layout.itemsRendered).toBe(252);
    expect(population.encoding.scale.statement).toMatch(/2 lines flanking the aisle/i);
    expect(population.encoding.scale.statement).toMatch(/group of 3 figures/i);
    expect(population.encoding.layout.spacingM).toBe(2);
  });
  it("keeps too-short paths at 1:1 and marks them honestly", () => {
    const result = solvePath(1, "short");
    expect(result.scaleFactor).toBe(1);
    expect(result.shortWalkReason).toBe("short");
  });
  it("keeps long duration corridors inside the renderer marker budget", () => {
    const duration = encode(
      { value: 6_000_000, unit: "years", siValue: 6_000_000 * 31_557_600, siUnit: "s", dimension: "duration", subject: "geologic time", scope: "Arizona" },
      source, [], { id: "long-duration" }
    );
    expect(duration.encoding.layout.itemsRendered).toBeLessThanOrEqual(180);
    expect(duration.encoding.scale.statement).toContain("years");
    expect(duration.readout.counterUnit).toBe("years");
    expect(duration.readout.counterPerMetre * duration.encoding.layout.pathLengthM).toBeCloseTo(6_000_000, 4);
  });
  it("keeps duration counters in years across every time-to-distance ladder rung", () => {
    const yearSeconds = 31_557_600;
    for (const years of [1 / 365.25, 1 / 12, 1, 10, 100, 1_000, 10_000, 100_000, 1_000_000, 1_000_000_000]) {
      const spec = encode({ value: years, unit: "years", siValue: years * yearSeconds, siUnit: "s", dimension: "duration", subject: "time", scope: "test scope" }, source, [], { id: `duration-${years}` });
      expect(spec.readout.counterUnit).toBe("years");
      expect(spec.readout.counterPerMetre * spec.encoding.layout.pathLengthM).toBeCloseTo(years, 6);
      expect(spec.encoding.scale.statement).toContain("1 metre");
    }
  });
  it("keeps percentage shares as percentage parts instead of inventing a population count", () => {
    const proportion = encode(
      { value: 56, unit: "percent", siValue: 0.56, siUnit: "ratio", dimension: "proportion", subject: "urban population", scope: "worldwide, 2018", numerator: 56, denominator: 100 },
      source, [], { id: "urban-share" }
    );
    expect(proportion.encoding.scale.statement).toContain("100 equal parts");
    expect(proportion.encoding.scale.statement).not.toContain("100 people");
    expect(proportion.readout.counterUnit).toBe("percentage points");
  });
  it("only adds material time slices to flows", () => {
    const common = { value: 790_000, unit: "tonnes", siValue: 790_000_000, siUnit: "kg", dimension: "mass" as const, subject: "food waste", scope: "Singapore, 2025" };
    const density: Assumption[] = [{ key: "bulk_density_kg_m3", value: 120, unit: "kg/m³", note: "Source-backed density.", sourceIndex: 0 }];
    const stock = encode({ ...common, quantityKind: "stock" }, source, density, { id: "food-stock" });
    const flow = encode({ ...common, quantityKind: "flow" }, source, density, { id: "food-flow" });
    expect(stock.encoding.embodiment.timeSlices).toBeUndefined();
    expect(flow.encoding.embodiment.timeSlices?.count).toBe(365);
  });
  it("counts plastic days by crossed day squares instead of field-width strips", () => {
    const plastic = encode(
      { value: 918_000, unit: "tonnes", siValue: 918_000_000, siUnit: "kg", dimension: "mass", subject: "plastic waste end up ocean", scope: "worldwide, 2019", quantityKind: "flow" },
      source,
      [{ key: "bulk_density_kg_m3", value: 90, unit: "kg/m³", note: "Verified bulk density.", sourceIndex: 0 }],
      { id: "plastic-day-squares" }
    );
    const daySideM = plastic.encoding.embodiment.timeSlices!.sliceSideM;
    expect(plastic.readout.counterUnit).toBe("days of material");
    expect(plastic.readout.counterPerMetre * daySideM).toBeCloseTo(1, 6);
    expect(plastic.readout.counterPerMetre * 14).toBeCloseTo(0.084, 2);
  });
  it("uses the same encoded daily square for every annual wade material", () => {
    const food = encode(
      { value: 790_000, unit: "tonnes", siValue: 790_000_000, siUnit: "kg", dimension: "mass", subject: "food waste", scope: "Singapore, 2025", quantityKind: "flow" },
      source,
      [{ key: "bulk_density_kg_m3", value: 120, unit: "kg/m³", note: "Verified bulk density.", sourceIndex: 0 }],
      { id: "food-waste-day-squares" }
    );
    const dailySide = food.encoding.embodiment.timeSlices!.sliceSideM;
    expect(food.readout.counterUnit).toBe("days of material");
    expect(food.readout.counterPerMetre * dailySide).toBeCloseTo(1, 6);
    expect(food.readout.counterPerMetre * 12.6).toBeCloseTo(0.094, 2);
  });
});

describe("encoder source guard and determinism", () => {
  it("refuses a missing or unverified source", () => {
    expect(() => encode(q("length", 20), [], [])).toThrow(/verified source/i);
    expect(() => encode(q("length", 20), [{ ...source[0]!, verified: false }], [])).toThrow(/verified source/i);
  });
  it("produces stable layouts for the same inputs", () => {
    const first = encode(q("count", 100), source, [], { id: "same" });
    const second = encode(q("count", 100), source, [], { id: "same" });
    expect(first.encoding).toEqual(second.encoding);
    expect(first.walk.speedMps).toBe(1.4);
    expect(first.quantity.quantityKind).toBe("stock");
  });
});
