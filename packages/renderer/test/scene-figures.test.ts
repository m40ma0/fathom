import { describe, expect, it } from "vitest";
import { makePersonGeometry } from "../src/buildScene";

describe("human scale figure geometry", () => {
  it("uses one head-and-shoulders silhouette with human proportions", () => {
    const geometry = makePersonGeometry();
    geometry.computeBoundingBox();
    const bounds = geometry.boundingBox!;
    expect(bounds.max.y - bounds.min.y).toBeCloseTo(1.463, 2);
    expect(bounds.max.z - bounds.min.z).toBeCloseTo(0.36, 2);
    expect(geometry.attributes.position!.count).toBeGreaterThan(20);
    geometry.dispose();
  });
});
