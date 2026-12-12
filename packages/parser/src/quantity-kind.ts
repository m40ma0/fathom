import type { QuantityKind } from "@fathom/spec";

/** Classify an amount from the claim and matched evidence; a date alone is a stock. */
export function inferQuantityKind(text: string, subject = ""): QuantityKind {
  const context = `${text} ${subject}`.toLowerCase();
  if (/\b(?:per\s+(?:day|week|month|year|second)|each\s+(?:day|week|month|year)|every\s+(?:day|week|month|year)|annually|annual|yearly|daily|weekly|monthly|generated|emitted|produced|used|consumed|born|births?|flowed|arrived|visitors?|visitation|visits?|end(?:s|ed)?\s+up)\b/.test(context)) return "flow";
  return "stock";
}
