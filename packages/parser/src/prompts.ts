export const EXTRACTION_SYSTEM_PROMPT = `Extract a single numeric claim from the user's text and the supplied fetched source page. Return only the provided JSON schema. Do not infer missing values. The value must be explicitly present in the page. Preserve an explicitly stated year; do not invent a year for timeless measurements. Scope must name the place and include a year only when the claim states one. Subject must be a compact noun phrase naming what is measured, without the place, year, verbs, or the unit. Dimension must be one of count, mass, volume, area, length, duration, money, rate, proportion, energy. Do not output coordinates, geometry, layouts, mesh data, or visual instructions. If the claim is ambiguous, return null.`;

export const extractionSchema = {
  name: "fathom_quantity_extraction",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      quantity: {
        type: ["object", "null"], additionalProperties: false,
        properties: {
          value: { type: "number" }, unit: { type: "string" }, dimension: { type: "string", enum: ["count", "mass", "volume", "area", "length", "duration", "money", "rate", "proportion", "energy"] },
          subject: { type: "string" }, scope: { type: "string" }, numerator: { type: ["number", "null"] }, denominator: { type: ["number", "null"] }
        }, required: ["value", "unit", "dimension", "subject", "scope", "numerator", "denominator"]
      }
    }, required: ["quantity"]
  }
} as const;
