import { describe, expect, it } from "vitest";
import { MAX_ROWS, type Assumption, type Quantity } from "@fathom/spec";
import { encode } from "../src/encode";
import { validateWorldSpec } from "@fathom/spec";

const source = [{ title: "Generated property test source", publisher: "Test source", url: "https://example.com/property", retrieved: "2025-01-01", verified: true }];
const assumption = (key: string, value: number, unit: string, note: string): Assumption => ({ key, value, unit, note, sourceIndex: 0 });

describe("encoder invariants across dimensions", () => {
  it("validates 1,000 deterministic quantities across all supported dimensions", () => {
    let state = 0x6d2b79f5;
    const random = () => { state = Math.imul(state ^ (state >>> 15), state | 1); state ^= state + Math.imul(state ^ (state >>> 7), state | 61); return ((state ^ (state >>> 14)) >>> 0) / 4294967296; };
    for (let index = 0; index < 1000; index++) {
      const magnitude = 10 ** (-6 + random() * 15);
      const dimension = (["count", "mass", "volume", "area", "length", "duration", "money", "rate", "proportion", "energy"] as const)[index % 10]!;
      let quantity: Quantity;
      let assumptions: Assumption[] = [];
      if (dimension === "count") quantity = { value: Math.max(1, Math.floor(magnitude)), unit: "items", siValue: Math.max(1, Math.floor(magnitude)), siUnit: "item", dimension, subject: "abstract items", scope: "test world, 2025" };
      else if (dimension === "mass") { quantity = { value: magnitude, unit: "kg", siValue: magnitude, siUnit: "kg", dimension, subject: "test material", scope: "test world, 2025" }; assumptions = [assumption("bulk_density_kg_m3", 1000, "kg/m³", "Test density shown only in this property fixture.")]; }
      else if (dimension === "volume") quantity = { value: magnitude, unit: "m³", siValue: magnitude, siUnit: "m3", dimension, subject: "test liquid", scope: "test world, 2025" };
      else if (dimension === "area") quantity = { value: magnitude, unit: "m²", siValue: magnitude, siUnit: "m2", dimension, subject: "test land", scope: "test world, 2025" };
      else if (dimension === "length") quantity = { value: magnitude, unit: "m", siValue: magnitude, siUnit: "m", dimension, subject: "test path", scope: "test world, 2025" };
      else if (dimension === "duration") quantity = { value: magnitude, unit: "s", siValue: magnitude, siUnit: "s", dimension, subject: "test interval", scope: "test world, 2025" };
      else if (dimension === "money") { quantity = { value: magnitude, unit: "USD", siValue: magnitude, siUnit: "USD", dimension, subject: "test budget", scope: "test world, 2025" }; assumptions = [assumption("note_denomination", 100, "USD", "Test note denomination."), assumption("note_area_m2", 0.015, "m²", "Test note area."), assumption("note_thickness_m", 0.0001, "m", "Test note thickness.")]; }
      else if (dimension === "rate") quantity = { value: magnitude, unit: "items/s", siValue: magnitude, siUnit: "item/s", dimension, subject: "test events", scope: "test world, 2025" };
      else if (dimension === "proportion") { const numerator = 1 + Math.floor(random() * 99); quantity = { value: numerator / 100, unit: "ratio", siValue: numerator / 100, siUnit: "ratio", dimension, subject: "test population", scope: "test world, 2025", numerator, denominator: 100 }; }
      else { quantity = { value: magnitude, unit: "J", siValue: magnitude, siUnit: "J", dimension, subject: "test energy", scope: "test world, 2025" }; assumptions = [assumption("energy_density_j_m3", 1_000_000, "J/m³", "Test energy density.")]; }
      const spec = encode(quantity, source, assumptions, { id: `property-${index}` });
      const checked = validateWorldSpec(spec);
      expect(checked.success, `${dimension} case ${index}: ${checked.success ? "" : checked.errors.join("; ")}`).toBe(true);
      expect(spec.encoding.scale.statement.trim()).not.toBe("");
      expect(spec.integrity.alternatives.length, `${dimension} case ${index} is missing a product-level alternative`).toBeGreaterThanOrEqual(1);
      expect(spec.encoding.layout.rows).toBeLessThanOrEqual(MAX_ROWS);
      if (spec.encoding.scale.factor !== 1 && ["volume_solid", "area_ground"].includes(spec.encoding.metaphor)) {
        expect(spec.encoding.scale.statement).toMatch(/smaller by (?:volume|area)/);
      }
      const hasShortWalk = !!spec.encoding.layout.shortWalkReason && (spec.encoding.scale.factor === 1 || dimension === "duration");
      expect(spec.walk.estimatedSeconds >= 15 && spec.walk.estimatedSeconds <= 180 || hasShortWalk, `${dimension} case ${index} produced an unlabelled walk outside budget`).toBe(true);
      if (dimension === "duration") {
        expect(spec.readout.counterUnit, `duration case ${index} has a mismatched counter unit`).toBe("years");
        expect(spec.readout.counterPerMetre * spec.encoding.layout.pathLengthM, `duration case ${index} does not total its displayed years`).toBeCloseTo(quantity.siValue / 31_557_600, 5);
      }
    }
  });
});
