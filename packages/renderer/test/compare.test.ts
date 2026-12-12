import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { ComparisonError, getComparisonMetric, lockComparisonScales } from "../src/compare";
import type { WorldSpec } from "@fathom/spec";

const fixture = JSON.parse(readFileSync(new URL("../../spec/fixtures/count_file.json", import.meta.url), "utf8")) as WorldSpec;

describe("locked comparison scales", () => {
  it("rebuilds both count layouts using the same grouping factor", () => {
    const left = structuredClone(fixture);
    left.id = "count-left";
    left.quantity = { ...left.quantity, value: 1_000, siValue: 1_000 };
    left.encoding.layout = { ...left.encoding.layout, itemsRepresented: 1_000, itemsRendered: 5, itemsPerRendered: 200 };
    left.encoding.scale = { factor: 200, isOneToOne: false, statement: "1 marker = 200 items" };
    const right = structuredClone(left);
    right.id = "count-right";
    right.quantity = { ...right.quantity, value: 10_000, siValue: 10_000 };
    right.encoding.layout = { ...right.encoding.layout, itemsRepresented: 10_000, itemsRendered: 1, itemsPerRendered: 10_000 };
    right.encoding.scale = { factor: 10_000, isOneToOne: false, statement: "1 marker = 10,000 items" };
    const locked = lockComparisonScales(left, right);
    expect(locked.commonScale).toBe(10_000);
    expect(locked.left.encoding.scale.factor).toBe(locked.right.encoding.scale.factor);
    expect(locked.left.encoding.layout.itemsPerRendered).toBe(10_000);
    expect(locked.right.encoding.layout.itemsPerRendered).toBe(10_000);
    expect(locked.left.encoding.layout.itemsRendered).toBe(1);
    expect(locked.right.encoding.layout.itemsRendered).toBe(1);
    expect(locked.left.walk.estimatedSeconds).toBe(locked.left.encoding.layout.pathLengthM / 1.4);
    expect(locked.notice).toMatch(/same scale/i);
  });

  it("compresses a shared solid footprint while preserving its vertical reference", () => {
    const natural = structuredClone(fixture);
    natural.id = "volume-natural";
    natural.quantity = { ...natural.quantity, value: 8_000, unit: "m³", siValue: 8_000, siUnit: "m3", dimension: "volume" };
    natural.encoding.metaphor = "volume_solid";
    natural.encoding.layout.solid = { widthM: 20, depthM: 10, heightM: 5 };
    const scaled = structuredClone(natural);
    scaled.id = "volume-scaled";
    scaled.encoding.scale = { factor: 4, isOneToOne: false, statement: "4:1 linear scale" };
    scaled.encoding.layout.solid = { widthM: 20, depthM: 10, heightM: 5 };
    const locked = lockComparisonScales(natural, scaled);
    expect(locked.left.encoding.layout.solid).toEqual({ widthM: 5, depthM: 2.5, heightM: 5 });
    expect(locked.left.encoding.scale.factor).toBe(4);
    expect(locked.right.encoding.scale.factor).toBe(4);
  });

  it("rejects incompatible scale kinds and self comparison", () => {
    const volume = structuredClone(fixture);
    volume.id = "volume";
    volume.quantity = { ...volume.quantity, unit: "m³", siUnit: "m3", dimension: "volume" };
    volume.encoding.metaphor = "volume_solid";
    volume.encoding.layout.solid = { widthM: 2, depthM: 2, heightM: 2 };
    expect(() => lockComparisonScales(fixture, volume)).toThrow(ComparisonError);
    expect(() => lockComparisonScales(fixture, fixture)).toThrow(/different worlds/i);
  });

  it("converts sourced mass to volume for numeric comparisons", () => {
    const mass = structuredClone(fixture);
    mass.id = "mass";
    mass.quantity = { ...mass.quantity, value: 1_050_000_000, unit: "tonnes", siValue: 1_050_000_000_000, siUnit: "kg", dimension: "mass" };
    mass.assumptions = [{ key: "bulk_density_kg_m3", value: 120, unit: "kg/m³", note: "Sourced bulk density.", sourceIndex: 0 }];
    mass.encoding.metaphor = "volume_solid";
    mass.encoding.scale = { factor: 1, isOneToOne: true, statement: "1:1" };
    mass.encoding.layout.solid = { widthM: 100, depthM: 100, heightM: 875 };
    const volume = structuredClone(mass);
    volume.id = "volume";
    volume.quantity = { ...volume.quantity, value: 4_170_000_000_000, unit: "m³", siValue: 4_170_000_000_000, siUnit: "m3", dimension: "volume" };
    volume.assumptions = [];
    const metric = getComparisonMetric(mass, volume);
    expect(metric.unit).toBe("m³");
    expect(metric.lane2 / metric.lane1).toBeCloseTo(476.57, 1);
  });

  it("locks a sourced money equivalence and a count to the same grouping", () => {
    const money = structuredClone(fixture);
    money.id = "money-coins";
    money.quantity = { ...money.quantity, value: 10_000, unit: "USD", siValue: 10_000, siUnit: "USD", dimension: "money" };
    money.encoding.metaphor = "money_equivalence";
    money.assumptions = [
      { key: "unit_price", value: 1, unit: "coin", note: "A sourced one-dollar coin.", sourceIndex: 0 },
      { key: "item_depth_m", value: 0.002, unit: "m", note: "The sourced coin thickness.", sourceIndex: 0 }
    ];
    const count = structuredClone(fixture);
    count.id = "count-visitors";
    const locked = lockComparisonScales(money, count);
    expect(locked.scaleKind).toBe("grouping");
    expect(locked.left.encoding.scale.factor).toBe(locked.right.encoding.scale.factor);
    expect(locked.left.encoding.layout.itemsPerRendered).toBe(locked.right.encoding.layout.itemsPerRendered);
  });
});
