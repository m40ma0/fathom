import { createHash } from "node:crypto";
import { encode } from "@fathom/encoder";
import type { WorldStore } from "@fathom/gallery";
import { parseClaim, type ParseOptions } from "@fathom/parser";
import { assertDisplayableWorld, validateWorldSpec, type Metaphor, type Source } from "@fathom/spec";

const UNEP = "https://www.unep.org/en/news-and-stories/press-release/world-squanders-over-1-billion-meals-day-un-report";
const NPS = "https://home.nps.gov/grca/learn/management/statistics.htm";
const NEA_FOOD = "https://www.nea.gov.sg/service-and-information/waste-management/waste-minimisation-recycling/food-waste-management";
const seedClaims: { key: string; claim: string; sourceUrl: string; metaphor?: Metaphor; assumptions?: ParseOptions["assumptions"]; primarySource?: Omit<Source, "retrieved"> }[] = [
  { key: "hunger-global-2022", claim: "783 million people affected by hunger worldwide in 2022", sourceUrl: UNEP },
  { key: "births-global-2024", claim: "132,405,927 births per year worldwide in 2024", sourceUrl: "https://population.un.org/dataportal/data/indicators/57/locations/900/start/2018/end/2025/table/pivotbylocation" },
  { key: "urban-population-global-2018", claim: "56% of the world population lived in urban areas worldwide in 2018", sourceUrl: "https://data.worldbank.org/indicator/SP.URB.TOTL.IN.ZS?end=2018&start=1987" },
  { key: "grand-canyon-area", claim: "Grand Canyon National Park covers 4,931 square kilometres", sourceUrl: NPS },
  { key: "grand-canyon-visitors-2024", claim: "4,919,163 visitors to Grand Canyon National Park in Arizona in 2024", sourceUrl: NPS },
  { key: "colorado-river-length", claim: "The Colorado River through the Grand Canyon measures 447 kilometres", sourceUrl: NPS },
  { key: "grand-canyon-volume", claim: "The Grand Canyon has a volume of 4.17 trillion cubic metres", sourceUrl: NPS },
  { key: "colorado-river-formation-age", claim: "The Colorado River established its course through the Grand Canyon approximately 6 million years ago", sourceUrl: NPS },
  {
    key: "food-waste-global-2022", claim: "1.05 billion tonnes of food waste worldwide in 2022", sourceUrl: UNEP, metaphor: "volume_solid",
  },
  {
    key: "food-waste-singapore-2025", claim: "Singapore generated 790,000 tonnes of food waste in 2025", sourceUrl: NEA_FOOD, metaphor: "volume_solid",
  },
  {
    key: "education-cost-global-2030", claim: "10 trillion USD per year global cost of education gaps by 2030", sourceUrl: "https://www.unesco.org/en/articles/out-school-children-and-educational-gaps-cost-global-economy-10000-billion-year?id=680", metaphor: "money_physical",
    assumptions: [
      { key: "note_denomination", value: 1, unit: "USD per note", note: "Each selected Federal Reserve note has a face value of US$1.", sourceUrl: "https://www.uscurrency.gov/denominations/1" },
      { key: "note_area_m2", value: 0.010338947064, unit: "m²", note: "Calculated from the published note dimensions, 6.14 × 2.61 inches, with inches converted to metres before multiplying.", sourceUrl: "https://www.uscurrency.gov/denominations/1", evidenceValues: [6.14, 2.61] },
      { key: "note_thickness_m", value: 0.00010922, unit: "m", note: "Calculated from the cited 0.0043-inch note thickness using 0.0254 metres per inch.", sourceUrl: "https://www.livebuys.com/guides/us-paper-money-sizes", evidenceValues: [0.0043] },
      { key: "unit_price", value: 1, unit: "coin", note: "A U.S. dollar coin has a face value of US$1, so the amount is represented as one-dollar coins.", sourceUrl: "https://www.usmint.gov/content/usmint/us/en/learn/coins-and-medals/circulating-coins/coin-specifications.html" },
      { key: "item_depth_m", value: 0.002, unit: "m", note: "The U.S. Mint lists the one-dollar coin as 2 mm thick. That sourced thickness sets the marker spacing; it does not claim that loose coins are stacked.", sourceUrl: "https://www.usmint.gov/content/usmint/us/en/learn/coins-and-medals/circulating-coins/coin-specifications.html", evidenceValues: [2] }
    ]
  },
  {
    key: "electricity-generation-global-2025", claim: "31.8 trillion kilowatt-hours of electricity generated in the world in 2025", sourceUrl: "https://www.eia.gov/todayinenergy/detail.php?id=68525", metaphor: "volume_solid",
    assumptions: [
      { key: "energy_density_j_m3", value: 33_492_219_293.5, unit: "J/m³", note: "Gasoline-equivalent energy density is calculated from the EIA value of 120,166 Btu per U.S. gallon, using 1 Btu = 1,055.05585262 J and 1 U.S. gallon = 0.003785411784 m³.", sourceUrl: "https://www.eia.gov/energyexplained/units-and-calculators/energy-conversion-calculators.php", evidenceValues: [120166] }
    ]
  },
  {
    key: "plastic-waste-singapore-2024", claim: "Singapore generated 918,000 tonnes of plastic waste in 2024",
    sourceUrl: "https://www.mse.gov.sg/latest-news/written-reply-to-parliamentary-question-on-trends-in-plastic-waste-generated-nov-2025/",
    metaphor: "volume_solid",
    assumptions: [
      { key: "reference_population_people", value: 6_036_900, unit: "people", sourceValue: 6_036.9, sourceUnit: "thousand people", note: "Singapore's total population was 6,036.9 thousand in June 2024; converted from thousands to people for an illustrative equal-share calculation.", sourceUrl: "https://isomer-user-content.by.gov.sg/520/e93d841f-a313-4ca9-b61c-d48079ed7f8c/Population_in_Brief_2025.pdf" },
      { key: "average_household_size", value: 3.09, unit: "people per resident household", note: "The average resident household size was 3.09 persons in 2024. Applying this to the national equal-share estimate is illustrative; it is not a measured household waste total.", sourceUrl: "https://data.gov.sg/datasets/d_2bc812dbfd1e485638435fcdf7aac196/view", evidenceValues: [3.09] },
      { key: "semakau_area_m2", value: 3_500_000, unit: "m²", sourceValue: 350, sourceUnit: "hectares", note: "Semakau Landfill's 350 hectares are converted to 3.5 km² (3,500,000 m²) for a footprint comparison.", sourceUrl: "https://www.mse.gov.sg/policies/waste-management/" }
    ]
  },
  {
    key: "plastic-waste-ocean-2019", claim: "1.7 million tonnes of plastic waste end up in the ocean worldwide in 2019",
    sourceUrl: "https://ourworldindata.org/data-insights/what-share-of-plastic-waste-ends-up-in-the-ocean",
    metaphor: "volume_solid",
    primarySource: {
      title: "Global Plastics Outlook: Economic Drivers, Environmental Impacts and Policy Options",
      publisher: "OECD",
      url: "https://www.oecd.org/en/publications/global-plastics-outlook_de747aef-en/full-report/component-6.html",
      quote: "with 1.7 Mt flowing into the ocean in 2019",
      verified: true
    }
  }
];

