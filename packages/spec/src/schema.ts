import { z } from "zod";

export const Dimension = z.enum(["count", "mass", "volume", "area", "length", "duration", "money", "rate", "proportion", "energy"]);
export const QuantityKind = z.enum(["flow", "stock"]);
export const Metaphor = z.enum(["count_file", "volume_solid", "area_ground", "length_direct", "duration_corridor", "money_physical", "money_equivalence", "rate_stream", "proportion_crowd"]);
export const Source = z.object({
  title: z.string().min(1), publisher: z.string().min(1), url: z.string().url(),
  retrieved: z.string().min(1), quote: z.string().max(120).optional(), verified: z.boolean(), secondary: z.boolean().optional()
});
export const Assumption = z.object({
  key: z.string().min(1), value: z.number().finite(), unit: z.string().min(1), note: z.string().min(1),
  sourceIndex: z.number().int().nonnegative(), sourceValue: z.number().finite().optional(), sourceUnit: z.string().min(1).optional()
}).superRefine((assumption, ctx) => {
  if ((assumption.sourceValue === undefined) !== (assumption.sourceUnit === undefined)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["sourceValue"], message: "A converted assumption must include both its source value and source unit." });
  }
  if (assumption.sourceValue !== undefined && assumption.sourceUnit !== undefined) {
    const source = assumption.sourceUnit.toLowerCase().trim(); const target = assumption.unit.toLowerCase().trim();
    const factor = source === "thousand people" && target === "people" ? 1_000
      : ["ha", "hectare", "hectares"].includes(source) && ["m²", "m2"].includes(target) ? 10_000
        : ["day", "days"].includes(source) && ["s", "sec", "seconds"].includes(target) ? 86_400
          : source === target ? 1 : undefined;
    if (factor === undefined || Math.abs(assumption.sourceValue * factor - assumption.value) > Math.max(1e-8, Math.abs(assumption.value) * 1e-8)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["sourceValue"], message: "The declared source value and unit do not convert to the stored assumption value and unit." });
    }
  }
});
export const Quantity = z.object({
  value: z.number().finite().positive(), unit: z.string().min(1), siValue: z.number().finite().positive(), siUnit: z.string().min(1),
  dimension: Dimension, subject: z.string().min(1), scope: z.string().min(1), quantityKind: QuantityKind.optional(),
  numerator: z.number().nonnegative().optional(), denominator: z.number().positive().optional()
}).superRefine((q, ctx) => {
  if (q.dimension === "proportion" && (q.numerator === undefined || q.denominator === undefined || !Number.isInteger(q.numerator) || !Number.isInteger(q.denominator) || q.numerator > q.denominator)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "A proportion needs numerator and denominator, with numerator no larger than denominator." });
  }
});
export const ReferenceObject = z.enum(["human", "door", "bus", "hdb_flat", "basketball_court", "football_pitch", "shipping_container", "olympic_pool"]);
export const Layout = z.object({
  pathLengthM: z.number().positive(), laneWidthM: z.number().positive(), rows: z.number().int().positive(), spacingM: z.number().positive(),
  itemsRendered: z.number().int().nonnegative(), itemsRepresented: z.number().nonnegative(), itemsPerRendered: z.number().positive(),
  solid: z.object({ widthM: z.number().positive(), depthM: z.number().positive(), heightM: z.number().positive() }).optional(),
  shortWalkReason: z.string().optional(), timeScale: z.number().positive().optional()
});
export const Scale = z.object({ factor: z.number().positive(), statement: z.string().min(1), isOneToOne: z.boolean() });
export const EmbodimentMode = z.enum(["wade", "walk_through", "walk_alongside", "stand_in_stream", "cross_field", "timeline", "aisle"]);
export const MaterialKitId = z.enum(["plastic_mixed", "food_waste_bagged", "people_diverse", "rock_strata", "ground_natural", "ground_urban", "water_body", "banknotes_sgd", "banknotes_generic", "generic_crates"]);
export const EnvironmentId = z.enum(["singapore_coast", "canyon_rim", "open_ocean", "global_neutral"]);
export const Embodiment = z.object({
  mode: EmbodimentMode,
  depthM: z.number().positive().optional(),
  rampLengthM: z.number().positive().optional(),
  footprint: z.object({ widthM: z.number().positive(), depthM: z.number().positive() }).optional(),
  uncertaintyFootprint: z.object({ widthM: z.number().positive(), depthM: z.number().positive(), label: z.string().min(1) }).optional(),
  kitId: MaterialKitId,
  environmentId: EnvironmentId,
  timeSlices: z.object({ unit: z.enum(["day", "week", "month", "year"]), count: z.number().int().positive(), sliceSideM: z.number().positive() }).optional()
});

