import { describe, expect, it } from "vitest";
import type { Metaphor, Quantity } from "@fathom/spec";
import { DEFAULT_METAPHOR, selectMetaphor } from "../src/select";

const dimensions: Quantity["dimension"][] = ["count", "mass", "volume", "area", "length", "duration", "money", "rate", "proportion", "energy"];
const quantity = (dimension: Quantity["dimension"]) => ({ value: 1, unit: "unit", siValue: 1, siUnit: "unit", dimension, subject: "subject", scope: "scope" }) as Quantity;

describe("metaphor selection", () => {
  it.each(dimensions)("selects the declared default for %s", (dimension) => {
    expect(selectMetaphor(quantity(dimension))).toBe(DEFAULT_METAPHOR[dimension]);
  });

  it("allows the second sourced money representation and rejects incompatible choices", () => {
    expect(selectMetaphor(quantity("money"), "money_equivalence")).toBe("money_equivalence");
    expect(() => selectMetaphor(quantity("count"), "area_ground" as Metaphor)).toThrow(/cannot be shown as area ground/i);
  });
});
