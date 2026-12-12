import * as THREE from "three";
import { MAX_RENDERED_INSTANCES, MAX_ROWS, WALK_BUDGET, WALK_SPEED_MPS, type WorldSpec } from "@fathom/spec";
import { buildScene, type BuiltScene } from "./buildScene";
import { AVATAR_LOOKS, type AvatarLook } from "./avatarLooks";

export type ComparisonScaleKind = "grouping" | "linear" | "time";
export type ComparisonMetric = { lane1: number; lane2: number; unit: string; label: string };
export type LockedComparison = { left: WorldSpec; right: WorldSpec; commonScale: number; scaleKind: ComparisonScaleKind; notice?: string; metric: ComparisonMetric };

export class ComparisonError extends Error {}

export function comparisonScaleKind(spec: WorldSpec): ComparisonScaleKind {
  if (spec.quantity.dimension === "duration") return "time";
  if (["count_file", "money_equivalence", "proportion_crowd", "rate_stream"].includes(spec.encoding.metaphor)) return "grouping";
  return "linear";
}

export function getComparisonMetric(a: WorldSpec, b: WorldSpec): ComparisonMetric {
  const qa = a.quantity; const qb = b.quantity;
  if (qa.dimension === qb.dimension && qa.siUnit === qb.siUnit) return { lane1: qa.siValue, lane2: qb.siValue, unit: qa.siUnit, label: qa.dimension };
  if (new Set([qa.dimension, qb.dimension]).has("mass") && new Set([qa.dimension, qb.dimension]).has("volume")) {
    const volumeFor = (spec: WorldSpec) => {
      if (spec.quantity.dimension === "volume") return spec.quantity.siValue;
      const density = spec.assumptions.find((item) => item.key === "bulk_density_kg_m3");
      if (!density || density.value <= 0 || !spec.sources[density.sourceIndex]?.verified) throw new ComparisonError("These worlds cannot share a volume scale: the mass world needs a verified bulk-density assumption.");
      return spec.quantity.siValue / density.value;
    };
    return { lane1: volumeFor(a), lane2: volumeFor(b), unit: "m³", label: "volume" };
  }
  if (new Set([qa.dimension, qb.dimension]).has("money") && new Set([qa.dimension, qb.dimension]).has("count")) {
    const countFor = (spec: WorldSpec) => {
      if (spec.quantity.dimension === "count") return spec.encoding.layout.itemsRepresented;
      if (spec.encoding.metaphor !== "money_equivalence") throw new ComparisonError("These worlds cannot share a count scale: choose a money world encoded with a sourced per-item price.");
      const price = spec.assumptions.find((item) => item.key === "unit_price");
      if (!price || price.value <= 0 || !spec.sources[price.sourceIndex]?.verified) throw new ComparisonError("These worlds cannot share a count scale: the money world needs a verified unit-price assumption.");
      return spec.quantity.siValue / price.value;
    };
    return { lane1: countFor(a), lane2: countFor(b), unit: "items", label: "item count" };
  }
  throw new ComparisonError(`These quantities cannot share a scale: ${qa.dimension} and ${qb.dimension} use different units or need a sourced conversion.`);
}

