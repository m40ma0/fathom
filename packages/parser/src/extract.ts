import type { Dimension } from "@fathom/spec";
import { normalizeUnit } from "@fathom/encoder";
import { EXTRACTION_SYSTEM_PROMPT, extractionSchema } from "./prompts";
import { parseNumeral } from "./sources";

export type ExtractedQuantity = { value: number; unit: string; dimension: Dimension; subject: string; scope: string; numerator?: number; denominator?: number };

const numberExpr = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:\s*(?:thousand|million|billion|trillion|[kmb]))?`;
const unitPhrases = ["meals per day", "meals/day", "items per day", "items/day", "people per day", "people/day", "people per second", "people/second", "births per year", "births/year", "births per day", "births/day", "births per second", "births/second", "tonnes per day", "tonnes/day", "kilowatts", "terawatt-hours", "terawatt-hour", "twh", "kilowatt-hours", "kilowatt-hour", "megawatt-hours", "megawatt-hour", "cubic metres", "cubic meters", "square kilometres", "square kilometers", "square metres", "square meters", "kilometres", "kilometers", "kilometre", "kilometer", "tonnes", "tonne", "kilograms", "kilogram", "kg", "grams", "gram", "g", "litres", "liters", "litre", "liter", "millilitres", "milliliters", "ml", "km²", "km2", "ha", "m²", "m2", "km", "miles", "mile", "metres", "meters", "m", "days", "day", "hours", "hour", "minutes", "minute", "seconds", "second", "years", "year", "visitors", "visitor", "people", "persons", "person", "households", "household", "vehicles", "vehicle", "births", "birth", "trees", "tree", "items", "item", "percent", "%", "SGD", "USD", "S$", "$"];
const canonicalUnit = (unit: string) => unit.toLowerCase() === "persons" ? "people" : unit;
const escapeRegExp = (input: string) => input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function extractLocally(claim: string, _pageText: string): ExtractedQuantity | undefined {
  // Government tables and copied text often flatten the superscript in km²
  // into a separated exponent (for example “4,931 km 2 ”).
  const normalizedClaim = claim.replace(/\bkm\s*\^?\s*2\b/gi, "km²");
  for (const text of [normalizedClaim]) {
    for (const unit of unitPhrases) {
      const escapedUnit = escapeRegExp(unit);
      const before = new RegExp(`(${numberExpr})\\s*${escapedUnit}(?![\\p{L}])`, "iu");
      const after = new RegExp(`${escapedUnit}\\s*(${numberExpr})(?![\\p{L}])`, "iu");
      const match = text.match(before) ?? text.match(after);
      if (!match) continue;
      const rawValue = match[1];
      const value = rawValue ? parseNumeral(rawValue) : undefined;
      if (!value) continue;
      let inputUnit = unit;
      if (unit === "%" || unit.toLowerCase() === "percent") inputUnit = "percent";
      else if (unit === "$") inputUnit = "USD";
      else if (unit === "S$") inputUnit = "SGD";
      else if (["SGD", "USD"].includes(unit)) inputUnit = unit;
      else inputUnit = canonicalUnit(unit);
      try {
        const normalized = normalizeUnit(value, inputUnit);
        const dimension = normalized.dimension;
        const scope = inferScope(claim) || inferScope(text);
        const subject = inferSubject(claim, inputUnit, rawValue ?? "", dimension);
        if (dimension === "proportion") {
          const decimalPlaces = (String(value).split(".")[1] ?? "").length;
          const numerator = Math.round(value * (10 ** decimalPlaces));
          const denominator = 100 * (10 ** decimalPlaces);
          return { value, unit: inputUnit, dimension, subject, scope, numerator, denominator };
        }
        return { value, unit: inputUnit, dimension, subject, scope };
      } catch {
        // Try the next supported unit when a page contains multiple quantities.
      }
    }
  }
  const proportion = claim.match(new RegExp(`(${numberExpr})\\s*(?:people\\s+)?in\\s+(${numberExpr})\\s+(?:people|persons|residents|households)`, "i"));
  if (proportion) {
    const numerator = parseNumeral(proportion[1]!);
    const denominator = parseNumeral(proportion[2]!);
    if (numerator && denominator && denominator >= numerator) return { value: numerator / denominator, unit: "ratio", dimension: "proportion", subject: inferSubject(claim, "people", proportion[0], "proportion"), scope: inferScope(claim), numerator, denominator };
  }
  const genericCount = claim.match(/\b([\d,]+(?:\.\d+)?)\s+([\p{L}][\p{L}-]*(?:\s+[\p{L}][\p{L}-]*){0,2})/iu);
  if (genericCount) {
    const value = parseNumeral(genericCount[1]!);
    const subject = genericCount[2]!
      .replace(/\b(?:in|on|at|during|for|across|of|the|a|an|living|lives|live|had|have|has|are|were|was|is|from|with|worldwide|global|world)\b/gi, " ")
      .replace(/\s+/g, " ").trim();
    if (value && subject) return { value, unit: "items", dimension: "count", subject, scope: inferScope(claim) };
  }
  return undefined;
}

function inferScope(text: string) {
  const year = text.match(/\b(?:19|20)\d{2}\b/)?.[0];
  const place = text.match(/\b(?:Grand Canyon National Park|Grand Canyon|Colorado River|Singapore|Paris|Yellowstone National Park|Yellowstone|worldwide|global|world|United States|U\.S\.|USA|United Kingdom|UK|England|China|India|Japan|Australia|Canada|Europe|Asia|Africa|Indonesia|Malaysia|New Zealand|Philippines|South Korea|Korea|Germany|France|Brazil|Mexico|Nepal|Russia|Arizona|Earth)\b/i)?.[0];
  if (year) return (place ? place + ", " : "") + year;
  return place ?? "";
}

function inferSubject(claim: string, unit: string, number: string, dimension: Dimension) {
  let remaining = claim.replace(/https?:\/\/\S+/gi, " ").replace(new RegExp(escapeRegExp(number), "i"), " ").replace(new RegExp(escapeRegExp(unit), "i"), " ").replace(/\b(?:19|20)\d{2}\b/g, " ");
  const geography = ["Grand Canyon National Park", "Grand Canyon", "Colorado River", "Singapore", "United States", "United Kingdom", "Yellowstone National Park", "Yellowstone", "Arizona", "worldwide", "global", "world", "Earth"];
  for (const place of geography) remaining = remaining.replace(new RegExp(`\\b${escapeRegExp(place)}\\b`, "gi"), " ");
  const stopWords = /\b(?:in|on|at|during|for|across|through|of|the|a|an|about|approximately|roughly|around|ago|old|long|measures?|covers?|established|course|carving|affected|affect|generated|produced|was|were|is|are|has|had|lived|living|live|people|person|per|year|annually|annual|total|to|from|by|as|with|increased|decreased|reported|volume|length|area|amount|quantity|park|national|visitors?)\b/gi;
  const words = remaining.replace(stopWords, " ").replace(/[,:;()[\]]/g, " ").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const subject = words.join(" ").slice(0, 120);
  if (subject && !/^(?:worldwide|global|world|unknown)$/i.test(subject)) {
    if (/population/i.test(subject) && /urban/i.test(subject)) return "urban population";
    return subject;
  }
  if (/birth/i.test(unit)) return "births";
  if (/people|person/i.test(unit)) return "people";
  return ({ count: unit, mass: "material", volume: "volume", area: "land area", length: "distance", duration: "duration", money: "amount", rate: unit, proportion: "share", energy: "energy" } as Record<Dimension, string>)[dimension];
}

export async function extractWithModel(claim: string, pageText: string): Promise<ExtractedQuantity | undefined> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return undefined;
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST", headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({ model: process.env.OPENAI_MODEL || "gpt-4o-mini", temperature: 0, response_format: { type: "json_schema", json_schema: extractionSchema }, messages: [
      { role: "system", content: EXTRACTION_SYSTEM_PROMPT },
      { role: "user", content: `USER CLAIM:\n${claim.slice(0, 4000)}\n\nFETCHED SOURCE TEXT:\n${pageText.slice(0, 28_000)}` }
    ] }), signal: AbortSignal.timeout(20_000)
  });
  if (!response.ok) throw new Error("Structured quantity extraction failed. Check the model configuration and try again.");
  const payload = await response.json() as { choices?: { message?: { content?: string } }[] };
  const content = payload.choices?.[0]?.message?.content;
  if (!content) return undefined;
  const result = JSON.parse(content) as { quantity: ExtractedQuantity | null };
  return result.quantity ?? undefined;
}

/** Optional, source-sentence entailment check. It returns undefined when no model key is configured. */
export async function verifyEvidenceEntailment(claim: string, candidateSentence: string): Promise<boolean | undefined> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return undefined;
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || "gpt-4o-mini",
      temperature: 0,
      response_format: { type: "json_schema", json_schema: { name: "claim_entailment", strict: true, schema: { type: "object", properties: { entails: { type: "boolean" } }, required: ["entails"], additionalProperties: false } } },
      messages: [
        { role: "system", content: "Decide whether the quoted source sentence explicitly states the user claim with the same subject meaning, value, place, and year. Do not use outside knowledge. A keyword, crossword clue, question, related topic, or number listed for another purpose is not entailment. Return true only when the sentence itself supports the full claim." },
        { role: "user", content: `CLAIM:\n${claim.slice(0, 1000)}\n\nCANDIDATE SOURCE SENTENCE:\n${candidateSentence.slice(0, 1600)}` }
      ]
    }),
    signal: AbortSignal.timeout(12_000)
  });
  if (!response.ok) throw new Error("The claim evidence could not be checked. Add a direct source URL and try again.");
  const payload = await response.json() as { choices?: { message?: { content?: string } }[] };
  const content = payload.choices?.[0]?.message?.content;
  if (!content) return false;
  try { return (JSON.parse(content) as { entails?: unknown }).entails === true; }
  catch { return false; }
}
