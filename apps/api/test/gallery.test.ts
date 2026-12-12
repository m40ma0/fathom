import { describe, expect, it } from "vitest";
import type { WorldSpec } from "@fathom/spec";
import { galleryWorlds } from "../src/server";

function world(id: string, url: string, createdAt: string, quote = "The river measures 447 kilometres.") {
  return {
    id,
    createdAt,
    claim: { text: id, language: "en" },
    quantity: { dimension: "length", value: 447, unit: "kilometres", siValue: 447_000, siUnit: "m", subject: "distance", scope: "Colorado River" },
    sources: [{ title: "River report", publisher: new URL(url).hostname, url, retrieved: "2026-12-08", quote, verified: true }],
    integrity: { alternatives: [], anchorIsEditable: false }
  } as unknown as WorldSpec;
}

describe("gallery identity", () => {
  it("deduplicates equal facts across source URLs", () => {
    const worlds = [
      world("old", "https://nps.gov/rivers/report", "2026-12-01", "447 km"),
      world("new", "https://nps.gov/rivers/report#length", "2026-12-08"),
      world("other-source", "https://data.gov/rivers", "2026-12-07")
    ];
    const result = galleryWorlds(worlds);
    expect(result.map((item) => item.id)).toEqual(["new"]);
  });

  it("keeps the preferred primary source for a shared global-plastic fact and preserves other years", () => {
    const oecd = world("oecd", "https://oecd.org/environment/plastics", "2026-12-08", "Plastic waste reaching the ocean was 1.7 Mt in 2019.");
    const owid = world("owid", "https://ourworldindata.org/plastic-pollution", "2026-12-09", "Plastic waste reaching the ocean was 1.7 Mt in 2019.");
    const nextYear = world("next-year", "https://oecd.org/environment/plastics-2020", "2026-12-07");
    for (const item of [oecd, owid]) {
      item.quantity = { dimension: "mass", value: 1.7, unit: "Mt", siValue: 1_700_000_000, siUnit: "g", subject: "plastic waste reaching the ocean", scope: "Global, 2019" } as never;
      item.claim.text = "1.7 Mt of plastic waste reached the ocean worldwide in 2019";
    }
    (oecd.sources[0] as { secondary?: boolean }).secondary = false;
    (owid.sources[0] as { secondary?: boolean }).secondary = true;
    nextYear.quantity = { dimension: "mass", value: 1.7, unit: "Mt", siValue: 1_700_000_000, siUnit: "g", subject: "plastic waste reaching the ocean", scope: "Global, 2020" } as never;
    const result = galleryWorlds([owid, oecd, nextYear]);
    expect(result.map((item) => item.id)).toEqual(["oecd", "next-year"]);
  });

  it("deduplicates source-identical scope variants and excludes superseded records", () => {
    const current = world("current", "https://nps.gov/canyon/area", "2026-12-09");
    const inventedYear = world("invented-year", "https://nps.gov/canyon/area#table", "2026-12-08");
    inventedYear.quantity = { ...current.quantity, scope: "Grand Canyon National Park, 2025" } as never;
    (inventedYear.sources[0] as { url: string }).url = "https://nps.gov/canyon/area";
    inventedYear.claim.text = "Grand Canyon National Park covers 4,931 square kilometres";
    const superseded = world("superseded", "https://nps.gov/canyon/other", "2026-12-10");
    (superseded as unknown as { integrity: { supersededBy: string } }).integrity = { supersededBy: "current" };
    const result = galleryWorlds([inventedYear, superseded, current]);
    expect(result.map((item) => item.id)).toEqual(["current"]);
    const identities = result.map((item) => `${item.quantity.siValue}|${item.quantity.siUnit}|${item.sources[0]?.url}`);
    expect(new Set(identities).size).toBe(identities.length);
  });
});
