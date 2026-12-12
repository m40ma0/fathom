import type { Metaphor } from "@fathom/spec";

type MetaphorRule = {
  inputAndLayout: string;
  honesty: string;
  alternative: Metaphor;
  whyNot: string;
};

export const METAPHOR_RULES: Record<Metaphor, MetaphorRule> = {
  count_file: {
    inputAndLayout: "One marker per item, spaced from a declared item-depth assumption or the human reference footprint. Generic count spacing is a 0.42 m diagram convention. Rows and grouping are solved to fit the walk and render budgets.",
    honesty: "Generic positions do not assert real-world spacing. Grouped markers state how many items they represent.",
    alternative: "volume_solid", whyNot: "A solid volume would need a sourced size or density for each item."
  },
  volume_solid: {
    inputAndLayout: "Volume uses the source SI value. Mass requires a source-backed bulk density; energy requires a source-backed energy density. The encoder tries HDB-flat, basketball-court, then football-pitch footprints for a 2–40 m height; out-of-range volumes become a cube. Very large solids tile football-pitch footprints before any reduction.",
    honesty: "Every conversion includes its assumption note. Any geometric reduction states its linear scale and the resulting volume ratio.",
    alternative: "count_file", whyNot: "A discrete item count would need a sourced item definition and count."
  },
  area_ground: {
    inputAndLayout: "A square plane preserves the sourced area; the walk crosses its diagonal. A representative grid uses documented 105 × 68 m pitch footprints, sampled to at most 500 tile outlines.",
    honesty: "The note describes the number of pitch-equivalent areas and any linear scale and area ratio. The grid is representative, not a complete tile-by-tile tiling.",
    alternative: "length_direct", whyNot: "The square root is only a derived side length and would not show the full sourced area."
  },
  length_direct: {
    inputAndLayout: "Natural length is walked at 1:1 if it fits. Longer distances use the path solver and keep the original distance in the readout.",
    honesty: "The scale badge states how many source metres each displayed metre represents.",
    alternative: "duration_corridor", whyNot: "A time corridor would add a time-to-distance conversion that this length claim does not need."
  },
  duration_corridor: {
    inputAndLayout: "Duration is mapped along a ladder of 1 m per day, month, year, then 10ⁿ years from 10 to 1,000,000,000, shortened only as needed to fit the walk budget. At most 180 vertical posts are rendered.",
    honesty: "The badge reports the effective years per displayed metre, including distance scaling; counters and milestones use years.",
    alternative: "length_direct", whyNot: "A direct path would hide the stated time-to-distance mapping."
  },
  proportion_crowd: {
    inputAndLayout: "The encoder chooses the smallest exact cohort among 100, 1,000, or the full denominator that preserves an integer marked share. Marked figures are deterministically stratified using the world id.",
    honesty: "The scale statement reports the represented denominator, marked count, and any distance scale. Figures share the same human silhouette; color marks the numerator.",
    alternative: "count_file", whyNot: "A plain count file would hide which share of the denominator is marked."
  },
  rate_stream: {
    inputAndLayout: "Uses the configured observation window at the sourced average rate. Only complete events are emitted; the fractional expected total and floor-rounded event count appear in the encoder note. Markers are grouped to the apparent-size and instance budgets.",
    honesty: "Annual totals are converted to per-second averages using 365.25 days/year. This is an average model, not a live event stream. The final partial group is stated.",
    alternative: "count_file", whyNot: "A static count file would hide the sourced events-per-time rate."
  },
  money_physical: {
    inputAndLayout: "Requires sourced denomination, note area, and note thickness. The note count is converted to a cube of equal volume.",
    honesty: "Each note assumption and its linked source is shown. Any scale comes from the path solver, not a guessed monetary conversion.",
    alternative: "money_equivalence", whyNot: "A sourced unit price and item size could show this amount as a count of goods."
  },
  money_equivalence: {
    inputAndLayout: "Requires a sourced unit price and sourced item depth, then delegates to the count layout.",
    honesty: "The price, unit, item size, and source notes remain visible. Without both assumptions the encoder refuses this metaphor.",
    alternative: "money_physical", whyNot: "Sourced banknote dimensions could show this amount as physical cash volume."
  }
};
