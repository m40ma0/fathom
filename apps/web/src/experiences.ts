import type { Assumption, WorldSpec } from "@fathom/spec";

export type RateExperience = {
  amountPerSecond: number;
  amountUnit: string;
  volumePerSecond?: number;
  densityKgM3?: number;
  densityAssumption?: Assumption;
  periodAssumption?: Assumption;
  windowSeconds: number;
  visualStatement: string;
  sourcePeriodSeconds?: number;
};

export function getRateExperience(spec: WorldSpec): RateExperience | undefined {
  const quantity = spec.quantity;
  if (quantity.quantityKind !== "flow" && quantity.dimension !== "rate") return undefined;

  const period = sourcedAssumption(spec, "flow_period_s");
  const isRate = quantity.dimension === "rate";
  const rateNumeratorUnit = isRate ? quantity.siUnit.replace(/\s*\/\s*s(?:ec(?:ond)?)?\s*$/i, "").trim().toLowerCase() : "";
  const isMassRate = isRate && rateNumeratorUnit === "kg";
  const isVolumeRate = isRate && ["m3", "m³"].includes(rateNumeratorUnit);
  if (!isRate && (!period || period.value <= 0)) return undefined;
  const amountPerSecond = isRate ? quantity.siValue : quantity.siValue / period!.value;
  if (!(amountPerSecond > 0) || !Number.isFinite(amountPerSecond)) return undefined;

  const density = quantity.dimension === "mass" || isMassRate ? sourcedAssumption(spec, "bulk_density_kg_m3") : undefined;
  const volumePerSecond = quantity.dimension === "volume" || isVolumeRate ? amountPerSecond
    : (quantity.dimension === "mass" || isMassRate) && density && density.value > 0 ? amountPerSecond / density.value : undefined;
  const amountUnit = quantity.dimension === "mass" || isMassRate ? "kg"
    : quantity.dimension === "volume" || isVolumeRate ? "m³"
      : isRate ? quantity.siUnit.replace(/\s*\/\s*s(?:ec(?:ond)?)?\s*$/i, "")
        : quantity.unit.replace(/\s*(?:per|\/)\s*(?:year|yr|month|week|day|hour|minute|second)s?\s*$/i, "");
  const visualStatement = volumePerSecond !== undefined
    ? `Each outlined batch represents one source-minute. Plastic items are illustrative; the batch boundary tracks volume at the sourced density.`
    : `Each visible marker represents a grouped batch for one source-minute. Marker size and placement are illustrative; the displayed amount follows the sourced rate.`;

  return {
    amountPerSecond,
    amountUnit,
    ...(volumePerSecond !== undefined ? { volumePerSecond } : {}),
    ...(density ? { densityKgM3: density.value } : {}),
    ...(density ? { densityAssumption: density } : {}),
    ...(!isRate && period ? { periodAssumption: period } : {}),
    windowSeconds: 30,
    visualStatement,
    ...(!isRate && period ? { sourcePeriodSeconds: period.value } : {})
  };
}

export function missingRateAssumptions(spec: WorldSpec) {
  if (spec.quantity.quantityKind !== "flow" || spec.quantity.dimension === "rate") return [];
  return sourcedAssumption(spec, "flow_period_s") ? [] : ["flow_period_s"];
}

export function sourcedAssumption(spec: WorldSpec, key: string): Assumption | undefined {
  const assumption = spec.assumptions.find((item) => item.key === key);
  return assumption && spec.sources[assumption.sourceIndex]?.verified ? assumption : undefined;
}

export function formatRateAmount(value: number, unit: string) {
  if (unit === "kg" && value >= 1_000) return `${(value / 1_000).toLocaleString(undefined, { maximumFractionDigits: 2 })} t`;
  if (unit === "m³" && value >= 1_000_000) return `${(value / 1_000_000).toLocaleString(undefined, { maximumFractionDigits: 2 })} million m³`;
  return `${value.toLocaleString(undefined, { maximumFractionDigits: unit === "kg" || unit === "m³" ? 1 : 0 })} ${unit}`;
}

export function getPersonalShare(spec: WorldSpec) {
  const density = sourcedAssumption(spec, "bulk_density_kg_m3");
  const population = sourcedAssumption(spec, "reference_population_people");
  const householdSize = sourcedAssumption(spec, "average_household_size");
  const landfillArea = sourcedAssumption(spec, "semakau_area_m2");
  if (spec.quantity.dimension !== "mass" || !density || !population || !householdSize || !landfillArea || density.value <= 0 || population.value <= 0) return undefined;
  const totalKg = spec.quantity.siValue;
  const totalM3 = totalKg / density.value;
  const personKg = totalKg / population.value;
  const personM3 = personKg / density.value;
  const householdKg = personKg * householdSize.value;
  const householdM3 = householdKg / density.value;
  const depthM = spec.encoding.embodiment.depthM ?? 1;
  return {
    personKg, personM3, personCubeEdgeM: Math.cbrt(personM3),
    householdSize: householdSize.value, householdKg, householdM3, householdCubeEdgeM: Math.cbrt(householdM3),
    totalKg, totalM3, totalCubeEdgeM: Math.cbrt(totalM3),
    totalFootprintKm2: totalM3 / depthM / 1_000_000,
    semakauCount: (totalM3 / depthM) / landfillArea.value,
    depthM,
    assumptions: { density, population, householdSize, landfillArea }
  };
}

export function missingPersonalShareAssumptions(spec: WorldSpec) {
  if (spec.quantity.dimension !== "mass" || !/plastic/i.test(`${spec.quantity.subject} ${spec.claim.text}`)) return [];
  return ["bulk_density_kg_m3", "reference_population_people", "average_household_size", "semakau_area_m2"]
    .filter((key) => !sourcedAssumption(spec, key));
}
