import { normalizeUnit } from "@fathom/encoder";
import { MATERIAL_KITS } from "@fathom/kits";
import type { Assumption, Quantity, Source } from "@fathom/spec";
import { extractLocally, extractWithModel, verifyEvidenceEntailment, type ExtractedQuantity } from "./extract";
import { extractUrls, fetchSource, numberAppears, scopeIsGrounded, searchSourceUrls, sourceAuthorityRank, subjectAppearsWithValue, subjectMeaningMatches, valueAppearsForYear, yearAssociatedWithValue, type FetchedSource } from "./sources";
import { inferQuantityKind } from "./quantity-kind";

export type AssumptionFailure = { key: string; sourceUrl: string; evidenceValues: number[]; reason: string };
export type ParseResult =
  | { ok: true; quantity: Quantity; sources: Source[]; assumptions: Assumption[]; optionalAssumptionFailures?: AssumptionFailure[] }
  | { ok: false; reason: "no_quantity" | "no_source" | "unverifiable"; detail: string; failedAssumption?: AssumptionFailure };
type AssumptionInput = Omit<Assumption, "sourceIndex"> & { sourceUrl?: string; evidenceValues?: readonly number[] };
export type ParseOptions = {
  sourceUrl?: string;
  manual?: { value: number; unit: string; dimension?: Quantity["dimension"]; subject: string; scope: string; numerator?: number; denominator?: number };
  assumptions?: AssumptionInput[];
  sourceFetcher?: typeof fetchSource;
  sourceSearcher?: typeof searchSourceUrls;
  entailmentVerifier?: (claim: string, sentence: string) => Promise<boolean | undefined>;
};

const JULIAN_YEAR_SOURCE = "https://ssd.jpl.nasa.gov/astro_par.html";

function annualPeriodAssumption(claimText: string, scope: string, unit: string, quantityKind: Quantity["quantityKind"], dimension: Quantity["dimension"]): AssumptionInput | undefined {
  if (quantityKind !== "flow" || dimension === "rate") return undefined;
  const periodText = `${claimText} ${scope} ${unit}`.toLowerCase();
  if (!/\b(?:per\s+year|each\s+year|every\s+year|annual(?:ly)?|yearly|(?:19|20)\d{2})\b/.test(periodText)) return undefined;
  return {
    key: "flow_period_s", value: 31_557_600, unit: "s",
    note: "The annual total is spread evenly across one Julian year of 365.25 days (31,557,600 seconds) to express an average rate; this is a conversion period, not a live measurement.",
    sourceUrl: JULIAN_YEAR_SOURCE, sourceValue: 365.25, sourceUnit: "days"
  };
}