export type SeedReportEntry = { claim: string; status: "published" | "updated" | "unchanged" | "skipped"; slug?: string; failedAssumption?: { key: string; sourceUrl: string; evidenceValues: number[] }; optionalFailures?: { key: string; sourceUrl: string; evidenceValues: number[]; reason: string }[]; reason?: string };
type EncodableQuantity = {
  value: number;
  unit: string;
  siValue: number;
  siUnit: string;
  dimension: "count" | "mass" | "volume" | "area" | "length" | "duration" | "money" | "rate" | "proportion" | "energy";
  subject: string;
  scope: string;
  quantityKind?: "flow" | "stock";
  numerator?: number;
  denominator?: number;
};
type CanonicalQuantity = Pick<EncodableQuantity, "value" | "unit" | "siValue" | "siUnit">;
type CanonicalAssumption = { key: string; value: number };

export async function seedVerifiedWorlds(store: WorldStore, parser: typeof parseClaim = parseClaim, report?: SeedReportEntry[]): Promise<number> {
  const outcomes = await Promise.allSettled(seedClaims.map(async (seed) => {
    const parsed = await parser(seed.claim, { sourceUrl: seed.sourceUrl, ...(seed.assumptions ? { assumptions: seed.assumptions } : {}) });
    if ("detail" in parsed) {
      if (report) report.push({ claim: seed.claim, status: "skipped", ...(parsed.failedAssumption ? { failedAssumption: { key: parsed.failedAssumption.key, sourceUrl: parsed.failedAssumption.sourceUrl, evidenceValues: parsed.failedAssumption.evidenceValues } } : {}), reason: parsed.detail });
      throw new Error(parsed.detail);
    }
    const completeQuantity = requireEncodableQuantity(parsed.quantity);
    const quantity: EncodableQuantity = { ...completeQuantity, scope: removeUnclaimedScopeYears(completeQuantity.scope, seed.claim) };
    const sources = seed.primarySource
      ? [{ ...seed.primarySource, retrieved: new Date().toISOString().slice(0, 10) }, ...parsed.sources]
      : parsed.sources;
    const assumptions = seed.primarySource
      ? parsed.assumptions.map((assumption) => ({ ...assumption, sourceIndex: assumption.sourceIndex + 1 }))
      : parsed.assumptions;
    const canonicalAssumptions = requireCanonicalAssumptions(assumptions);
    const spec = encode(quantity, sources, assumptions, { claimText: seed.claim, ...(seed.metaphor ? { metaphor: seed.metaphor } : {}) });
    const checked = validateWorldSpec(spec);
    if ("errors" in checked) throw new Error(checked.errors.join("; "));
    assertDisplayableWorld(checked.data);
    const contentHash = hashSeedContent(seed.claim, quantity, sources, canonicalAssumptions);
    const matches = (await store.rawRecords()).flatMap(({ slug, record }) => {
      const oldSpec = record.spec as { claim?: { text?: string }; integrity?: { supersededBy?: string; seedKey?: string } } | undefined;
      return oldSpec?.integrity?.seedKey === seed.key || oldSpec?.claim?.text === seed.claim
        ? [{ slug, record, oldSpec }]
        : [];
    });
    const current = matches.filter(({ record, oldSpec }) => record.published !== false && !oldSpec.integrity?.supersededBy)
      .sort((left, right) => String((right.record.spec as any).createdAt).localeCompare(String((left.record.spec as any).createdAt)))[0];
    if (current) {
      const currentSpec = current.record.spec as typeof checked.data;
      const currentQuantity = requireEncodableQuantity(currentSpec.quantity);
      const currentAssumptions = requireCanonicalAssumptions(currentSpec.assumptions);
      const previousHash = hashSeedContent(currentSpec.claim.text, currentQuantity, currentSpec.sources, currentAssumptions);
      if (previousHash === contentHash) {
        if (!currentSpec.integrity.seedContentHash || currentSpec.integrity.seedKey !== seed.key) {
          await store.put({ ...currentSpec, integrity: { ...currentSpec.integrity, seedContentHash: contentHash, seedKey: seed.key } }, true);
        }
        report?.push({ claim: seed.claim, status: "unchanged", slug: currentSpec.id, ...(parsed.optionalAssumptionFailures?.length ? { optionalFailures: parsed.optionalAssumptionFailures } : {}) });
        return false;
      }

      const changes = describeSeedContentChanges(
        canonicalSeedContent(currentSpec.claim.text, currentQuantity, currentSpec.sources, currentAssumptions),
        canonicalSeedContent(seed.claim, quantity, sources, canonicalAssumptions)
      );
      const replacementId = await allocateSeedId(store, contentHash);
      const replacement = { ...checked.data, id: replacementId, integrity: { ...checked.data.integrity, seedContentHash: contentHash, seedKey: seed.key } };
      await store.put(replacement, true);
      for (const old of matches.filter(({ record, oldSpec }) => record.published !== false && !oldSpec.integrity?.supersededBy)) {
        await store.supersede(old.slug, replacement.id);
      }
      console.info(`Fathom seed ${seedLabel(seed.claim)} changed ${changes.join(", ") || "canonical content"}; superseded ${currentSpec.id} with ${replacement.id}.`);
      report?.push({ claim: seed.claim, status: "updated", slug: replacement.id, ...(parsed.optionalAssumptionFailures?.length ? { optionalFailures: parsed.optionalAssumptionFailures } : {}) });
      return true;
    }

    const replacementId = await allocateSeedId(store, contentHash);
    const replacement = { ...checked.data, id: replacementId, integrity: { ...checked.data.integrity, seedContentHash: contentHash, seedKey: seed.key } };
    await store.put(replacement, true);
    if (matches.length) await store.redirectAliasesTo(matches.map(({ slug }) => slug), replacement.id);
    report?.push({ claim: seed.claim, status: matches.length ? "updated" : "published", slug: replacement.id, ...(parsed.optionalAssumptionFailures?.length ? { optionalFailures: parsed.optionalAssumptionFailures } : {}) });
    return true;
  }));
  let added = 0;
  outcomes.forEach((outcome, index) => {
    if (outcome.status === "fulfilled") { if (outcome.value) added++; }
    else {
      const seed = seedClaims[index]!;
      const message = outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
      const failure = report?.slice().reverse().find((entry) => entry.claim === seed.claim && entry.status === "skipped");
      if (report && !failure) report.push({ claim: seed.claim, status: "skipped", reason: message });
      console.warn(`Fathom skipped seed ${index + 1} “${seed.claim}”: ${failure?.failedAssumption ? `assumption ${failure.failedAssumption.key} at ${failure.failedAssumption.sourceUrl} (evidence tried: ${failure.failedAssumption.evidenceValues.join(", ")}) — ` : ""}${message}`);
    }
  });
  if (process.env.NODE_ENV !== "production") for (const entry of report ?? []) {
    for (const failure of entry.optionalFailures ?? []) {
      console.warn(`Fathom omitted optional feature assumption “${failure.key}” for “${entry.claim}”: ${failure.sourceUrl} (evidence tried: ${failure.evidenceValues.join(", ") || "converted value"}) — ${failure.reason}`);
    }
  }
  return added;
}

