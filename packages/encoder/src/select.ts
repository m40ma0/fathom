import type { Metaphor, Quantity } from "@fathom/spec";

export const DEFAULT_METAPHOR: Record<Quantity["dimension"], Metaphor> = {
  count: "count_file", mass: "volume_solid", volume: "volume_solid", area: "area_ground", length: "length_direct",
  duration: "duration_corridor", money: "money_physical", rate: "rate_stream", proportion: "proportion_crowd", energy: "volume_solid"
};

export function selectMetaphor(quantity: Quantity, requested?: Metaphor): Metaphor {
  const metaphor = requested ?? DEFAULT_METAPHOR[quantity.dimension];
  const compatible = quantity.dimension === "money" ? ["money_physical", "money_equivalence"] : [DEFAULT_METAPHOR[quantity.dimension]];
  if (!compatible.includes(metaphor)) throw new Error(`The ${quantity.dimension} quantity cannot be shown as ${metaphor.replaceAll("_", " ")}.`);
  return metaphor;
}
