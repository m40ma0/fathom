import { describe, expect, it } from "vitest";
import { formatCubeApproximation, formatEstimateComparison, formatMassDisplay, formatMaterialDays, formatMeasure } from "./formatters";

describe("mass quantity display", () => {
  it("uses billion tonnes above 1,000 Mt", () => {
    expect(formatMassDisplay(1_050_000_000, "tonnes")).toEqual({ value: 1.05, unit: "billion t" });
  });

  it("keeps amounts below 1,000 Mt in Mt", () => {
    expect(formatMassDisplay(918_000_000, "tonnes")).toEqual({ value: 918, unit: "Mt" });
    expect(formatMassDisplay(1_700_000, "tonnes")).toEqual({ value: 1.7, unit: "Mt" });
  });

  it("does not convert unrelated units or small tonne values", () => {
    expect(formatMassDisplay(300, "tonnes")).toBeUndefined();
    expect(formatMassDisplay(1_050_000_000, "litres")).toBeUndefined();
  });

  it("shows the corresponding material time in plain hours", () => {
    expect(formatMaterialDays(0.08)).toBe("0.08 days, about 2 hours of material");
    expect(formatMaterialDays(1)).toBe("1 day, about 24 hours of material");
  });

  it("uses kilometres for large distance measurements", () => {
    expect(formatMeasure(3_196.24, "m")).toEqual({ value: "3.2", unit: "km" });
  });

  it("compares estimates in the correct direction", () => {
    expect(formatEstimateComparison(10_000, 52_360, "amount")).toBe("The actual amount was 5.24× your estimate.");
    expect(formatEstimateComparison(52_360, 10_000, "amount")).toBe("Your estimate was 5.24× the actual amount.");
    expect(formatEstimateComparison(50, 3_196.24, "square width")).toBe("The actual square width was 63.9× your estimate.");
  });

  it("uses the spoken vowel sound for cube-edge articles", () => {
    expect(formatCubeApproximation(8.3)).toBe("about an 8.3 m cube");
    expect(formatCubeApproximation(11)).toBe("about an 11.0 m cube");
    expect(formatCubeApproximation(18)).toBe("about an 18.0 m cube");
    expect(formatCubeApproximation(84)).toBe("about an 84.0 m cube");
    expect(formatCubeApproximation(1.7)).toBe("about a 1.7 m cube");
    expect(formatCubeApproximation(91)).toBe("about a 91.0 m cube");
  });
});
