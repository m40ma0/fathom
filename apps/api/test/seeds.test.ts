import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileWorldStore } from "@fathom/gallery";
import { encode } from "@fathom/encoder";
import { parseClaim } from "@fathom/parser";
import { seedVerifiedWorlds, type SeedReportEntry } from "../src/seeds";

const unep = "https://www.unep.org/en/news-and-stories/press-release/world-squanders-over-1-billion-meals-day-un-report";
const nps = "https://home.nps.gov/grca/learn/management/statistics.htm";
const births = "https://population.un.org/dataportal/data/indicators/57/locations/900/start/2018/end/2025/table/pivotbylocation";
const worldBank = "https://data.worldbank.org/indicator/SP.URB.TOTL.IN.ZS?end=2018&start=1987";
const density = "https://link.springer.com/article/10.1007/s44173-026-00039-7";
const currency = "https://www.uscurrency.gov/denominations/1";
const thickness = "https://www.livebuys.com/guides/us-paper-money-sizes";
const educationCost = "https://www.unesco.org/en/articles/out-school-children-and-educational-gaps-cost-global-economy-10000-billion-year?id=680";
const mintCoins = "https://www.usmint.gov/content/usmint/us/en/learn/coins-and-medals/circulating-coins/coin-specifications.html";
const worldEnergy = "https://www.eia.gov/todayinenergy/detail.php?id=68525";
const gasolineEnergy = "https://www.eia.gov/energyexplained/units-and-calculators/energy-conversion-calculators.php";
const plasticSingapore = "https://www.mse.gov.sg/latest-news/written-reply-to-parliamentary-question-on-trends-in-plastic-waste-generated-nov-2025/";
const neaFood = "https://www.nea.gov.sg/service-and-information/waste-management/waste-minimisation-recycling/food-waste-management";
const plasticOcean = "https://ourworldindata.org/data-insights/what-share-of-plastic-waste-ends-up-in-the-ocean";
const plasticDensity = "https://www.fh-erfurt.de/Dokumente/Module/BKR/Orbit/Formula/Formula_General/e/B_3_6_08-Formel-Density_ENG.pdf";
const julianYear = "https://ssd.jpl.nasa.gov/astro_par.html";
const sgPopulation = "https://isomer-user-content.by.gov.sg/520/e93d841f-a313-4ca9-b61c-d48079ed7f8c/Population_in_Brief_2025.pdf";
const sgHouseholds = "https://data.gov.sg/datasets/d_2bc812dbfd1e485638435fcdf7aac196/view";
const semakau = "https://www.mse.gov.sg/policies/waste-management/";
const pages = new Map([
  [unep, "Worldwide 2022: 783 million people were affected by hunger. In 2022 1.05 billion tonnes of food waste were generated."],
  [nps, "Grand Canyon National Park, Arizona. 2024 total visitation: 4,919,163. 2025 park statistics: 4,931 km² area, 447 km length, 4.17 trillion m³ volume. The Colorado River established its course through the canyon approximately 6 million years ago."],
  [births, "World Population Prospects total births by sex. 900 World, 2024: 132 405 927."],
  [worldBank, "Urban population (% of total population). World, 2018: 56."],
  [density, "Food waste typically has a bulk density of 120–480 kg/m³."],
  [currency, "A US$1 note has a face value of one dollar and dimensions 6.14 by 2.61 inches."],
  [thickness, "A modern US paper note is about 0.0043 inches thick."],
  [educationCost, "Global cost of education gaps. UNESCO estimates a cost of 10,000 billion dollars a year by 2030."],
  [mintCoins, "A U.S. $1 coin has a face value of one dollar. Thickness: 2.00 mm. Diameter: 26.49 mm."],
  [worldEnergy, "The world generated 31.8 trillion kilowatt-hours of electricity in 2025."],
  [gasolineEnergy, "1 U.S. gallon = 120,166 Btu, based on the published gasoline energy content."]
  ,[plasticSingapore, "The amount of plastic waste generated in Singapore between 2019 and 2024 is as follows:\nYear | Tonnes of Plastic Waste Generated\n2019 | 930,000\n2020 | 868,000\n2021 | 982,000\n2022 | 1,001,000\n2023 | 957,000\n2024 | 918,000"],
  [neaFood, "Singapore food waste generated in 2025 was 790,000 tonnes, an increase from 2024 figures."],
  [plasticOcean, "OECD Global Plastics Outlook data for 2019: 1.7 million tonnes of plastic waste end up in the ocean."],
  [plasticDensity, "Median bulk density for lightweight packaging waste: 0.09 kg/L in an 80 litre container; 0.05 kg/L in a 240 litre container."],
  [julianYear, "Astrodynamic Parameters. day | d | 86400 s. Julian year | y | 365.25 d."],
  [sgPopulation, "Population in Brief 2025. Overall Population ('000) | June 2024 | June 2025. Total population | 6,036.9 | 6,111.2."],
  [sgHouseholds, "Resident Households By Household Size, Annual. Data Series Text | 2025 Numeric | 2024 Numeric. Average Household Size Among Resident Households | 3.06 | 3.09."],
  [semakau, "Semakau Landfill encloses 350 hectares of sea space between two offshore islands."]
]);
const dataDirectory = await mkdtemp(join(tmpdir(), "fathom-seeds-test-"));

