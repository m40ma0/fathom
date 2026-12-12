import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { FixedSpeedLocomotion } from "../src/locomotion";
import { getLodTier, stratifiedMarkedIndices } from "../src/buildScene";

describe("fixed-speed locomotion", () => {
  it("travels 140 metres in 100 seconds at the locked walking speed", () => {
    const walker = new FixedSpeedLocomotion();
    const position = new THREE.Vector3(0, 1.65, 0);
    walker.update(position, { forward: 1, strafe: 0 }, 100, 500);
    expect(position.x).toBeCloseTo(140, 8);
    expect(walker.speedMps).toBe(1.4);
  });

  it("normalizes diagonal input so it cannot exceed the fixed speed", () => {
    const walker = new FixedSpeedLocomotion();
    const position = new THREE.Vector3();
    walker.update(position, { forward: 1, strafe: 1 }, 1, 50);
    expect(position.length()).toBeCloseTo(1.4, 8);
  });
});

describe("deterministic crowd layout", () => {
  it("reuses the same stratified set for a stable world id", () => {
    const one = stratifiedMarkedIndices("stable-id", 1000, 11);
    const two = stratifiedMarkedIndices("stable-id", 1000, 11);
    expect([...one]).toEqual([...two]);
    expect(one.size).toBe(11);
    const sorted = [...one].sort((a, b) => a - b);
    expect(sorted.at(-1)! - sorted[0]!).toBeGreaterThan(800);
  });
});

describe("distance-based level of detail", () => {
  it("uses three geometry tiers and hides chunks beyond the 120 m limit", () => {
    expect([getLodTier(10), getLodTier(40), getLodTier(90), getLodTier(121)]).toEqual([0, 1, 2, 3]);
  });
});