function requireEncodableQuantity(quantity: Partial<EncodableQuantity>): EncodableQuantity {
  if (typeof quantity.value !== "number" || typeof quantity.unit !== "string" || typeof quantity.siValue !== "number" || typeof quantity.siUnit !== "string" || typeof quantity.dimension !== "string" || typeof quantity.subject !== "string" || typeof quantity.scope !== "string") {
    throw new Error("The verified seed quantity is incomplete.");
  }
  return quantity as EncodableQuantity;
}

function requireCanonicalAssumptions(assumptions: { key?: string; value?: number }[]): CanonicalAssumption[] {
  return assumptions.map((assumption) => {
    if (typeof assumption.key !== "string" || typeof assumption.value !== "number") throw new Error("A verified seed assumption is incomplete.");
    return { key: assumption.key, value: assumption.value };
  });
}

type CanonicalSeedContent = {
  claim: string;
  quantity: CanonicalQuantity;
  sources: { url: string; quote: string }[];
  assumptions: CanonicalAssumption[];
};

function canonicalSeedContent(
  claim: string,
  quantity: CanonicalQuantity,
  sources: Source[],
  assumptions: CanonicalAssumption[]
): CanonicalSeedContent {
  return {
    claim: normalizeWhitespace(claim),
    quantity: {
      value: quantity.value,
      unit: normalizeWhitespace(quantity.unit),
      siValue: quantity.siValue,
      siUnit: normalizeWhitespace(quantity.siUnit)
    },
    sources: sources.map((source) => ({
      url: canonicalSourceUrl(source.url),
      quote: source.verified ? normalizeWhitespace(source.quote ?? "") : ""
    })).sort((left, right) => left.url.localeCompare(right.url) || left.quote.localeCompare(right.quote)),
    assumptions: assumptions.map(({ key, value }) => ({ key: normalizeWhitespace(key), value }))
      .sort((left, right) => left.key.localeCompare(right.key) || left.value - right.value)
  };
}