export async function parseClaim(input: string, options: ParseOptions = {}): Promise<ParseResult> {
  const claimText = input.replace(/https?:\/\/[^\s<>"']+/gi, " ").trim();
  const fetcher = options.sourceFetcher ?? fetchSource;
  const entailmentVerifier = options.entailmentVerifier ?? verifyEvidenceEntailment;
  let candidateUrls = options.sourceUrl ? [options.sourceUrl] : extractUrls(input);
  if (!candidateUrls.length) {
    try {
      const searched = await (options.sourceSearcher ?? searchSourceUrls)(claimText);
      candidateUrls = searched.filter((url) => sourceAuthorityRank(url) <= 1);
      if (searched.length && !candidateUrls.length) return { ok: false, reason: "no_source", detail: "Search found only low-quality or untrusted pages. Add a government, research, statistical, or established news source URL." };
    }
    catch { return { ok: false, reason: "no_source", detail: "Fathom could not search for a source. Add a public source URL and try again." }; }
  }
  if (!candidateUrls.length) return { ok: false, reason: "no_source", detail: "No source was found. Add a public source URL; Fathom never builds an unsourced claim." };

  const candidateQueue = candidateUrls.slice(0, 8);
  const attemptedUrls = new Set<string>();
  let verifiedSecondary: ParseResult | undefined;
  let attempts = 0;
  let lastFailure: ParseResult = { ok: false, reason: "no_source", detail: "No fetched source verified the claim. Add a public source URL that contains its value." };
  for (let queueIndex = 0; queueIndex < candidateQueue.length && attempts < 16; queueIndex++) {
    const candidateUrl = candidateQueue[queueIndex]!;
    if (attemptedUrls.has(candidateUrl)) continue;
    attemptedUrls.add(candidateUrl);
    attempts++;
    let fetched: FetchedSource;
    try { fetched = await fetcher(candidateUrl); }
    catch (error) {
      lastFailure = { ok: false, reason: "no_source", detail: error instanceof Error ? error.message : "The source could not be fetched." };
      continue;
    }
    const primaryLinks = (fetched.candidateUrls ?? []).filter((url) => sourceAuthorityRank(url) <= 1).sort((a, b) => sourceAuthorityRank(a) - sourceAuthorityRank(b));
    const queued = new Set([...attemptedUrls, ...candidateQueue]);
    candidateQueue.splice(queueIndex + 1, 0, ...primaryLinks.filter((url) => !queued.has(url)));

    let extracted: ExtractedQuantity | undefined;
    if (options.manual) {
      extracted = {
        value: options.manual.value, unit: options.manual.unit, dimension: options.manual.dimension ?? "count",
        subject: options.manual.subject, scope: options.manual.scope,
        ...(options.manual.numerator !== undefined ? { numerator: options.manual.numerator } : {}),
        ...(options.manual.denominator !== undefined ? { denominator: options.manual.denominator } : {})
      };
    } else {
      extracted = extractLocally(claimText, fetched.text);
      if (!extracted) {
        try { extracted = await extractWithModel(claimText, fetched.text); }
        catch (error) { lastFailure = { ok: false, reason: "unverifiable", detail: error instanceof Error ? error.message : "The claim could not be extracted." }; continue; }
      }
    }
    if (!extracted) {
      lastFailure = { ok: false, reason: "no_quantity", detail: "Add a quantity and unit to the claim. The searched sources did not establish one unambiguous value." };
      continue;
    }
    if (!Number.isFinite(extracted.value) || extracted.value <= 0 || !extracted.subject.trim() || !extracted.scope.trim()) {
      lastFailure = { ok: false, reason: "unverifiable", detail: "Add a positive quantity, subject, and named place. Fathom also checks any year stated in the claim." };
      continue;
    }

    let normalized: { siValue: number; siUnit: string; dimension: Quantity["dimension"] };
    try {
      normalized = extracted.dimension === "proportion" && extracted.unit.toLowerCase() === "ratio"
        ? { siValue: extracted.value, siUnit: "ratio", dimension: "proportion" }
        : normalizeUnit(extracted.value, extracted.unit, extracted.dimension);
    } catch (error) {
      lastFailure = { ok: false, reason: "unverifiable", detail: error instanceof Error ? error.message : "The quantity unit could not be verified." };
      continue;
    }

    let match = numberAppears(extracted.value, fetched.text);
    if (extracted.dimension === "proportion" && extracted.unit !== "percent" && extracted.numerator !== undefined && extracted.denominator !== undefined) {
      const numeratorFound = numberAppears(extracted.numerator, fetched.text);
      const denominatorFound = numberAppears(extracted.denominator, fetched.text);
      match = { found: numeratorFound.found && denominatorFound.found, ...(numeratorFound.quote ? { quote: numeratorFound.quote } : {}) };
    }
    if (!match.found) {
      lastFailure = { ok: false, reason: "unverifiable", detail: `The value ${extracted.value.toLocaleString()} does not appear in the fetched source. No world was built.` };
      continue;
    }
    if (!subjectAppearsWithValue(extracted.subject, match.quote, fetched.text)) {
      lastFailure = { ok: false, reason: "unverifiable", detail: `The source does not connect ${extracted.value.toLocaleString()} to the claimed subject “${extracted.subject}”. No world was built.` };
      continue;
    }
    const claimYear = extracted.scope.match(/\b(?:19|20)\d{2}\b/)?.[0];
    if (extracted.dimension !== "proportion" && !valueAppearsForYear(extracted.value, claimYear, fetched.text)) {
      const sourceYear = yearAssociatedWithValue(extracted.value, fetched.text);
      lastFailure = { ok: false, reason: "unverifiable", detail: sourceYear
        ? `The source gives ${extracted.value.toLocaleString()} for ${sourceYear}, not ${claimYear}.`
        : `The source lists ${extracted.value.toLocaleString()} for a different year, not ${claimYear}.` };
      // A matched value on a year-bearing primary source is conclusive evidence
      // that this claim's year is wrong. Don't replace that useful diagnosis
      // with later linked pages that happen not to repeat the same value.
      if (sourceYear) return lastFailure;
      continue;
    }
    if (!subjectMeaningMatches(extracted.subject, claimText, `${fetched.title} ${fetched.text}`)) {
      lastFailure = { ok: false, reason: "unverifiable", detail: `The source uses “${extracted.subject}” in a different sense from the claim. No world was built.` };
      continue;
    }
    if (!scopeIsGrounded(extracted.scope, claimText, fetched.text)) {
      lastFailure = { ok: false, reason: "unverifiable", detail: "The stated place and year could not both be confirmed in the claim or fetched source." };
      continue;
    }
    if (match.quote) {
      try {
        const entailed = await entailmentVerifier(claimText, match.quote);
        if (entailed === false) {
          lastFailure = { ok: false, reason: "unverifiable", detail: "The matched source sentence does not state the claimed subject, value, place, and year together. No world was built." };
          continue;
        }
      } catch (error) {
        lastFailure = { ok: false, reason: "unverifiable", detail: error instanceof Error ? error.message : "The source sentence could not be checked for entailment." };
        continue;
      }
    }
    if (extracted.dimension === "proportion" && (extracted.numerator === undefined || extracted.denominator === undefined || extracted.numerator <= 0 || extracted.numerator > extracted.denominator)) {
      lastFailure = { ok: false, reason: "unverifiable", detail: "This proportion needs an explicit positive numerator and denominator." };
      continue;
    }

    const secondary = sourceAuthorityRank(fetched.url) > 1;
    const sources: Source[] = [{ title: fetched.title, publisher: fetched.publisher, url: fetched.url, retrieved: fetched.retrieved, ...(match.quote ? { quote: match.quote } : {}), verified: true, ...(secondary ? { secondary: true } : {}) }];
    const assumptions: Assumption[] = [];
    const optionalAssumptionFailures: AssumptionFailure[] = [];
    let assumptionsVerified = true;
    const explicitAssumptions = options.assumptions ?? [];
    const quantityKind = inferQuantityKind(`${claimText} ${match.quote ?? ""}`, `${extracted.subject} ${extracted.unit}`);
    const periodAssumption = annualPeriodAssumption(claimText, extracted.scope, extracted.unit, quantityKind, normalized.dimension);
    const materialText = `${claimText} ${extracted.subject}`.toLowerCase();
    const kit = /\bplastic\b/.test(materialText) ? MATERIAL_KITS.plastic_mixed
      : /\b(?:food waste|food scraps|organic waste)\b/.test(materialText) ? MATERIAL_KITS.food_waste_bagged : undefined;
    const automaticDensities = extracted.dimension === "mass" && kit?.bulkDensity
      ? kit.bulkDensity.filter((item) => !explicitAssumptions.some((assumption) => assumption.key === item.key)).map((item) => ({ ...item }))
      : [];
    const allAssumptions: AssumptionInput[] = [...explicitAssumptions, ...(periodAssumption && !explicitAssumptions.some((assumption) => assumption.key === periodAssumption.key) ? [periodAssumption] : []), ...automaticDensities];
    for (const assumption of allAssumptions) {
      let assumptionSource = fetched;
      if (assumption.sourceUrl && assumption.sourceUrl !== fetched.url) {
        try { assumptionSource = await fetcher(assumption.sourceUrl); }
        catch (error) {
          const reason = `The source could not be fetched: ${error instanceof Error ? error.message : "fetch failed"}`;
          const failure = { key: assumption.key, sourceUrl: assumption.sourceUrl, evidenceValues: assumptionEvidenceValues(assumption), reason };
          if (isOptionalFeatureAssumption(assumption.key)) { optionalAssumptionFailures.push(failure); continue; }
          lastFailure = { ok: false, reason: "no_source", detail: `The source for assumption “${assumption.key}” could not be fetched: ${failure.reason}`, failedAssumption: failure };
          assumptionsVerified = false; break;
        }
      }
      const evidenceValues = assumptionEvidenceValues(assumption);
      const evidenceMatches = evidenceValues.map((value) => numberAppears(value, assumptionSource.text));
      const assumptionMatch = numberAppears(assumption.value, assumptionSource.text);
      const declaredConversionValid = assumption.sourceValue === undefined || assumption.sourceUnit !== undefined && convertsTo(assumption.sourceValue, assumption.sourceUnit, assumption.value, assumption.unit);
      const evidenceFound = declaredConversionValid && (evidenceValues.length > 0 ? evidenceMatches.every((match) => match.found) : assumptionMatch.found);
      const quoteMatch = evidenceMatches.find((match) => match.quote) ?? assumptionMatch;
      if (!evidenceFound) {
        const reason = `${declaredConversionValid ? `Converted value ${assumption.value.toLocaleString()} ${assumption.unit} was not verified` : `Declared conversion ${assumption.sourceValue} ${assumption.sourceUnit} → ${assumption.value} ${assumption.unit} is invalid`}; source evidence tried: ${evidenceValues.length ? evidenceValues.join(", ") : assumption.value}.`;
        const failure = { key: assumption.key, sourceUrl: assumption.sourceUrl ?? assumptionSource.url, evidenceValues, reason };
        if (isOptionalFeatureAssumption(assumption.key)) { optionalAssumptionFailures.push(failure); continue; }
        lastFailure = { ok: false, reason: "unverifiable", detail: `Assumption “${assumption.key}” ${reason}`, failedAssumption: failure };
        assumptionsVerified = false; break;
      }
      let sourceIndex = sources.findIndex((source) => source.url === assumptionSource.url);
      if (sourceIndex < 0) {
        sourceIndex = sources.length;
        sources.push({ title: assumptionSource.title, publisher: assumptionSource.publisher, url: assumptionSource.url, retrieved: assumptionSource.retrieved, ...(quoteMatch.quote ? { quote: quoteMatch.quote } : {}), verified: true, ...(sourceAuthorityRank(assumptionSource.url) > 1 ? { secondary: true } : {}) });
      }
      const { sourceUrl: _sourceUrl, evidenceValues: _evidenceValues, ...storedAssumption } = assumption;
      assumptions.push({ ...storedAssumption, sourceIndex });
    }
    if (!assumptionsVerified) continue;

    const quantity: Quantity = {
      value: extracted.value, unit: extracted.unit, siValue: normalized.siValue, siUnit: normalized.siUnit,
      dimension: normalized.dimension, subject: extracted.subject.trim(), scope: extracted.scope.trim(),
      quantityKind,
      ...(extracted.numerator !== undefined ? { numerator: extracted.numerator } : {}),
      ...(extracted.denominator !== undefined ? { denominator: extracted.denominator } : {})
    };
    const verifiedResult: ParseResult = { ok: true, quantity, sources, assumptions, ...(optionalAssumptionFailures.length ? { optionalAssumptionFailures } : {}) };
    if (secondary) { verifiedSecondary ??= verifiedResult; continue; }
    return verifiedResult;
  }
  return verifiedSecondary ?? lastFailure;
}

function isOptionalFeatureAssumption(key: string) {
  return ["flow_period_s", "reference_population_people", "average_household_size", "semakau_area_m2"].includes(key);
}

function assumptionEvidenceValues(assumption: AssumptionInput): number[] {
  return assumption.evidenceValues?.length ? [...assumption.evidenceValues] : assumption.sourceValue !== undefined ? [assumption.sourceValue] : [];
}

function convertsTo(sourceValue: number, sourceUnit: string, value: number, unit: string) {
  const source = sourceUnit.toLowerCase().trim(); const target = unit.toLowerCase().trim();
  const factor = source === "thousand people" && target === "people" ? 1_000
    : ["ha", "hectare", "hectares"].includes(source) && ["m²", "m2"].includes(target) ? 10_000
      : ["day", "days"].includes(source) && ["s", "sec", "seconds"].includes(target) ? 86_400
        : source === target ? 1 : undefined;
  return factor !== undefined && Math.abs(sourceValue * factor - value) <= Math.max(1e-8, Math.abs(value) * 1e-8);
}
