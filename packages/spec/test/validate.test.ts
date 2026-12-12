import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { assertDisplayableWorld, validateWorldSpec } from "../src/validate";
import { WorldSpec } from "../src/schema";

const fixtureDir = new URL("../fixtures/", import.meta.url);
const fixturePath = (name: string) => join(fixtureDir.pathname, name);

describe("WorldSpec contract", () => {
  it("accepts all hand-written golden fixtures", () => {
    const files = readdirSync(fixtureDir).filter((file) => file.endsWith(".json"));
    expect(files.length).toBeGreaterThanOrEqual(6);
    for (const file of files) {
      const parsed = validateWorldSpec(JSON.parse(readFileSync(fixturePath(file), "utf8")));
      expect(parsed, `${file}: ${parsed.success ? "" : parsed.errors.join("; ")}`).toMatchObject({ success: true });
    }
  });

  it("refuses to display a test fixture in production", () => {
    const fixture = JSON.parse(readFileSync(fixturePath("count_file.json"), "utf8"));
    const parsed = validateWorldSpec(fixture);
    if (!parsed.success) throw new Error(parsed.errors.join("; "));
    expect(() => assertDisplayableWorld(parsed.data)).toThrow(/fixture/i);
  });

  it("fails closed for unverified sources and invalid assumption references", () => {
    const fixture = JSON.parse(readFileSync(fixturePath("count_file.json"), "utf8"));
    fixture.sources[0].verified = false;
    fixture.assumptions = [{ key: "density", value: 1, unit: "kg/m3", note: "bad", sourceIndex: 3 }];
    const parsed = validateWorldSpec(fixture);
    expect(parsed.success).toBe(false);
    if (!parsed.success) expect(parsed.errors.join(" ")).toMatch(/verified|sourceIndex/);
  });

  it("rejects wading depths outside the embodied choices and stock timelines", () => {
    const fixture = JSON.parse(readFileSync(fixturePath("volume_solid.json"), "utf8"));
    fixture.encoding.scale.statement = "Full footprint shown at 1:1; material depth rises to 1 m (waist height) over the first 10 m.";
    fixture.encoding.embodiment = { mode: "wade", depthM: 1, rampLengthM: 10, footprint: { widthM: 2, depthM: 5 }, kitId: "food_waste_bagged", environmentId: "global_neutral" };
    if (!WorldSpec.safeParse(fixture).success) throw new Error("Wade fixture must validate before mutation.");
    fixture.quantity.quantityKind = "stock";
    fixture.encoding.embodiment.timeSlices = { unit: "day", count: 365, sliceSideM: 1 };
    expect(validateWorldSpec(fixture).success).toBe(false);
    delete fixture.encoding.embodiment.timeSlices;
    fixture.encoding.embodiment.depthM = 37;
    expect(validateWorldSpec(fixture).success).toBe(false);
  });
});
