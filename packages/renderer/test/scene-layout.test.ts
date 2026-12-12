import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { WorldSpec as WorldSpecSchema, type WorldSpec } from "@fathom/spec";
import { getMaterialKit } from "@fathom/kits";
import { buildScene } from "../src/buildScene";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../../spec/fixtures/${name}.json`, import.meta.url), "utf8")) as WorldSpec;
const fakeDocument = { createElement: () => ({ width: 1024, height: 384, getContext: () => ({ fillRect() {}, fillText() {}, measureText: () => ({ width: 0 }) }) }) };

describe("first-person scene geometry", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("lays the area field flat instead of tilting it over the walker", () => {
    vi.stubGlobal("document", fakeDocument);
    const world = fixture("area_ground");
    world.encoding.layout.laneWidthM = 5;
    const built = buildScene(world);
    const planes: THREE.Mesh[] = [];
    built.scene.traverse((object) => {
      if (object instanceof THREE.Mesh && object.geometry.type === "PlaneGeometry" && Math.abs(object.position.y - 0.015) < 1e-6 && (object.geometry as THREE.PlaneGeometry).parameters.width === 100) planes.push(object);
    });
    expect(planes).toHaveLength(1);
    expect(planes[0]!.rotation.x).toBeCloseTo(-Math.PI / 2);
    expect(planes[0]!.rotation.y).toBeCloseTo(0);
    built.dispose();
  });

  it("runs a volume solid down the path beside the start of the walk", () => {
    vi.stubGlobal("document", fakeDocument);
    const world = fixture("volume_solid");
    const built = buildScene(world);
    const solid = built.scene.children.find((object): object is THREE.Mesh => object instanceof THREE.Mesh && object.geometry.type === "BoxGeometry" && (object.geometry as THREE.BoxGeometry).parameters.width === world.encoding.layout.solid!.depthM);
    expect(solid).toBeDefined();
    expect((solid!.geometry as THREE.BoxGeometry).parameters.depth).toBe(world.encoding.layout.solid!.widthM);
    expect(solid!.position.x).toBeCloseTo(world.encoding.layout.pathLengthM / 2);
    expect(solid!.position.z).toBeGreaterThan(0);
    built.dispose();
  });

  it("places count figures ahead of the spawn along two sides of a clear aisle", () => {
    vi.stubGlobal("document", fakeDocument);
    const world = fixture("count_file");
    world.quantity.subject = "visitors";
    world.quantity.unit = "people";
    world.encoding.layout.rows = 8;
    world.encoding.layout.itemsRendered = 80;
    world.encoding.layout.itemsPerRendered = 1;
    const built = buildScene(world);
    const figures: THREE.InstancedMesh[] = [];
    built.scene.traverse((object) => { if (object instanceof THREE.InstancedMesh && object.userData.fathomClothingVariant) figures.push(object); });
    expect(figures.length).toBeGreaterThan(0);
    expect(figures.every((mesh) => mesh.count <= mesh.instanceMatrix.count)).toBe(true);
    const first = new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().fromArray(Array.from(figures[0]!.instanceMatrix.array).slice(0, 16)));
    const all = figures.flatMap((mesh) => {
      const positions: THREE.Vector3[] = [];
      const matrix = new THREE.Matrix4();
      for (let index = 0; index < mesh.count; index++) { mesh.getMatrixAt(index, matrix); positions.push(new THREE.Vector3().setFromMatrixPosition(matrix)); }
      return positions;
    });
    expect(first.x).toBeGreaterThan(1.5);
    expect(all.some((position) => position.z < -1)).toBe(true);
    expect(all.some((position) => position.z > 1)).toBe(true);
    expect(all.every((position) => Math.abs(position.z) > 1)).toBe(true);
    built.dispose();
    expect(() => built.dispose()).not.toThrow();
  });

  it("matches crowd-instance bounding-box height to the selected avatar", () => {
    vi.stubGlobal("document", fakeDocument);
    const world = fixture("proportion_crowd");
    const look = { skinTone: "#9b674a", shirt: 0x537c72, trousers: 0x344b4b, hair: 0x30251f, heightM: 1.6 };
    const built = buildScene(world, 0, look);
    const figures: THREE.InstancedMesh[] = [];
    built.scene.traverse((object) => { if (object instanceof THREE.InstancedMesh && object.name === "crowd figure instances") figures.push(object); });
    const crowd = figures[0]!;
    crowd.geometry.computeBoundingBox();
    const crowdHeightM = crowd.geometry.boundingBox!.max.y - crowd.geometry.boundingBox!.min.y;
    const avatar = built.scene.getObjectByName("Fathom human scale reference")!;
    const avatarHeightM = new THREE.Box3().setFromObject(avatar).getSize(new THREE.Vector3()).y;
    expect(crowdHeightM).toBeGreaterThan(1.4);
    expect(Math.abs(crowdHeightM - avatarHeightM) / avatarHeightM).toBeLessThanOrEqual(0.1);
    expect(new Set(figures.map((figure) => figure.userData.fathomBodyVariant)).size).toBe(4);
    expect(figures.every((figure) => figure.userData.fathomClothingVariant === "neutral-clothed-v1")).toBe(true);
    built.dispose();
  });

  it("gives the Singapore coast its own waterline beyond the data field", () => {
    vi.stubGlobal("document", fakeDocument);
    const world = WorldSpecSchema.parse(fixture("area_ground"));
    world.encoding.embodiment.environmentId = "singapore_coast";
    world.encoding.layout.laneWidthM = 10;
    const built = buildScene(world);
    const water = built.scene.children.filter((object) => object.name === "Fathom coast water band");
    expect(water).toHaveLength(2);
    expect(Math.min(...water.map((band) => Math.abs(band.position.z)))).toBeGreaterThan(world.encoding.layout.laneWidthM / 2);
    built.dispose();
  });

  it("gives the canyon preset layered rim silhouettes beyond the walker lane", () => {
    vi.stubGlobal("document", fakeDocument);
    const world = WorldSpecSchema.parse(fixture("area_ground"));
    world.encoding.embodiment.environmentId = "canyon_rim";
    world.encoding.layout.laneWidthM = 10;
    const built = buildScene(world);
    const ridges = built.scene.children.filter((object) => object.name.startsWith("Canyon rim ridge layer"));
    expect(ridges.length).toBeGreaterThanOrEqual(3);
    expect(ridges.every((ridge) => Math.abs(ridge.position.z) > world.encoding.layout.laneWidthM / 2)).toBe(true);
    built.dispose();
  });

  it("renders every wade-kit item within twenty percent of its real dimensions", () => {
    vi.stubGlobal("document", fakeDocument);
    for (const kitId of ["plastic_mixed", "food_waste_bagged"] as const) {
      const world = WorldSpecSchema.parse(fixture("volume_solid"));
      world.encoding.embodiment = { ...world.encoding.embodiment, mode: "wade", kitId, environmentId: "singapore_coast", depthM: 1, rampLengthM: 10, footprint: { widthM: 42, depthM: 24 } };
      world.encoding.scale.statement = "1 m material depth at waist height";
      const built = buildScene(world);
      const kit = getMaterialKit(kitId);
      if (kitId === "plastic_mixed") {
        const field = built.scene.getObjectByName("waist-high material surface") as THREE.Mesh;
        const material = field.material as THREE.MeshPhysicalMaterial;
        expect(material.map?.wrapS).toBe(THREE.RepeatWrapping);
        expect(material.map?.wrapT).toBe(THREE.RepeatWrapping);
        expect(material.roughness).toBeLessThan(0.4);
        expect(material.clearcoat).toBeGreaterThan(0.75);
      }
      const batches: THREE.InstancedMesh[] = [];
      built.scene.traverse((object) => { if (object instanceof THREE.InstancedMesh && object.userData.fathomKitItemId) batches.push(object); });
      expect(batches).toHaveLength(kit.items!.length * 2);
      expect(new Set(batches.map((batch) => batch.userData.fathomSurfaceLayer)).size).toBe(2);
      const field = built.scene.getObjectByName("waist-high material surface") as THREE.Mesh;
      const visibleWithinFive = field.userData.fathomVisibleItemsWithin as (x: number, z: number, radius: number) => number;
      expect(visibleWithinFive(10, 0, 5)).toBeGreaterThanOrEqual(150);
      for (const batch of batches) {
        const expected = batch.userData.fathomRealSizeM as [number, number, number];
        batch.geometry.computeBoundingBox();
        const local = batch.geometry.boundingBox!;
        const matrix = new THREE.Matrix4(); const size = new THREE.Vector3();
        const extrema = expected.map(() => ({ min: Infinity, max: 0 }));
        for (let index = 0; index < batch.count; index++) {
          batch.getMatrixAt(index, matrix);
          const position = new THREE.Vector3(); const rotation = new THREE.Quaternion(); const scale = new THREE.Vector3();
          matrix.decompose(position, rotation, scale);
          local.getSize(size); size.multiply(scale);
          size.toArray().forEach((dimension, axis) => {
            const ratio = dimension / expected[axis]!;
            extrema[axis]!.min = Math.min(extrema[axis]!.min, ratio);
            extrema[axis]!.max = Math.max(extrema[axis]!.max, ratio);
          });
        }
        expect(extrema.every(({ min, max }) => min >= 0.8 && max <= 1.2), `${batch.userData.fathomKitItemId}: ${JSON.stringify(extrema)}`).toBe(true);
      }
      if (kitId === "food_waste_bagged") {
        const crates = batches.filter((batch) => batch.userData.fathomKitItemId === "produce-crate");
        expect(crates.length).toBeGreaterThan(0);
        expect(crates.every((crate) => crate.geometry.type === "BoxGeometry" && crate.count > 0)).toBe(true);
      }
      built.dispose();
    }
  });

  it("shows one source-minute of plastic batches with a volume bound that follows elapsed flow", () => {
    const world = WorldSpecSchema.parse(fixture("area_ground"));
    world.encoding.embodiment.kitId = "plastic_mixed";
    world.encoding.embodiment.environmentId = "singapore_coast";
    const volumePerSecond = 0.3232;
    const built = buildScene(world, 0, undefined, { volumePerSecond, windowSeconds: 1_800 });
    const ground = built.scene.getObjectByName("Fathom environmental ground") as THREE.Mesh;
    const groundMaterial = ground.material as THREE.MeshStandardMaterial;
    expect(groundMaterial.color.getHex()).toBe(0xc7b999);
    expect(built.scene.fog).toMatchObject({ near: 1_050, far: 3_300 });
    const skyline = built.scene.getObjectByName("Fathom rate coast skyline")!;
    expect(skyline.userData.fathomSkylineDistanceM).toBe(1_800);
    expect(skyline.userData.fathomBuildingCount).toBe(22);
    built.update(900, -1);
    const pile = built.scene.getObjectByName("rate material pile")!;
    const bounds = pile.userData.fathomRateBounds as THREE.Box3;
    const arrivedVolume = volumePerSecond * 900;
    const batches = pile.children.filter((child) => child.name.startsWith("source-minute batch ") && child.visible);
    let plasticItems = 0;
    pile.traverse((object) => {
      if (object instanceof THREE.InstancedMesh && object.name.startsWith("plastic kit item ")) plasticItems += object.count;
    });
    const personPosition = pile.userData.fathomRatePersonPosition as { x: number; y: number; z: number };
    expect(batches).toHaveLength(15);
    expect(plasticItems).toBeGreaterThan(0);
    expect(Math.abs((pile.userData.fathomRateVolumeM3 as number) - arrivedVolume) / arrivedVolume).toBeLessThanOrEqual(0.05);
    expect(bounds.min.z - personPosition.z).toBeCloseTo(1.4, 1);
    built.update(1_800, -1);
    const completedBounds = pile.userData.fathomRateBounds as THREE.Box3;
    const completedSize = completedBounds.getSize(new THREE.Vector3());
    const completedBatches = pile.children.filter((child) => child.name.startsWith("source-minute batch ") && child.visible);
    expect(completedBatches).toHaveLength(30);
    expect(completedSize.y).toBeGreaterThanOrEqual(7.5);
    expect(completedSize.y).toBeLessThanOrEqual(8.5);
    const rings = [0, 1, 2, 3, 4].map((layer) => pile.children.filter((batch) => batch.userData.fathomRateLayer === layer));
    expect(rings.map((ring) => ring.length)).toEqual([6, 6, 6, 6, 6]);
    expect(pile.getObjectByName("rate pile support surface")).toBeDefined();
    expect(completedBatches.every((batch) => batch.getObjectByName("rate pile support surface") === undefined)).toBe(true);
    expect(pile.userData.fathomRatePileShape).toBe("elliptical-plastic-mound");
    expect(completedSize.x).toBeGreaterThanOrEqual(23);
    expect(completedSize.z).toBeGreaterThanOrEqual(7);
    let carrierBagHeightM = 0;
    pile.traverse((object) => {
      if (object instanceof THREE.InstancedMesh && object.name.startsWith("plastic kit item carrier_bag ")) carrierBagHeightM = object.userData.fathomItemHeightM as number;
    });
    expect(carrierBagHeightM).toBeCloseTo(0.1);
    const audit = pile.userData.fathomRatePlacementAudit as { itemsChecked: number; itemsOutsideBatch: number; itemsWithoutHorizontalSupport: number; maxSupportGapM: number; batchesSupportedByGround: number; batchesSupportedByPreviousLayer: number; unsupportedBatches: number };
    expect(audit.itemsChecked).toBeGreaterThanOrEqual(30 * 512);
    expect(audit.itemsOutsideBatch).toBe(0);
    expect(audit.itemsWithoutHorizontalSupport).toBe(0);
    expect(audit.maxSupportGapM).toBeLessThanOrEqual(0.05);
    expect(audit.batchesSupportedByGround).toBe(30);
    expect(audit.batchesSupportedByPreviousLayer).toBe(0);
    expect(audit.unsupportedBatches).toBe(0);
    built.dispose();
  });

  it("builds a six-million-year rock wall with in-range epochs and a history marker", () => {
    vi.stubGlobal("document", fakeDocument);
    const world = WorldSpecSchema.parse(fixture("duration_corridor"));
    world.quantity.value = 6_000_000; world.quantity.unit = "years"; world.quantity.siValue = 6_000_000 * 31_557_600; world.quantity.siUnit = "s";
    const built = buildScene(world);
    const bands: THREE.Mesh[] = [];
    built.scene.traverse((object) => { if (object instanceof THREE.Mesh && object.name.startsWith("Irregular rock strata band")) bands.push(object); });
    expect(bands).toHaveLength(7);
    expect(built.scene.getObjectByName("Epoch label · MIOCENE · 23.03 Ma")).toBeUndefined();
    expect(built.scene.getObjectByName("Epoch label · PLIOCENE · 5.333 Ma")).toBeDefined();
    expect(built.scene.getObjectByName("Epoch label · PLEISTOCENE · 2.58 Ma")).toBeDefined();
    expect(built.scene.getObjectByName("Epoch label · HOLOCENE · 11.7 ka")).toBeDefined();
    expect(built.scene.getObjectByName("Recorded history strip callout")).toBeDefined();
    const firstLabel = built.scene.getObjectByName("Epoch label · PLIOCENE · 5.333 Ma")!;
    expect(firstLabel.position.x).toBeLessThan(4);
    expect(firstLabel.position.y).toBeCloseTo(1.62);
    expect(built.scene.getObjectByName("Recorded history · magnified to shoe width")).toBeDefined();
    const history = built.scene.getObjectByName("Recorded history · magnified to shoe width") as THREE.Mesh;
    expect((history.geometry as THREE.BoxGeometry).parameters.width).toBeCloseTo(0.25);
    built.dispose();
  });
});