export function lockComparisonScales(a: WorldSpec, b: WorldSpec): LockedComparison {
  if (a.id === b.id) throw new ComparisonError("Choose two different worlds to compare.");
  const kindA = comparisonScaleKind(a); const kindB = comparisonScaleKind(b);
  if (kindA !== kindB) throw new ComparisonError(`These worlds cannot share a scale: one uses ${kindA} scaling and the other uses ${kindB} scaling.`);
  const metric = getComparisonMetric(a, b);
  const moneyCountPair = new Set([a.quantity.dimension, b.quantity.dimension]).has("money") && new Set([a.quantity.dimension, b.quantity.dimension]).has("count");
  if (kindA === "grouping" && (a.encoding.metaphor !== b.encoding.metaphor) && !moneyCountPair) {
    throw new ComparisonError("These worlds use different grouping layouts. Choose worlds with the same encoding to compare them fairly.");
  }
  let commonScale = kindA === "time"
    ? Math.max(a.readout.counterPerMetre, b.readout.counterPerMetre)
    : Math.max(a.encoding.scale.factor, b.encoding.scale.factor);
  if (kindA === "grouping") commonScale = Math.max(commonScale, minimumGroupingFactor(a, groupingTotal(a)), minimumGroupingFactor(b, groupingTotal(b)));
  if (!(commonScale > 0) || !Number.isFinite(commonScale)) throw new ComparisonError("These worlds do not have a finite shared scale.");

  const lockLinear = (spec: WorldSpec): WorldSpec => {
    const ratio = commonScale / spec.encoding.scale.factor;
    const pathLengthM = spec.encoding.layout.pathLengthM / ratio;
    const scaleStatement = linearStatement(spec, commonScale);
    return {
      ...spec,
      encoding: {
        ...spec.encoding,
        scale: { factor: commonScale, isOneToOne: commonScale === 1, statement: scaleStatement },
        layout: {
          ...spec.encoding.layout,
          pathLengthM,
          ...(spec.encoding.layout.solid ? { solid: {
            widthM: spec.encoding.layout.solid.widthM / ratio,
            depthM: spec.encoding.layout.solid.depthM / ratio,
            heightM: spec.encoding.layout.solid.heightM
          } } : {})
        }
      },
      readout: { ...spec.readout, counterPerMetre: spec.readout.counterPerMetre * ratio },
      walk: { ...spec.walk, estimatedSeconds: pathLengthM / WALK_SPEED_MPS }
    };
  };
  const lockTime = (spec: WorldSpec): WorldSpec => {
    const totalYears = spec.quantity.siValue / 31_557_600;
    const pathLengthM = totalYears / commonScale;
    return {
      ...spec,
      encoding: {
        ...spec.encoding,
        scale: { factor: commonScale, isOneToOne: commonScale === 1, statement: `1 metre walked represents ${commonScale.toLocaleString(undefined, { maximumSignificantDigits: 5 })} years.` },
        layout: { ...spec.encoding.layout, pathLengthM, itemsRendered: Math.min(180, Math.max(1, Math.ceil(pathLengthM / 5))) }
      },
      readout: { ...spec.readout, counterUnit: "years", counterPerMetre: commonScale },
      walk: { ...spec.walk, estimatedSeconds: pathLengthM / WALK_SPEED_MPS }
    };
  };
  const lockGrouping = (spec: WorldSpec): WorldSpec => {
    const countTotal = groupingTotal(spec);
    const factor = commonScale;
    const itemsRendered = Math.max(1, Math.ceil(countTotal / factor));
    const currentPath = spec.encoding.layout.pathLengthM;
    const spacing = spec.encoding.layout.spacingM;
    const rows = spec.encoding.metaphor === "rate_stream"
      ? 1
      : Math.max(1, Math.ceil(itemsRendered * spacing / (WALK_BUDGET.maxSeconds * WALK_SPEED_MPS)));
    const pathLengthM = spec.encoding.metaphor === "rate_stream"
      ? currentPath
      : Math.max(spacing, Math.ceil(itemsRendered / rows) * spacing);
    const readoutTotal = spec.readout.counterPerMetre * currentPath;
    const statement = groupingStatement(spec, factor, itemsRendered);
    return {
      ...spec,
      encoding: {
        ...spec.encoding,
        scale: { factor, isOneToOne: factor === 1, statement },
        layout: { ...spec.encoding.layout, itemsRendered, itemsPerRendered: factor, rows, pathLengthM, itemsRepresented: countTotal }
      },
      readout: { ...spec.readout, counterPerMetre: readoutTotal / pathLengthM },
      walk: { ...spec.walk, estimatedSeconds: pathLengthM / WALK_SPEED_MPS }
    };
  };
  const lock = kindA === "linear" ? lockLinear : kindA === "time" ? lockTime : lockGrouping;
  const left = lock(a); const right = lock(b);
  const changed = Math.abs(a.encoding.scale.factor - left.encoding.scale.factor) > 1e-9 || Math.abs(b.encoding.scale.factor - right.encoding.scale.factor) > 1e-9;
  return { left, right, commonScale, scaleKind: kindA, metric, ...(changed ? { notice: "Both rendered layouts now use the same scale." } : {}) };
}