/** A presentation rule derived from the parsed quantity and selected metaphor. */
export function deriveEmbodiment(quantity: z.infer<typeof Quantity>, metaphor: z.infer<typeof Metaphor>): z.infer<typeof Embodiment> {
  const text = `${quantity.subject} ${quantity.scope} ${quantity.unit}`.toLowerCase();
  const people = /\b(people|person|population|residents?|workers?|students?|visitors?|births?|hunger)\b/.test(text);
  const loose = /\b(plastic|food waste|waste|garbage|rubbish|sand|debris|e-waste|litter|water|liquid)\b/.test(text);
  const environmentId = /singapore|\bsg\b/i.test(text) ? "singapore_coast"
    : /grand canyon|colorado river|canyon/i.test(text) ? "canyon_rim"
      : /ocean|sea|marine/i.test(text) ? "open_ocean" : "global_neutral";
  const kitId = /plastic|litter/i.test(text) ? "plastic_mixed"
    : /food waste|food scraps|organic waste/i.test(text) ? "food_waste_bagged"
      : people ? "people_diverse"
        : quantity.dimension === "money" || /money|dollar|currency|cash|banknote|coin/i.test(text)
          ? /\bsgd\b|s\$|singapore/i.test(`${text} ${quantity.unit}`) ? "banknotes_sgd" : "banknotes_generic"
          : metaphor === "area_ground" || /forest|grass|terrain|land area/i.test(text)
            ? /urban|city|road|concrete/i.test(text) ? "ground_urban" : "ground_natural"
            : metaphor === "length_direct" && /river/i.test(text) ? "ground_natural"
              : /canyon|rock|geology|river/i.test(text) ? "rock_strata"
                : /water|ocean|sea/i.test(text) ? "water_body" : "generic_crates";
  const mode = metaphor === "volume_solid" ? loose ? "wade" : "walk_alongside"
    : metaphor === "count_file" || metaphor === "proportion_crowd" ? people ? "aisle" : "walk_through"
      : metaphor === "area_ground" ? "cross_field"
        : metaphor === "length_direct" ? "walk_through"
          : metaphor === "duration_corridor" ? "timeline"
            : metaphor === "rate_stream" ? "stand_in_stream"
              : metaphor === "money_equivalence" ? people ? "aisle" : "walk_through"
                : "walk_through";
  return { mode, kitId, environmentId };
}
export const Integrity = z.object({
  encoderChoiceNote: z.string().min(1),
  alternatives: z.array(z.object({ metaphor: Metaphor, whyNot: z.string().min(1) })),
  anchorIsEditable: z.boolean(), parentSlug: z.string().optional(), supersededBy: z.string().optional(),
  seedContentHash: z.string().regex(/^[a-f0-9]{64}$/).optional(), seedKey: z.string().min(1).optional()
});
export const WorldSpec = z.object({
  id: z.string().min(1), specVersion: z.literal(1), createdAt: z.string().min(1),
  claim: z.object({ text: z.string().min(1), language: z.string().default("en") }),
  quantity: Quantity, sources: z.array(Source).min(1), assumptions: z.array(Assumption),
  encoding: z.object({ metaphor: Metaphor, scale: Scale, layout: Layout, referenceObjects: z.array(ReferenceObject).min(1), palette: z.string().default("neutral"), embodiment: Embodiment.optional() }),
  walk: z.object({ speedMps: z.literal(1.4), estimatedSeconds: z.number().positive(), milestones: z.array(z.object({ atMetres: z.number().nonnegative(), label: z.string().min(1) })) }),
  readout: z.object({ counterUnit: z.string().min(1), counterPerMetre: z.number().nonnegative() }),
  integrity: Integrity
}).transform((spec) => {
  const inferred = deriveEmbodiment(spec.quantity, spec.encoding.metaphor);
  // Older solid worlds encoded a standing wall. Keep that presentation intact
  // until the store migration re-encodes it; a wall height is never wade depth.
  const legacyWall = !spec.encoding.embodiment && Boolean(spec.encoding.layout.solid);
  const embodiment = spec.encoding.embodiment ?? (legacyWall && inferred.mode === "wade" ? { ...inferred, mode: "walk_alongside" as const } : inferred);
  const legacySolid = spec.encoding.layout.solid;
  const fallbackFootprint = legacySolid
    ? { widthM: legacySolid.widthM * spec.encoding.scale.factor, depthM: legacySolid.depthM * spec.encoding.scale.factor }
    : spec.encoding.metaphor === "area_ground"
      ? { widthM: Math.sqrt(spec.quantity.siValue) / spec.encoding.scale.factor, depthM: Math.sqrt(spec.quantity.siValue) / spec.encoding.scale.factor }
      : { widthM: spec.encoding.layout.pathLengthM, depthM: spec.encoding.layout.laneWidthM };
  return {
    ...spec,
    encoding: {
      ...spec.encoding,
      embodiment: {
        ...embodiment,
        ...(embodiment.mode === "wade" ? {
          depthM: embodiment.depthM ?? 1,
          rampLengthM: embodiment.rampLengthM ?? 10,
          footprint: embodiment.footprint ?? fallbackFootprint
        } : { footprint: embodiment.footprint ?? fallbackFootprint })
      }
    }
  };
}).superRefine((spec, ctx) => {
  spec.sources.forEach((source, i) => {
    if (!source.verified) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["sources", i, "verified"], message: "Every source must be verified before a world can be built." });
  });
  spec.assumptions.forEach((assumption, i) => {
    if (!spec.sources[assumption.sourceIndex]) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["assumptions", i, "sourceIndex"], message: "Assumption sourceIndex must point to an included source." });
  });
  if (spec.encoding.scale.isOneToOne !== (spec.encoding.scale.factor === 1)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["encoding", "scale"], message: "isOneToOne must match whether scale.factor equals 1." });
  }
  if (spec.encoding.scale.factor !== 1 && !spec.encoding.scale.statement.trim()) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["encoding", "scale", "statement"], message: "Scaled worlds need a persistent scale statement." });
  }
  if (spec.encoding.embodiment.mode === "wade" && (!spec.encoding.embodiment.depthM || !spec.encoding.embodiment.footprint)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["encoding", "embodiment"], message: "Wading worlds need an encoded material depth and physical footprint." });
  }
  if (spec.encoding.embodiment.mode === "wade") {
    const depth = spec.encoding.embodiment.depthM;
    if (![0.5, 1, 1.3].some((allowed) => Math.abs((depth ?? 0) - allowed) < 1e-8)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["encoding", "embodiment", "depthM"], message: "Wading depth must be 0.5, 1.0, or 1.3 metres." });
    }
    const statement = spec.encoding.scale.statement;
    if (!statement.includes(`${depth} m`) || !/material depth|wade|waist|knee/i.test(statement) || /wall is the right height|footprint is squeezed/i.test(statement)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["encoding", "scale", "statement"], message: "A wading scale statement must describe the encoded material depth, not a wall." });
    }
  }
  if (spec.quantity.quantityKind === "stock" && spec.encoding.embodiment.timeSlices) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["encoding", "embodiment", "timeSlices"], message: "Time slices can only be applied to flow quantities." });
  }
});

export type WorldSpec = z.infer<typeof WorldSpec>;
export type Quantity = z.infer<typeof Quantity>;
export type Source = z.infer<typeof Source>;
export type Assumption = z.infer<typeof Assumption>;
export type Metaphor = z.infer<typeof Metaphor>;
export type Dimension = z.infer<typeof Dimension>;
export type QuantityKind = z.infer<typeof QuantityKind>;
export type ReferenceObject = z.infer<typeof ReferenceObject>;
export type Embodiment = z.infer<typeof Embodiment>;
export type EmbodimentMode = z.infer<typeof EmbodimentMode>;
export type MaterialKitId = z.infer<typeof MaterialKitId>;
export type EnvironmentId = z.infer<typeof EnvironmentId>;