function hashSeedContent(
  claim: string,
  quantity: CanonicalQuantity,
  sources: Source[],
  assumptions: CanonicalAssumption[]
) {
  const canonical = canonicalSeedContent(claim, quantity, sources, assumptions);
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

function describeSeedContentChanges(previous: CanonicalSeedContent, next: CanonicalSeedContent) {
  const fields = (content: CanonicalSeedContent) => {
    const output = new Map<string, string>([
      ["claim.text", content.claim],
      ["quantity.value", String(content.quantity.value)],
      ["quantity.unit", content.quantity.unit],
      ["quantity.siValue", String(content.quantity.siValue)],
      ["quantity.siUnit", content.quantity.siUnit]
    ]);
    content.sources.forEach((source, index) => {
      output.set(`sources[${index}].url`, source.url);
      output.set(`sources[${index}].quote`, source.quote);
    });
    content.assumptions.forEach((assumption) => output.set(`assumptions[${assumption.key}].value`, String(assumption.value)));
    return output;
  };
  const before = fields(previous);
  const after = fields(next);
  return [...new Set([...before.keys(), ...after.keys()])]
    .filter((field) => before.get(field) !== after.get(field))
    .map((field) => `${field} ${before.has(field) ? after.has(field) ? "changed" : "removed" : "added"}`);
}

async function allocateSeedId(store: WorldStore, contentHash: string) {
  const stem = `w-${contentHash.slice(0, 24)}`;
  let candidate = stem;
  let suffix = 2;
  while (await store.get(candidate)) candidate = `${stem}-${suffix++}`;
  return candidate;
}

function normalizeWhitespace(value: string) { return value.normalize("NFKC").replace(/\s+/g, " ").trim(); }

function seedLabel(claim: string) {
  if (/^Singapore generated .* food waste/i.test(claim)) return "SG food waste";
  if (/food waste worldwide/i.test(claim)) return "world food waste";
  return claim;
}

function removeUnclaimedScopeYears(scope: string, claim: string) {
  const claimYears = new Set([...claim.matchAll(/\b(?:19|20)\d{2}\b/g)].map((match) => match[0]));
  return scope.replace(/\b(?:19|20)\d{2}\b/g, (year) => claimYears.has(year) ? year : "")
    .replace(/\s*[,;]\s*[,;]?\s*/g, ", ").replace(/\s+/g, " ").replace(/^[,\s]+|[,\s]+$/g, "").trim();
}

function canonicalSourceUrl(input: string) {
  try {
    const url = new URL(input);
    url.hash = "";
    url.hostname = url.hostname.toLowerCase();
    url.pathname = url.pathname.replace(/\/+$/, "") || "/";
    for (const key of [...url.searchParams.keys()]) {
      if (/^utm_/i.test(key) || ["fbclid", "gclid"].includes(key.toLowerCase()) || (url.hostname === "link.springer.com" && ["error", "code"].includes(key.toLowerCase()))) {
        url.searchParams.delete(key);
      }
    }
    url.searchParams.sort();
    return url.toString();
  } catch { return input.trim().toLowerCase(); }
}
