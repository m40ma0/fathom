import { describe, expect, it } from "vitest";
import type { Assumption, Metaphor, Quantity } from "@fathom/spec";
import { encode } from "../src/encode";

const source = [{ title: "Verified source", publisher: "Test publisher", url: "https://example.com/source", retrieved: "2026-12-08", verified: true }];
const q = (dimension: Quantity["dimension"], value: number, unit: string, siUnit: string, extra: Partial<Quantity> = {}): Quantity => ({ value, unit, siValue: value, siUnit, dimension, subject: "test quantity", scope: "test place", ...extra });
const assumption = (key: string, value: number, unit: string): Assumption => ({ key, value, unit, note: `Verified ${key} assumption.`, sourceIndex: 0 });

const cases: { metaphor: Metaphor; quantity: Quantity; assumptions: Assumption[] }[] = [
  { metaphor: "count_file", quantity: q("count", 100, "items", "item"), assumptions: [] },
  { metaphor: "volume_solid", quantity: q("volume", 1_000, "m³", "m3"), assumptions: [] },
  { metaphor: "area_ground", quantity: q("area", 10_000, "m²", "m2"), assumptions: [] },
  { metaphor: "length_direct", quantity: q("length", 100, "m", "m"), assumptions: [] },
  { metaphor: "duration_corridor", quantity: q("duration", 31_557_600, "years", "s"), assumptions: [] },
  { metaphor: "proportion_crowd", quantity: q("proportion", 0.1, "ratio", "ratio", { numerator: 1, denominator: 10 }), assumptions: [] },
  { metaphor: "rate_stream", quantity: q("rate", 2, "items/s", "item/s"), assumptions: [] },
  { metaphor: "money_physical", quantity: q("money", 100, "USD", "USD"), assumptions: [assumption("note_denomination", 1, "USD"), assumption("note_area_m2", 0.01, "m²"), assumption("note_thickness_m", 0.0001, "m")] },
  { metaphor: "money_equivalence", quantity: q("money", 100, "USD", "USD"), assumptions: [assumption("unit_price", 1, "USD/item"), assumption("item_depth_m", 0.1, "m")] }
];

describe("metaphor encoders", () => {
  it.each(cases)("builds the $metaphor layout from its supported input", ({ metaphor, quantity, assumptions }) => {
    const spec = encode(quantity, source, assumptions, { metaphor, id: `test-${metaphor}` });
    expect(spec.encoding.metaphor).toBe(metaphor);
    expect(spec.encoding.layout.pathLengthM).toBeGreaterThan(0);
    expect(spec.integrity.alternatives).toHaveLength(1);
    expect(spec.integrity.alternatives[0]?.whyNot).toBeTruthy();
  });
});