function groupingTotal(spec: WorldSpec) {
  if (spec.encoding.metaphor === "proportion_crowd") return spec.quantity.denominator ?? spec.encoding.layout.itemsRepresented;
  return spec.encoding.layout.itemsRepresented;
}

function minimumGroupingFactor(spec: WorldSpec, total: number) {
  if (spec.encoding.metaphor === "rate_stream") return 1;
  const spacing = spec.encoding.layout.spacingM;
  const maxPath = WALK_BUDGET.maxSeconds * WALK_SPEED_MPS;
  const maxMarkers = Math.floor(MAX_RENDERED_INSTANCES / 3);
  return Math.max(1, Math.ceil(total / maxMarkers), Math.ceil(total * spacing / (maxPath * MAX_ROWS)));
}

function groupingStatement(spec: WorldSpec, factor: number, itemsRendered: number) {
  if (spec.encoding.metaphor === "proportion_crowd") {
    const denominator = spec.quantity.denominator ?? 0;
    const numerator = spec.quantity.numerator ?? 0;
    return `${itemsRendered.toLocaleString()} figures represent ${denominator.toLocaleString()} people; ${Math.round(numerator / Math.max(1, denominator) * itemsRendered).toLocaleString()} are marked. Shared grouping: ${factor.toLocaleString()} people per figure.`;
  }
  if (spec.encoding.metaphor === "rate_stream") return `Each marker represents up to ${factor.toLocaleString()} emitted ${spec.readout.counterUnit}; both lanes use the same event grouping.`;
  return `1 marker = ${factor.toLocaleString()} ${spec.readout.counterUnit}; the same grouping is used in both lanes.`;
}

function linearStatement(spec: WorldSpec, factor: number) {
  if (factor === 1) return "1:1 — both lanes use the natural dimensions.";
  if (spec.encoding.metaphor === "area_ground") {
    return `Shown ${factor.toLocaleString(undefined, { maximumSignificantDigits: 5 })}× smaller in each direction, about ${(factor ** 2).toLocaleString(undefined, { maximumSignificantDigits: 5 })}× smaller by area.`;
  }
  if (spec.encoding.metaphor === "volume_solid" || spec.encoding.metaphor === "money_physical") {
    return `Footprint shown ${factor.toLocaleString(undefined, { maximumSignificantDigits: 5 })}× smaller horizontally, about ${(factor ** 2).toLocaleString(undefined, { maximumSignificantDigits: 5 })}× smaller by volume; height remains 1:1. The wall is the right height; its footprint is squeezed to fit the walk.`;
  }
  return `Each displayed metre represents ${factor.toLocaleString(undefined, { maximumSignificantDigits: 5 })} source metres.`;
}

export function buildComparisonScene(a: WorldSpec, b: WorldSpec, avatarLook: AvatarLook = AVATAR_LOOKS[0]!): { world: BuiltScene; comparison: LockedComparison } {
  const comparison = lockComparisonScales(a, b);
  const left = buildScene(comparison.left, -4.5, avatarLook);
  const right = buildScene(comparison.right, 4.5, avatarLook);
  [...right.scene.children].slice(1).forEach((child) => left.scene.add(child));
  const railGeometry = new THREE.BoxGeometry(Math.max(left.endX, right.endX) + 2, 0.28, 0.14);
  const railMaterial = new THREE.MeshStandardMaterial({ color: 0x7f8a84, roughness: 0.8 });
  const rail = new THREE.Mesh(railGeometry, railMaterial);
  rail.position.set(Math.max(left.endX, right.endX) / 2, 0.4, 0);
  left.scene.add(rail);
  const endX = Math.max(left.endX, right.endX);
  const world: BuiltScene = {
    scene: left.scene,
    start: new THREE.Vector3(0, 0, 0),
    endX,
    update: (elapsedSeconds, cameraX = 0, avatarState) => { left.update(elapsedSeconds, cameraX, avatarState); right.update(elapsedSeconds, cameraX, avatarState); },
    dispose: () => { left.dispose(); right.dispose(); railGeometry.dispose(); railMaterial.dispose(); }
  };
  return { world, comparison };
}