describe("verified seed pipeline", () => {
  it("builds the sourced gallery worlds only after the parser verifies each claim and assumption", async () => {
    const store = new FileWorldStore(dataDirectory);
    let reorderEvidence = false;
    let changeCanonicalQuote = false;
    const parser: typeof parseClaim = async (claim, options) => {
      const result = await parseClaim(claim, {
        ...options,
        sourceFetcher: async (url) => {
          const text = pages.get(url);
          if (!text) throw new Error(`Unregistered test source: ${url}`);
          return { url, title: "Source-backed test page", publisher: new URL(url).hostname, text, retrieved: "2026-12-07" };
        }
      });
      if (!reorderEvidence || !result.ok) return result;
      const sources = result.sources.map((source, index) => ({
        ...source,
        retrieved: "2026-12-11",
        ...(source.quote ? { quote: `${source.quote.replace(/\s+/g, "  ")}${changeCanonicalQuote && claim === "783 million people affected by hunger worldwide in 2022" && index === 0 ? " revised" : ""}` } : {})
      })).reverse();
      return {
        ...result,
        sources,
        assumptions: result.assumptions.map((assumption) => ({ ...assumption, sourceIndex: result.sources.length - 1 - assumption.sourceIndex }))
      };
    };
    const added = await seedVerifiedWorlds(store, parser);
    const worlds = await store.list();
    expect(added).toBe(14);
    expect(worlds).toHaveLength(14);
    expect(worlds.every((world) => world.sources.length > 0 && world.sources.every((source) => source.verified))).toBe(true);
    const wadeWorlds = worlds.filter((world) => world.encoding.embodiment.mode === "wade");
    expect(wadeWorlds.length).toBeGreaterThan(0);
    for (const world of wadeWorlds) {
      const slices = world.encoding.embodiment.timeSlices;
      expect(slices?.unit, `${world.id} has no daily square geometry`).toBe("day");
      expect(world.readout.counterPerMetre * slices!.sliceSideM, `${world.id} counter diverges from its day-square grid`).toBeCloseTo(1, 6);
    }
    const sourceFacts = worlds.map((world) => `${world.quantity.siValue}|${world.quantity.siUnit}|${world.sources[0]?.url}`);
    expect(new Set(sourceFacts).size).toBe(sourceFacts.length);
    for (const source of worlds.flatMap((world) => world.sources)) {
      expect(source.quote).toBeTruthy();
      expect(source.quote!.length).toBeLessThanOrEqual(120);
      expect(source.quote!.trim().split(/\s+/).length).toBeLessThanOrEqual(15);
      expect(source.quote).toMatch(/\d/);
    }
    expect(worlds.some((world) => world.quantity.unit === "percent" && world.encoding.scale.statement.includes("equal parts"))).toBe(true);
    expect(worlds.filter((world) => world.quantity.dimension === "count")).toHaveLength(2);
    expect(worlds.find((world) => world.quantity.unit === "births per year")?.quantity.quantityKind).toBe("flow");
    expect(worlds.some((world) => world.quantity.value === 4_919_163 && world.quantity.unit === "visitors")).toBe(true);
    const moneyWorld = worlds.find((world) => world.quantity.dimension === "money");
    expect(moneyWorld?.encoding.metaphor).toBe("money_physical");
    expect(moneyWorld?.integrity.alternatives.some((item) => item.metaphor === "money_equivalence")).toBe(true);
    expect(moneyWorld?.assumptions.map((item) => item.key)).toEqual(expect.arrayContaining(["note_denomination", "note_area_m2", "note_thickness_m", "unit_price", "item_depth_m"]));
    const coinRebuild = encode(moneyWorld!.quantity, moneyWorld!.sources, moneyWorld!.assumptions, { metaphor: "money_equivalence" });
    expect(coinRebuild.encoding.metaphor).toBe("money_equivalence");
    expect(worlds.some((world) => world.quantity.dimension === "energy" && world.encoding.metaphor === "volume_solid")).toBe(true);
    const food = worlds.find((world) => world.quantity.dimension === "mass" && /food waste/i.test(world.quantity.subject))!;
    const singaporeFood = worlds.find((world) => world.quantity.siValue === 790_000_000 && /food waste/i.test(world.quantity.subject))!;
    const canyonVolume = worlds.find((world) => world.quantity.dimension === "volume")!;
    expect(food.quantity.quantityKind).toBe("flow");
    expect(food.encoding.embodiment.mode).toBe("wade");
    expect(food.encoding.embodiment.depthM).toBe(1);
    expect(singaporeFood.encoding.embodiment.mode).toBe("wade");
    expect(singaporeFood.encoding.embodiment.timeSlices?.sliceSideM).toBeGreaterThan(134);
    expect(singaporeFood.encoding.embodiment.timeSlices?.sliceSideM).toBeLessThan(135);
    for (const world of [canyonVolume]) {
      expect(world.encoding.layout.solid!.heightM).toBeGreaterThanOrEqual(2);
      expect(world.encoding.layout.solid!.heightM).toBeLessThanOrEqual(40);
      expect(world.encoding.scale.statement).toMatch(/height remains 1:1/i);
    }
    expect(worlds.find((world) => world.quantity.dimension === "area")!.quantity.scope).not.toMatch(/2025/);
    expect(worlds.filter((world) => /Grand Canyon|Colorado River/i.test(world.quantity.scope)).every((world) => !/2025/.test(world.quantity.scope))).toBe(true);
    expect(worlds.find((world) => world.quantity.dimension === "duration")!.claim.text).not.toMatch(/2025/);
    const plastics = worlds.filter((world) => /plastic/i.test(world.claim.text));
    expect(plastics).toHaveLength(2);
    expect(plastics.every((world) => world.encoding.embodiment.kitId === "plastic_mixed" && world.assumptions.some((item) => item.key === "bulk_density_kg_m3"))).toBe(true);
    const singaporePlastic = plastics.find((world) => /Singapore/i.test(world.claim.text))!;
    const verifiedKeys = singaporePlastic.assumptions.filter((item) => singaporePlastic.sources[item.sourceIndex]?.verified).map((item) => item.key);
    expect(verifiedKeys).toEqual(expect.arrayContaining(["flow_period_s", "reference_population_people", "average_household_size", "semakau_area_m2"]));
    expect(singaporePlastic.assumptions.find((item) => item.key === "reference_population_people")).toMatchObject({ value: 6_036_900, sourceValue: 6_036.9, sourceUnit: "thousand people" });
    expect(singaporePlastic.assumptions.find((item) => item.key === "semakau_area_m2")).toMatchObject({ value: 3_500_000, sourceValue: 350, sourceUnit: "hectares" });

    const beforeIds = worlds.map((world) => world.id).sort();
    const beforeRecordCount = (await store.rawRecords()).length;
    reorderEvidence = true;
    const secondAdded = await seedVerifiedWorlds(store, parser);
    const afterRecords = await store.rawRecords();
    expect(secondAdded).toBe(0);
    expect((await store.list()).map((world) => world.id).sort()).toEqual(beforeIds);
    expect(afterRecords).toHaveLength(beforeRecordCount);
    expect(afterRecords.every(({ record }) => !(record.spec as any).integrity?.supersededBy)).toBe(true);

    const hungerId = worlds.find((world) => world.claim.text.startsWith("783 million people affected"))!.id;
    const storedHunger = (await store.get(hungerId))!;
    await store.put({ ...storedHunger.spec, claim: { ...storedHunger.spec.claim, text: "783 million people facing hunger worldwide in 2022" } }, true);
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    changeCanonicalQuote = true;
    const changedReport: SeedReportEntry[] = [];
    const changedAdded = await seedVerifiedWorlds(store, parser, changedReport);
    const changedCurrent = changedReport.find((entry) => entry.claim === "783 million people affected by hunger worldwide in 2022")!;
    expect(changedAdded).toBe(1);
    expect(changedCurrent.status).toBe("updated");
    expect(changedCurrent.slug).toBeTruthy();
    expect((await store.get(hungerId))?.spec.integrity.supersededBy).toBe(changedCurrent.slug);
    expect((await store.resolveCurrent(hungerId))?.id).toBe(changedCurrent.slug);
    expect(info.mock.calls.some(([message]) => String(message).includes("claim.text changed") && String(message).includes("sources[0].quote changed"))).toBe(true);
    expect(await store.rawRecords()).toHaveLength(beforeRecordCount + 1);
    info.mockRestore();
  });

  it("keeps the sourced world when only optional share assumptions fail", async () => {
    const store = new FileWorldStore(join(dataDirectory, "optional"));
    const parser: typeof parseClaim = (claim, options) => parseClaim(claim, {
      ...options,
      sourceFetcher: async (url) => {
        if (url === plasticSingapore) return { url, title: "Plastic report", publisher: "MSE", text: "The amount of plastic waste generated in Singapore in 2024 was 918,000 tonnes.", retrieved: "2026-12-10" };
        if (url === plasticDensity) return { url, title: "Density study", publisher: "University", text: "Median bulk density: 0.09 kg/L (90 kg/m³), and 0.05 kg/L (50 kg/m³) for the lower-density mix.", retrieved: "2026-12-10" };
        throw new Error("Optional source unavailable for test.");
      }
    });
    await seedVerifiedWorlds(store, parser);
    const plastic = (await store.list()).find((world) => /Singapore generated 918,000 tonnes of plastic/i.test(world.claim.text));
    expect(plastic).toBeDefined();
    expect(plastic?.assumptions.map((item) => item.key)).toContain("bulk_density_kg_m3");
    expect(plastic?.assumptions.map((item) => item.key)).not.toContain("reference_population_people");
  });
});

afterAll(async () => { await rm(dataDirectory, { recursive: true, force: true }); });
