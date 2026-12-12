# Encoder rules

> Generated from `packages/encoder/src/metaphors/rules.ts` by `pnpm --filter @fathom/encoder generate:rules`. Update the code rule table, then regenerate this document. Coordinates and geometry remain deterministic TypeScript.

## Shared layout budget

- Locomotion is fixed at **1.4 m/s**. Target walk time is 45 seconds; paths may be 15–180 seconds when the natural representation allows it.
- A natural path that fits the maximum budget stays at 1:1. A longer path is divided by `ceil(naturalPath / 252 m)` and the statement names the distance scale. Short paths stay short at 1:1 and carry a reason in the layout.
- Count layouts widen to at most 40 rows, then group items if the walk or instance budget requires it. Grouped people use recognizable figures; other grouped counts use visible clusters.
- Renderer instances are capped at 150,000. Long count and crowd layouts are divided into 25 m chunks and only chunks within 120 m are visible. Rate streams use the configured observation window and group markers when needed.

## Metaphor table

| Metaphor | Input and layout rule | Persistent honesty note |
|---|---|---|
| `count_file` | One marker per item, spaced from a declared item-depth assumption or the human reference footprint. Generic count spacing is a 0.42 m diagram convention. Rows and grouping are solved to fit the walk and render budgets. | Generic positions do not assert real-world spacing. Grouped markers state how many items they represent. |
| `volume_solid` | Volume uses the source SI value. Mass requires a source-backed bulk density; energy requires a source-backed energy density. The encoder tries HDB-flat, basketball-court, then football-pitch footprints for a 2–40 m height; out-of-range volumes become a cube. Very large solids tile football-pitch footprints before any reduction. | Every conversion includes its assumption note. Any geometric reduction states its linear scale and the resulting volume ratio. |
| `area_ground` | A square plane preserves the sourced area; the walk crosses its diagonal. A representative grid uses documented 105 × 68 m pitch footprints, sampled to at most 500 tile outlines. | The note describes the number of pitch-equivalent areas and any linear scale and area ratio. The grid is representative, not a complete tile-by-tile tiling. |
| `length_direct` | Natural length is walked at 1:1 if it fits. Longer distances use the path solver and keep the original distance in the readout. | The scale badge states how many source metres each displayed metre represents. |
| `duration_corridor` | Duration is mapped along a ladder of 1 m per day, month, year, then 10ⁿ years from 10 to 1,000,000,000, shortened only as needed to fit the walk budget. At most 180 vertical posts are rendered. | The badge reports the effective years per displayed metre, including distance scaling; counters and milestones use years. |
| `proportion_crowd` | The encoder chooses the smallest exact cohort among 100, 1,000, or the full denominator that preserves an integer marked share. Marked figures are deterministically stratified using the world id. | The scale statement reports the represented denominator, marked count, and any distance scale. Figures share the same human silhouette; color marks the numerator. |
| `rate_stream` | Uses the configured observation window at the sourced average rate. Only complete events are emitted; the fractional expected total and floor-rounded event count appear in the encoder note. Markers are grouped to the apparent-size and instance budgets. | Annual totals are converted to per-second averages using 365.25 days/year. This is an average model, not a live event stream. The final partial group is stated. |
| `money_physical` | Requires sourced denomination, note area, and note thickness. The note count is converted to a cube of equal volume. | Each note assumption and its linked source is shown. Any scale comes from the path solver, not a guessed monetary conversion. |
| `money_equivalence` | Requires a sourced unit price and sourced item depth, then delegates to the count layout. | The price, unit, item size, and source notes remain visible. Without both assumptions the encoder refuses this metaphor. |

## Units and validation

`packages/encoder/src/units.ts` is the supported unit registry. Inputs are converted to SI before layout; annual rates use a 365.25-day year. Unsupported units fail with an actionable error rather than being inferred. Alternatives are listed on every encoded world with a reason. The encoder refuses missing source-backed conversions.

Golden specs in `packages/spec/fixtures/` validate layouts. They are marked `FIXTURE — not for display` and rejected by the production display guard.
