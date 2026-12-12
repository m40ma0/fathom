import { describe, expect, it, vi } from "vitest";
import { extractLocally } from "../src/extract";
import { normalizeUnit } from "@fathom/encoder";
import { cleanPageText, fetchSource, numberAppears, parseNumeral, scopeIsGrounded, sourceAuthorityRank, subjectMeaningMatches, valueAppearsForYear } from "../src/sources";
import { parseClaim } from "../src/parse";
import { inferQuantityKind } from "../src/quantity-kind";

describe("conservative quantity extraction", () => {
  it("extracts sourced claim values, units and scopes without choosing a page statistic", () => {
    const extracted = extractLocally("1.05 billion meals per day worldwide in 2022", "The page contains many unrelated values.");
    expect(extracted).toMatchObject({ value: 1_050_000_000, dimension: "rate", subject: expect.any(String), scope: "worldwide, 2022" });
  });
  it("defaults to stock unless the claim or its matched wording describes a flow", () => {
    expect(inferQuantityKind("783 million people affected by hunger in 2022", "hunger people")).toBe("stock");
    expect(inferQuantityKind("1.05 billion tonnes in 2022 generated", "food waste tonnes")).toBe("flow");
    expect(inferQuantityKind("1.7 million tonnes of plastic waste end up in the ocean in 2019", "plastic waste tonnes")).toBe("flow");
  });
  it("keeps the seeded subject phrase separate from place, year and claim verbs", () => {
    const cases: [string, string][] = [
      ["783 million people affected by hunger worldwide in 2022", "hunger"],
      ["4,919,163 visitors to Grand Canyon National Park in Arizona in 2024", "visitors"],
      ["132,405,927 births per year worldwide in 2024", "births"],
      ["56% of the world population lived in urban areas worldwide in 2018", "urban population"],
      ["4,931 square kilometres of Grand Canyon National Park in Arizona in 2025", "land area"],
      ["447 kilometres of Grand Canyon National Park length in Arizona in 2025", "distance"],
      ["4.17 trillion cubic metres of Grand Canyon National Park volume in Arizona in 2025", "volume"],
      ["Approximately 6 million years of Colorado River carving in Grand Canyon, Arizona in 2025", "duration"]
    ];
    for (const [claim, subject] of cases) expect(extractLocally(claim, "")?.subject).toBe(subject);
  });
  it("supports visitor counts as a count dimension", () => {
    expect(extractLocally("4,919,163 visitors to Grand Canyon National Park in Arizona in 2024", "")).toMatchObject({ value: 4_919_163, unit: "visitors", dimension: "count", scope: "Grand Canyon National Park, 2024" });
  });
  it("extracts kilometer spellings as length units", () => {
    expect(extractLocally("447 kilometres of river length in Arizona in 2025", "")).toMatchObject({ value: 447, unit: "kilometres", dimension: "length" });
  });
  it("normalizes annual rates and terawatt-hours", async () => {
    const births = extractLocally("132,405,927 births per year worldwide in 2024", "");
    expect(births).toMatchObject({ value: 132_405_927, dimension: "rate", scope: "worldwide, 2024" });
    expect(normalizeUnit(415, "TWh")).toMatchObject({ dimension: "energy", siUnit: "J", siValue: 1_494_000_000_000_000_000 });
  });
  it("reads numerals with either commas or grouped spaces", () => {
    expect(parseNumeral("132 405 927")).toBe(132_405_927);
    expect(numberAppears(132_405_927, "2024 132 405 927 2025").found).toBe(true);
  });
  it("binds values to the correct year in a year-by-year series", () => {
    const text = "Total visitation 2022: 4,732,101 2023: 4,733,705 2024: 4,919,163 2025: 4,430,653";
    expect(valueAppearsForYear(4_919_163, "2024", text)).toBe(true);
    expect(valueAppearsForYear(4_919_163, "2023", text)).toBe(false);
    expect(valueAppearsForYear(800, "2024", "Singapore's 2024 annual report lists 800 apples.")).toBe(true);
  });
  it("binds a claim to the value in its own table row", () => {
    const rows = cleanPageText("<table><tr><th>Year</th><th>Visitors</th></tr><tr><td>2023</td><td>4,733,705</td></tr><tr><td>2024</td><td>4,919,163</td></tr></table>");
    expect(valueAppearsForYear(4_919_163, "2024", rows)).toBe(true);
    expect(valueAppearsForYear(4_919_163, "2023", rows)).toBe(false);
  });
  it("preserves percentage shares as equal percentage parts", () => {
    const extracted = extractLocally("56% of people in Singapore in 2024", "");
    expect(extracted).toMatchObject({ dimension: "proportion", numerator: 56, denominator: 100, scope: "Singapore, 2024" });
  });
  it("recognizes a bare count and keeps the named city and year as scope", () => {
    expect(extractLocally("There are 12 unicorns living in Paris in 2024", "")).toMatchObject({ value: 12, unit: "items", dimension: "count", subject: "unicorns", scope: "Paris, 2024" });
  });
  it("rejects a unicorn claim about animals when the source means startups", () => {
    expect(subjectMeaningMatches("unicorns", "There are 12 unicorns living in Paris in 2024", "12 startups that could become France's next unicorns" )).toBe(false);
    expect(subjectMeaningMatches("unicorn startups", "12 unicorn startups in Paris in 2024", "12 startups that could become France's next unicorns" )).toBe(true);
    expect(subjectMeaningMatches("unicorns", "There are 12 unicorns living in Paris in 2024", "WHAT UNICORNS LIVE IN - Crossword Clue - 20 answers" )).toBe(false);
  });
  it("accepts named-place timeless facts without inventing a year", () => {
    const quantity = extractLocally("4,931 square kilometres of Grand Canyon National Park", "");
    expect(quantity?.scope).toBe("Grand Canyon National Park");
    expect(scopeIsGrounded(quantity!.scope, "4,931 square kilometres of Grand Canyon National Park", "Grand Canyon National Park covers 4,931 square kilometres.")).toBe(true);
  });
  it("requires manual/source details instead of inferring from an arbitrary page", () => {
    expect(extractLocally("", "This report has 100, 2024, and 20 other statistics.")).toBeUndefined();
  });
});

