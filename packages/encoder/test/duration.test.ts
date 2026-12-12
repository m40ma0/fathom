import { describe, expect, it } from "vitest";
import type { Quantity } from "@fathom/spec";
import { encode } from "../src/encode";

const source = [{ title: "Test source", publisher: "Test", url: "https://example.com/source", retrieved: "2026-12-08", verified: true }];

describe("duration readouts", () => {
  it("keeps a six-million-year duration in its displayed years", () => {
    const quantity: Quantity = { value: 6_000_000, unit: "years", siValue: 6_000_000 * 31_557_600, siUnit: "s", dimension: "duration", subject: "geological age", scope: "Grand Canyon" };
    const spec = encode(quantity, source, [], { id: "six-million-years" });
    expect(spec.readout.counterUnit).toBe("years");
    expect(spec.readout.counterPerMetre * spec.encoding.layout.pathLengthM).toBeCloseTo(6_000_000, 5);
    expect(spec.walk.milestones.every((milestone) => !milestone.label.includes("decade"))).toBe(true);
  });
});
