import type { MaterialKitId } from "@fathom/spec";

export type KitBehaviour = "displace" | "crowd_react" | "static" | "pile";
export type KitItemDefinition = {
  id: string;
  shape: "bottle" | "cap" | "carrier_bag" | "bin_bag" | "cup" | "crate" | "food_clump";
  weight: number;
  /** Physical X, Y, Z bounds in metres, before the documented ±15% instance variation. */
  realSizeM: readonly [number, number, number];
  sourceUrl: string;
  sizeNote?: string;
};
export type MaterialKit = {
  id: MaterialKitId;
  label: string;
  category: "plastic" | "food" | "people" | "rock" | "ground" | "water" | "money" | "generic";
  behaviour: KitBehaviour;
  proceduralItems: readonly string[];
  items?: readonly KitItemDefinition[];
  sounds: { contact: readonly string[]; ambient: string };
  sourceFiles: readonly string[];
  bulkDensity?: readonly { key: string; value: number; unit: string; note: string; sourceUrl: string; evidenceValues: readonly number[] }[];
};

/** Visual kits are separate from measurement data; sourced densities are explicit provenance-backed conversions. */
export const MATERIAL_KITS: Record<MaterialKitId, MaterialKit> = {
  plastic_mixed: { id: "plastic_mixed", label: "mixed plastic items", category: "plastic", behaviour: "displace", proceduralItems: ["bottles", "caps", "bags", "cups", "net fragments"], items: [
    { id: "500ml-pet-bottle", shape: "bottle", weight: 0.45, realSizeM: [0.065, 0.195, 0.065], sourceUrl: "https://www.cosmpack.com/supplier/collection-a6/" },
    { id: "28mm-bottle-cap", shape: "cap", weight: 0.12, realSizeM: [0.03, 0.015, 0.03], sourceUrl: "https://www.alubottlecap.com/product/28mm-aluminum-ropp-cap/" },
    { id: "carrier-bag-flat", shape: "carrier_bag", weight: 0.35, realSizeM: [0.48, 0.018, 0.50], sourceUrl: "https://dijkstraverpakking.nl/en/packaging/carrier-bags" },
    { id: "500ml-plastic-cup", shape: "cup", weight: 0.08, realSizeM: [0.095, 0.125, 0.095], sourceUrl: "https://plasticcontainer.com.my/catalog/plastic-cup.html" }
  ], sounds: { contact: ["soft crunch", "bottle tap"], ambient: "coastal air" }, sourceFiles: [], bulkDensity: [
    { key: "bulk_density_kg_m3", value: 90, unit: "kg/m³", note: "A published waste-management formula lists 0.09 kg/L as the median bulk density for lightweight packaging waste in an 80 L container. Converted to 90 kg/m³, this gives the smaller volume estimate.", sourceUrl: "https://www.fh-erfurt.de/Dokumente/Module/BKR/Orbit/Formula/Formula_General/e/B_3_6_08-Formel-Density_ENG.pdf", evidenceValues: [0.09] },
    { key: "bulk_density_low_kg_m3", value: 50, unit: "kg/m³", note: "The same published table lists 0.05 kg/L as the median for lightweight packaging waste in a 240 L container. Converted to 50 kg/m³, it marks the outer published-density shoreline.", sourceUrl: "https://www.fh-erfurt.de/Dokumente/Module/BKR/Orbit/Formula/Formula_General/e/B_3_6_08-Formel-Density_ENG.pdf", evidenceValues: [0.05] }
  ] },
  food_waste_bagged: { id: "food_waste_bagged", label: "bagged food waste", category: "food", behaviour: "displace", proceduralItems: ["blank bags", "organic clumps", "plain crates"], items: [
    { id: "filled-refuse-sack", shape: "bin_bag", weight: 0.34, realSizeM: [0.75, 0.75, 0.65], sourceUrl: "https://www.tmpn.com/contents/en-us/p65676_refuse-bags-black.html" },
    { id: "produce-crate", shape: "crate", weight: 0.16, realSizeM: [0.4, 0.25, 0.3], sourceUrl: "https://apoloplast.in/index.php/plastic-crates/" },
    { id: "food-waste-clump", shape: "food_clump", weight: 0.50, realSizeM: [0.16, 0.14, 0.16], sourceUrl: "https://link.springer.com/article/10.1007/s44173-026-00039-7", sizeNote: "Approximate piece proxy: a 250 g portion at the kit's sourced lower-bound bulk density is about 2 L, or a 0.16 m sphere-equivalent; this low-poly clump is illustrative." }
  ], sounds: { contact: ["soft thud", "bag rustle"], ambient: "soft air" }, sourceFiles: [], bulkDensity: [
    { key: "bulk_density_kg_m3", value: 120, unit: "kg/m³", note: "A published food-waste density range begins at 120 kg/m³. This lower-bound estimate gives an upper-bound volume; composition and compaction change the actual volume.", sourceUrl: "https://link.springer.com/article/10.1007/s44173-026-00039-7", evidenceValues: [120] }
  ] },
  people_diverse: { id: "people_diverse", label: "diverse people", category: "people", behaviour: "crowd_react", proceduralItems: ["varied human silhouettes", "group clusters"], sounds: { contact: ["footsteps"], ambient: "quiet crowd tone" }, sourceFiles: [] },
  rock_strata: { id: "rock_strata", label: "layered rock", category: "rock", behaviour: "static", proceduralItems: ["strata blocks", "boulders"], sounds: { contact: ["dry footstep"], ambient: "open air" }, sourceFiles: [] },
  ground_natural: { id: "ground_natural", label: "natural ground", category: "ground", behaviour: "static", proceduralItems: ["grass", "soil", "field grid"], sounds: { contact: ["soft ground step"], ambient: "open air" }, sourceFiles: [] },
  ground_urban: { id: "ground_urban", label: "urban ground", category: "ground", behaviour: "static", proceduralItems: ["asphalt", "concrete", "block grid"], sounds: { contact: ["firm step"], ambient: "distant city air" }, sourceFiles: [] },
  water_body: { id: "water_body", label: "water surface", category: "water", behaviour: "pile", proceduralItems: ["waterline", "surface ripples"], sounds: { contact: ["water movement"], ambient: "soft water air" }, sourceFiles: [] },
  banknotes_sgd: { id: "banknotes_sgd", label: "generic banknotes", category: "money", behaviour: "static", proceduralItems: ["blank note planes", "generic coin markers"], sounds: { contact: ["paper touch"], ambient: "soft air" }, sourceFiles: [] },
  banknotes_generic: { id: "banknotes_generic", label: "generic banknotes", category: "money", behaviour: "static", proceduralItems: ["blank note planes", "generic coin markers"], sounds: { contact: ["paper touch"], ambient: "soft air" }, sourceFiles: [] },
  generic_crates: { id: "generic_crates", label: "generic crates", category: "generic", behaviour: "static", proceduralItems: ["blank boxes", "neutral markers"], sounds: { contact: ["soft crate tap"], ambient: "soft air" }, sourceFiles: [] }
};

export function getMaterialKit(id: MaterialKitId) { return MATERIAL_KITS[id]; }