describe("fail-closed source boundary", () => {
  it("refuses a claim without a source", async () => {
    await expect(parseClaim("784,000 tonnes of waste in Singapore in 2024", { sourceSearcher: async () => [] })).resolves.toMatchObject({ ok: false, reason: "no_source" });
  });
  it("searches for a candidate page and still verifies it before returning a quantity", async () => {
    const parsed = await parseClaim("800 items of apples in Singapore in 2024", {
      sourceSearcher: async () => ["https://data.gov.sg/claim"],
      sourceFetcher: async (url) => ({ url, title: "Claim", publisher: "example.com", text: "Singapore 2024: 800 items of apples.", retrieved: "2026-12-07" })
    });
    expect(parsed).toMatchObject({ ok: true, quantity: { value: 800, scope: "Singapore, 2024" }, sources: [{ verified: true }] });
  });
  it("fails closed when auto-search finds only crossword, quiz, or SEO pages", async () => {
    const claims = [
      "12 unicorns living in Paris in 2024", "40 dragons in Wales in 2024", "3 moon bases operating in 2024",
      "17 mermaids living in the Atlantic in 2023", "8 time machines in London in 2025", "31 teleportation devices in Tokyo in 2024",
      "22 fairies in Ireland in 2024", "14 alien cities on Mars in 2025", "9 phoenixes in Greece in 2023", "6 invisible elephants in Rome in 2024"
    ];
    const urls = ["https://crosswordanswers.example/clue", "https://quizanswers.example/trivia", "https://best-facts.example/top-10"];
    const fetcher = vi.fn(async (url: string) => ({ url, title: "Answer page", publisher: "example", text: "An unrelated answer list contains 12.", retrieved: "2026-12-08" }));
    for (const claim of claims) {
      const parsed = await parseClaim(claim, { sourceSearcher: async () => urls, sourceFetcher: fetcher });
      expect(parsed).toMatchObject({ ok: false, reason: "no_source" });
    }
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("verifies assumptions against their own fetched source and links the source index", async () => {
    const pages = new Map([
      ["https://example.com/claim", { url: "https://example.com/claim", title: "Claim", publisher: "example.com", text: "Singapore 2024: 800 items of apples.", retrieved: "2026-12-07" }],
      ["https://example.com/density", { url: "https://example.com/density", title: "Density", publisher: "example.com", text: "A typical bulk density is 120 kg/m3.", retrieved: "2026-12-07" }]
    ]);
    const parsed = await parseClaim("800 items of apples in Singapore in 2024", {
      sourceUrl: "https://example.com/claim",
      sourceFetcher: async (url) => { const page = pages.get(url); if (!page) throw new Error("missing page"); return page; },
      assumptions: [{ key: "bulk_density_kg_m3", value: 120, unit: "kg/m³", note: "Published typical density.", sourceUrl: "https://example.com/density" }]
    });
    expect(parsed).toMatchObject({ ok: true, sources: [{ verified: true }, { verified: true }], assumptions: [{ sourceIndex: 1 }] });
  });
  it("adds kit density assumptions only after verifying the cited source", async () => {
    const claimUrl = "https://www.mse.gov.sg/plastic-table";
    const densityUrl = "https://density.example/plastic";
    const claimText = cleanPageText("<table><tr><th>Year</th><th>Tonnes of Plastic Waste Generated</th></tr><tr><td>2023</td><td>957,000</td></tr><tr><td>2024</td><td>918,000</td></tr></table>");
    const diagnosticText = `The amount of plastic waste generated in Singapore between 2019 and 2024 is as follows:\n${claimText}`;
    const pages = new Map([
      [claimUrl, { url: claimUrl, title: "Plastic waste", publisher: "mse.gov.sg", text: diagnosticText, retrieved: "2026-12-08" }],
      [densityUrl, { url: densityUrl, title: "Waste density", publisher: "density.example", text: "0.09 kg/L median lightweight packaging density. 0.05 kg/L in the large container.", retrieved: "2026-12-08" }]
    ]);
    const parsed = await parseClaim("Singapore generated 918,000 tonnes of plastic waste in 2024", {
      sourceUrl: claimUrl,
      sourceFetcher: async (url) => {
        if (url === "https://www.fh-erfurt.de/Dokumente/Module/BKR/Orbit/Formula/Formula_General/e/B_3_6_08-Formel-Density_ENG.pdf") {
          return { url, title: "Density formula", publisher: "fh-erfurt.de", text: pages.get(densityUrl)!.text, retrieved: "2026-12-08" };
        }
        const page = pages.get(url); if (!page) throw new Error("missing page"); return page;
      }
    });
    if (!parsed.ok) throw new Error(parsed.detail);
    expect(parsed).toMatchObject({ ok: true, quantity: { value: 918_000, quantityKind: "flow" }, assumptions: [{ key: "bulk_density_kg_m3", value: 90 }, { key: "bulk_density_low_kg_m3", value: 50 }] });
    if (parsed.ok) expect(parsed.sources).toHaveLength(2);
  });
  it("tries an official primary source linked by a verified secondary page first", async () => {
    const secondaryUrl = "https://makanrescue.sg/food-waste";
    const primaryUrl = "https://www.nea.gov.sg/food-waste";
    const densityUrl = "https://link.springer.com/article/10.1007/s44173-026-00039-7";
    const pages = new Map([
      [secondaryUrl, { url: secondaryUrl, title: "Food waste", publisher: "makanrescue.sg", text: "Singapore generated 755,000 tonnes of food waste in 2023.", retrieved: "2026-12-08", candidateUrls: [primaryUrl] }],
      [primaryUrl, { url: primaryUrl, title: "NEA food waste", publisher: "nea.gov.sg", text: "In Singapore in 2023, food waste reached 755,000 tonnes.", retrieved: "2026-12-08" }],
      [densityUrl, { url: densityUrl, title: "Food density", publisher: "link.springer.com", text: "Food waste has bulk density of 120 kg/m³.", retrieved: "2026-12-08" }]
    ]);
    const parsed = await parseClaim("Singapore generated 755,000 tonnes of food waste in 2023", {
      sourceUrl: secondaryUrl,
      sourceFetcher: async (url) => { const page = pages.get(url); if (!page) throw new Error("missing page"); return page; }
    });
    expect(sourceAuthorityRank(primaryUrl)).toBeLessThan(sourceAuthorityRank(secondaryUrl));
    if (!parsed.ok) throw new Error(parsed.detail);
    expect(parsed).toMatchObject({ ok: true, sources: [{ publisher: "nea.gov.sg" }, { publisher: "link.springer.com" }] });
  });
  it("returns no_source for a bare number and unsupported noun when search finds no source", async () => {
    await expect(parseClaim("There are 12 unicorns living in Paris in 2024", { sourceSearcher: async () => [] })).resolves.toMatchObject({ ok: false, reason: "no_source" });
  });
  it("does not verify a value attached to a different year", async () => {
    const url = "https://home.nps.gov/grca/learn/management/statistics.htm";
    const parsed = await parseClaim("4,919,163 visitors to Grand Canyon National Park in Arizona in 2023", {
      sourceUrl: url,
      sourceFetcher: async (candidate) => ({ url: candidate, title: "Grand Canyon visitation", publisher: "nps.gov", text: "Total Visitation 2022: 4,732,101 2023: 4,733,705 2024: 4,919,163 2025: 4,430,653", retrieved: "2026-12-08" })
    });
    expect(parsed).toMatchObject({ ok: false, reason: "unverifiable" });
    if (!parsed.ok) expect(parsed.detail).toBe("The source gives 4,919,163 for 2024, not 2023.");
  });
  it("does not verify the startup sense of an animal claim", async () => {
    const url = "https://sifted.eu/articles/france-startups-unicorns";
    const parsed = await parseClaim("There are 12 unicorns living in Paris in 2024", {
      sourceUrl: url,
      sourceFetcher: async (candidate) => ({ url: candidate, title: "French startups", publisher: "sifted.eu", text: "12 startups that could become France's next unicorns. Paris, 2024.", retrieved: "2026-12-08" })
    });
    expect(parsed).toMatchObject({ ok: false, reason: "unverifiable" });
    if (!parsed.ok) expect(parsed.detail).toMatch(/different sense/i);
  });
  it("blocks local and private source hosts before fetching", async () => {
    await expect(fetchSource("http://127.0.0.1:8080/report")).rejects.toThrow(/private/i);
    await expect(fetchSource("http://localhost/report")).rejects.toThrow(/private|local/i);
  });
});
