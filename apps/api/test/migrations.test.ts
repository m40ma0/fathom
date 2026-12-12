import { afterAll, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encode } from "@fathom/encoder";
import { FileWorldStore } from "@fathom/gallery";
import { migrateLegacyWorlds } from "../src/migrations";

const dataDirectory = await mkdtemp(join(tmpdir(), "fathom-migrations-test-"));

describe("legacy world migration", () => {
  it("re-encodes a stale wall scale under a new slug and hides the superseded record", async () => {
    const store = new FileWorldStore(dataDirectory);
    const spec = encode(
      { value: 4.17, unit: "trillion cubic metres", siValue: 4.17e12, siUnit: "m³", dimension: "volume", subject: "Grand Canyon volume", scope: "Arizona" },
      [{ title: "Verified source", publisher: "NPS", url: "https://www.nps.gov/report", retrieved: "2026-12-08", quote: "The canyon volume is 4.17 trillion cubic metres.", verified: true }],
      [], { id: "legacy-canyon-volume", claimText: "The Grand Canyon has a volume of 4.17 trillion cubic metres" }
    );
    spec.encoding.scale.statement = "Footprint shown 1,593× smaller in both horizontal directions, about 2,537,600× smaller by volume; height remains 1:1. The wall is the right height; its footprint is squeezed to fit the walk.";
    await store.put(spec);

    expect(await migrateLegacyWorlds(store)).toBe(1);
    const legacy = await store.get("legacy-canyon-volume");
    const replacementId = legacy?.spec.integrity.supersededBy;
    const replacement = replacementId ? await store.get(replacementId) : undefined;
    expect(legacy?.published).toBe(false);
    expect(replacement).toMatchObject({ published: true, spec: { id: replacementId, quantity: { quantityKind: "stock" } } });
    expect(replacement?.spec.encoding.scale.statement).not.toMatch(/wall is the right height|footprint is squeezed/i);
    const published = (await store.list()).map((world) => world.id);
    expect(published).toContain(replacementId);
    expect(published).not.toContain("legacy-canyon-volume");
  });

  it("re-encodes a stale wade day counter from the stored daily square", async () => {
    const store = new FileWorldStore(dataDirectory);
    const spec = encode(
      { value: 790_000, unit: "tonnes", siValue: 790_000_000, siUnit: "kg", dimension: "mass", subject: "food waste", scope: "Singapore, 2024", quantityKind: "flow" },
      [{ title: "Verified source", publisher: "Test", url: "https://example.com/food-waste", retrieved: "2026-12-08", quote: "Singapore generated 790,000 tonnes of food waste in 2024.", verified: true }],
      [{ key: "bulk_density_kg_m3", value: 120, unit: "kg/m³", note: "Source-backed density.", sourceIndex: 0 }],
      { id: "legacy-food-wade", claimText: "Singapore generated 790,000 tonnes of food waste in 2024" }
    );
    const dailySide = spec.encoding.embodiment.timeSlices!.sliceSideM;
    spec.readout.counterPerMetre = 1.79 / 12.6;
    await store.put(spec);

    expect(await migrateLegacyWorlds(store)).toBe(1);
    const legacy = await store.get("legacy-food-wade");
    const replacementId = legacy?.spec.integrity.supersededBy;
    const replacement = replacementId ? await store.get(replacementId) : undefined;
    expect(legacy?.published).toBe(false);
    expect(replacement).toMatchObject({ published: true, spec: { encoding: { embodiment: { mode: "wade" } } } });
    expect(replacement?.spec.readout.counterPerMetre * dailySide).toBeCloseTo(1, 6);
    const published = (await store.list()).map((world) => world.id);
    expect(published).toContain(replacementId);
    expect(published).not.toContain("legacy-food-wade");
  });
});

afterAll(async () => { await rm(dataDirectory, { recursive: true, force: true }); });
