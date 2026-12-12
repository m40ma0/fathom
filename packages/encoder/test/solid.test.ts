import { describe, expect, it } from "vitest";
import type { Quantity } from "@fathom/spec";
import { encode } from "../src/encode";

const source = [{ title: "Test source", publisher: "Test", url: "https://example.com/source", retrieved: "2026-12-08", verified: true }];

describe("volume and area scale honesty", () => {
  it("uses visibly different solids for million, billion and trillion cubic metres", () => {
    const sizes = [1e6, 1e9, 1e12].map((value) => {
      const quantity: Quantity = { value, unit: "m³", siValue: value, siUnit: "m3", dimension: "volume", subject: "volume", scope: "Earth" };
      return encode(quantity, source, [], { id: "volume-" + value }).encoding.layout.solid!;
    });
    expect(new Set(sizes.map((solid) => solid.widthM + "/" + solid.depthM + "/" + solid.heightM)).size).toBe(3);
  });

  it("states the area ratio whenever its linear path scale changes displayed area", () => {
    const quantity: Quantity = { value: 1e12, unit: "m²", siValue: 1e12, siUnit: "m2", dimension: "area", subject: "land area", scope: "Earth" };
    const spec = encode(quantity, source, [], { id: "large-area" });
    expect(spec.encoding.scale.factor).toBeGreaterThan(1);
    expect(spec.encoding.scale.statement).toMatch(/smaller by area/i);
  });
});
