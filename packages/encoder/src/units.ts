import type { Dimension } from "@fathom/spec";

type UnitDefinition = { dimension: Dimension; siUnit: string; multiplier: number };
const units: Record<string, UnitDefinition> = {};
const add = (names: string[], def: UnitDefinition) => names.forEach((name) => { units[name.toLowerCase()] = def; });
add(["item", "items", "person", "people", "household", "households", "tree", "trees", "vehicle", "vehicles", "visitor", "visitors", "meal", "meals", "birth", "births", "tonne of co2", "tonnes of co2"], { dimension: "count", siUnit: "item", multiplier: 1 });
add(["kg", "kilogram", "kilograms"], { dimension: "mass", siUnit: "kg", multiplier: 1 });
add(["g", "gram", "grams"], { dimension: "mass", siUnit: "kg", multiplier: 0.001 });
add(["t", "tonne", "tonnes", "metric ton", "metric tons"], { dimension: "mass", siUnit: "kg", multiplier: 1000 });
add(["lb", "lbs", "pound", "pounds"], { dimension: "mass", siUnit: "kg", multiplier: 0.45359237 });
add(["m3", "m³", "cubic metre", "cubic metres", "cubic meter", "cubic meters"], { dimension: "volume", siUnit: "m3", multiplier: 1 });
add(["l", "liter", "litre", "liters", "litres"], { dimension: "volume", siUnit: "m3", multiplier: 0.001 });
add(["ml", "millilitre", "milliliter", "millilitres", "milliliters"], { dimension: "volume", siUnit: "m3", multiplier: 0.000001 });
add(["km2", "km²", "square kilometre", "square kilometer", "square kilometres", "square kilometers"], { dimension: "area", siUnit: "m2", multiplier: 1_000_000 });
add(["ha", "hectare", "hectares"], { dimension: "area", siUnit: "m2", multiplier: 10_000 });
add(["m2", "m²", "square metre", "square meter", "square metres", "square meters"], { dimension: "area", siUnit: "m2", multiplier: 1 });
add(["km", "kilometre", "kilometer", "kilometres", "kilometers"], { dimension: "length", siUnit: "m", multiplier: 1000 });
add(["mi", "mile", "miles"], { dimension: "length", siUnit: "m", multiplier: 1609.344 });
add(["cm", "centimetre", "centimeter", "centimetres", "centimeters"], { dimension: "length", siUnit: "m", multiplier: 0.01 });
add(["m", "metre", "meter", "metres", "meters"], { dimension: "length", siUnit: "m", multiplier: 1 });
add(["s", "sec", "second", "seconds"], { dimension: "duration", siUnit: "s", multiplier: 1 });
add(["min", "minute", "minutes"], { dimension: "duration", siUnit: "s", multiplier: 60 });
add(["h", "hr", "hour", "hours"], { dimension: "duration", siUnit: "s", multiplier: 3600 });
add(["day", "days"], { dimension: "duration", siUnit: "s", multiplier: 86_400 });
add(["year", "years", "yr"], { dimension: "duration", siUnit: "s", multiplier: 31_557_600 });
add(["sgd", "s$", "singapore dollar", "singapore dollars"], { dimension: "money", siUnit: "SGD", multiplier: 1 });
add(["usd", "us$", "$", "dollar", "dollars"], { dimension: "money", siUnit: "USD", multiplier: 1 });
add(["j", "joule", "joules"], { dimension: "energy", siUnit: "J", multiplier: 1 });
add(["kj", "kilojoule", "kilojoules"], { dimension: "energy", siUnit: "J", multiplier: 1000 });
add(["kwh", "kilowatt-hour", "kilowatt-hours"], { dimension: "energy", siUnit: "J", multiplier: 3_600_000 });
add(["mwh", "megawatt-hour", "megawatt-hours"], { dimension: "energy", siUnit: "J", multiplier: 3_600_000_000 });
add(["twh", "terawatt-hour", "terawatt-hours"], { dimension: "energy", siUnit: "J", multiplier: 3_600_000_000_000_000 });
add(["percent", "%"], { dimension: "proportion", siUnit: "ratio", multiplier: 0.01 });

export function normalizeUnit(value: number, unit: string, expectedDimension?: Dimension) {
  const normalizedUnit = unit.trim().toLowerCase().replace(/\s+/g, " ");
  const rateMatch = normalizedUnit.match(/^(items?|people|persons|meals?|births?|vehicles?|households?|tonnes?|tons?|kg|kilograms?)\s*(?:\/|per)\s*(second|seconds|sec|s|minute|minutes|min|hour|hours|hr|day|days|year|years)$/);
  let definition = units[normalizedUnit];
  if (!definition && rateMatch) {
    const [, rawNumerator, rawDuration] = rateMatch;
    const numerator = units[rawNumerator!.replace(/s$/, "")] ?? units[rawNumerator!];
    const duration = units[rawDuration!];
    if (numerator && duration?.dimension === "duration") definition = { dimension: "rate", siUnit: `${numerator.siUnit}/s`, multiplier: numerator.multiplier / duration.multiplier };
  }
  if (!definition) throw new Error(`Unsupported unit “${unit}”. Use a supported SI or common unit.`);
  if (expectedDimension && expectedDimension !== definition.dimension) {
    throw new Error(`Unit “${unit}” is ${definition.dimension}, but the claim was classified as ${expectedDimension}.`);
  }
  const siValue = value * definition.multiplier;
  if (!Number.isFinite(siValue) || siValue <= 0) throw new Error("The converted quantity must be a finite positive number.");
  return { siValue, siUnit: definition.siUnit, dimension: definition.dimension };
}

export function supportedUnits() { return [...new Set(Object.keys(units))].sort(); }
