import type { WorldSpec } from "@fathom/spec";

export type AltitudeBenchmark = { label: string; value: number; sources: { label: string; url: string }[]; note: string };

export const SINGAPORE_ALTITUDE_BENCHMARKS: AltitudeBenchmark[] = [
  { label: "4-storey height guide", value: 15.3, sources: [{ label: "URA floor-height guide", url: "https://www.ura.gov.sg/uol/-/media/User%20Defined/URA%20Online/development-control/Street%20Block%20Plans/5-91e.pdf" }], note: "4.5 m first storey + 3 × 3.6 m upper storeys" },
  { label: "16-storey comparison", value: 44.8, sources: [{ label: "URA · 16-storey example", url: "https://www.ura.gov.sg/-/media/Corporate/Guidelines/Development-control/Circulars/2025/Dec/dc25-11/BBB/dc25-11.pdf#page=3" }, { label: "HDB · typical storey height", url: "https://www.hdb.gov.sg/cs/infoweb/-/media/doc/BQG/bim-guide-v2.ashx#page=61" }], note: "16 storeys × a sourced 2.8 m floor-height example; illustrative" },
  { label: "Marina Bay Sands", value: 200, sources: [{ label: "MBS hotel factsheet", url: "https://www.marinabaysands.com/content/dam/singapore/marinabaysands/master/main/home/company-information/media-centre/factsheets/amenities/marina-bay-sands-hotel.pdf" }], note: "Hotel tower height" }
];

export const NEUTRAL_ALTITUDE_BENCHMARKS: AltitudeBenchmark[] = [
  { label: "10-storey residential guide · U.S.", value: 32.9, sources: [{ label: "PNNL · floor-to-floor heights", url: "https://www.pnnl.gov/main/publications/external/technical_reports/PNNL-26949.pdf#page=24" }], note: "10 × 3.29 m, the report's average floor-to-floor height for high-rise multi-family residential buildings; illustrative" },
  { label: "Great Pyramid · current height", value: 138.5, sources: [{ label: "UNESCO · Memphis and its Necropolis", url: "https://whc.unesco.org/en/list/86/" }], note: "Approximate remaining height of the Great Pyramid" },
  { label: "Eiffel Tower", value: 330, sources: [{ label: "Eiffel Tower · key figures", url: "https://www.toureiffel.paris/en/the-monument/key-figures" }], note: "Height including its antenna" }
];

export function altitudeBenchmarksFor(spec: WorldSpec) {
  return /singapore|\bsg\b/i.test(`${spec.claim.text} ${spec.quantity.scope}`) ? SINGAPORE_ALTITUDE_BENCHMARKS : NEUTRAL_ALTITUDE_BENCHMARKS;
}

export function altitudeFieldSize(spec: WorldSpec) {
  const footprint = spec.encoding.embodiment.footprint;
  return {
    widthM: footprint?.widthM ?? spec.encoding.layout.pathLengthM,
    depthM: footprint?.depthM ?? spec.encoding.layout.laneWidthM
  };
}
