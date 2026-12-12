import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encode } from "@fathom/encoder";
import { FileWorldStore } from "@fathom/gallery";

vi.mock("@fathom/parser", () => ({
  inferQuantityKind: () => "stock",
  parseClaim: async () => ({
    ok: true,
    quantity: { value: 800, unit: "items", siValue: 800, siUnit: "item", dimension: "count", subject: "apples", scope: "Singapore, 2024" },
    sources: [{ title: "Verified report", publisher: "Example", url: "https://example.com/report", retrieved: "2026-12-08", verified: true }],
    assumptions: []
  })
}));

const dataDirectory = await mkdtemp(join(tmpdir(), "fathom-api-test-"));
const webDirectory = join(dataDirectory, "web");
await mkdir(join(webDirectory, "assets"), { recursive: true });
await writeFile(join(webDirectory, "index.html"), "<!doctype html><html lang=\"en\"><title>Fathom test shell</title></html>");
await writeFile(join(webDirectory, "assets", "main.js"), "console.log('cold-load');");
await writeFile(join(webDirectory, "sw.js"), "self.addEventListener('install',()=>{});");
process.env.FATHOM_DATA_DIR = dataDirectory;
process.env.FATHOM_WEB_DIST = webDirectory;
process.env.PUBLIC_ORIGIN = "https://fathom.example";
const { app } = await import("../src/server");
const store = new FileWorldStore(dataDirectory);

describe("world API routes", () => {
  beforeAll(async () => {
    const spec = encode(
      { value: 800, unit: "items", siValue: 800, siUnit: "item", dimension: "count", subject: "apples", scope: "Singapore, 2024" },
      [{ title: "Verified report", publisher: "Example", url: "https://example.com/report", retrieved: "2026-12-07", verified: true }],
      [], { id: "api-apples-800", claimText: "800 apples" }
    );
    await store.put(spec);
    await store.put(encode(
      { value: 800, unit: "items", siValue: 800, siUnit: "item", dimension: "count", subject: "apples", scope: "Singapore, 2024" },
      [{ title: "Old navigation page", publisher: "Example", url: "https://example.com/report", retrieved: "2025-01-01", quote: "Navigation Home Visit this link for more information." , verified: true }],
      [], { id: "api-apples-800-old", claimText: "800 apples", createdAt: "2025-01-01T00:00:00.000Z" }
    ));
    await store.put(encode(
      { value: 800, unit: "items", siValue: 800, siUnit: "item", dimension: "count", subject: "apples", scope: "Singapore, 2024" },
      [{ title: "Legacy verified report", publisher: "Example", url: "https://example.com/legacy", retrieved: "2025-01-01", verified: true }],
      [], { id: "api-apples-800-legacy", claimText: "800 apples" }
    ));
    await store.put(encode(
      { value: 800, unit: "items", siValue: 800, siUnit: "item", dimension: "count", subject: "apples", scope: "Singapore, 2024" },
      [{ title: "Previous replacement report", publisher: "Example", url: "https://example.com/previous", retrieved: "2026-01-01", verified: true }],
      [], { id: "api-apples-800-previous", claimText: "800 apples" }
    ));
    await store.supersede("api-apples-800-legacy", "api-apples-800-previous");
    await store.supersede("api-apples-800-previous", "api-apples-800");
    await store.put(encode(
      { value: 800, unit: "items", siValue: 800, siUnit: "item", dimension: "count", subject: "apples", scope: "Singapore, 2024" },
      [{ title: "Verified report", publisher: "Example", url: "https://example.com/report", retrieved: "2026-12-07", verified: true }],
      [], { id: "api-apples-800-remix", claimText: "800 apples", parentSlug: "api-apples-800" }
    ));
    await store.put(encode(
      { value: 4_000, unit: "items", siValue: 4_000, siUnit: "item", dimension: "count", subject: "pears", scope: "Singapore, 2024" },
      [{ title: "Verified report", publisher: "Example", url: "https://example.com/other", retrieved: "2026-12-07", verified: true }],
      [], { id: "api-pears-4000", claimText: "4,000 pears" }
    ));
    await store.put(encode(
      { value: 1_050_000_000, unit: "tonnes", siValue: 1_050_000_000_000, siUnit: "kg", dimension: "mass", subject: "food waste", scope: "worldwide, 2022" },
      [{ title: "Verified mass source", publisher: "UNEP", url: "https://www.unep.org/report", retrieved: "2026-12-07", verified: true }],
      [{ key: "bulk_density_kg_m3", value: 120, unit: "kg/m³", note: "Verified density.", sourceIndex: 0 }], { id: "api-food-waste" }
    ));
    await store.put(encode(
      { value: 4_170_000_000_000, unit: "m³", siValue: 4_170_000_000_000, siUnit: "m3", dimension: "volume", subject: "canyon volume", scope: "Grand Canyon" },
      [{ title: "Verified volume source", publisher: "NPS", url: "https://www.nps.gov/report", retrieved: "2026-12-07", verified: true }],
      [], { id: "api-canyon-volume" }
    ));
  });

  it("resolves superseded published world IDs through every replacement link", async () => {
    const response = await app.request("/api/worlds/api-apples-800-legacy");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ supersededBy: "api-apples-800" });
    const shareRedirect = await app.request("/api/worlds/api-apples-800-legacy/share", { redirect: "manual" });
    expect(shareRedirect.status).toBe(301);
    expect(shareRedirect.headers.get("location")).toContain("/api/worlds/api-apples-800/share");
    const cardRedirect = await app.request("/api/worlds/api-apples-800-legacy/card.svg", { redirect: "manual" });
    expect(cardRedirect.status).toBe(301);
    expect(cardRedirect.headers.get("location")).toContain("/api/worlds/api-apples-800/card.svg");

    const records = await store.rawRecords();
    const candidates = records.filter(({ record }) => {
      const value = record.spec as { integrity?: { supersededBy?: string } };
      return record.published !== false || Boolean(value.integrity?.supersededBy);
    });
    expect(candidates.length).toBeGreaterThan(0);
    for (const candidate of candidates) {
      const result = await app.request(`/api/worlds/${encodeURIComponent(candidate.slug)}`);
      expect(result.status, `${candidate.slug} did not resolve`).toBe(200);
      const payload = await result.json() as { spec?: { id: string }; supersededBy?: string };
      if (payload.supersededBy) {
        const finalResponse = await app.request(`/api/worlds/${encodeURIComponent(payload.supersededBy)}`);
        expect(finalResponse.status, `${candidate.slug} failed after one alias`).toBe(200);
        const finalPayload = await finalResponse.json() as { spec?: { id: string }; supersededBy?: string };
        expect(finalPayload.spec?.id).toBe(payload.supersededBy);
        expect(finalPayload.supersededBy).toBeUndefined();
      } else {
        expect(payload.spec?.id).toBe(candidate.slug);
      }
    }
    const finalRecords = await store.rawRecords();
    const recordById = new Map(finalRecords.map(({ slug, record }) => [slug, record]));
    for (const candidate of finalRecords) {
      const alias = (candidate.record.spec as { integrity?: { supersededBy?: string } }).integrity?.supersededBy;
      if (!alias) continue;
      const target = recordById.get(alias);
      expect(target, `${candidate.slug} points to a missing world`).toBeTruthy();
      expect((target!.spec as { integrity?: { supersededBy?: string } }).integrity?.supersededBy, `${candidate.slug} still has a multi-hop alias`).toBeUndefined();
      expect(target!.published).toBe(true);
    }
  });

  it("serves share metadata and generated card from a world slug", async () => {
    const response = await app.request("/api/worlds/api-apples-800/share");
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(html).toContain('property="og:url" content="https://fathom.example/api/worlds/api-apples-800/share"');
    expect(html).toContain('property="og:image" content="https://fathom.example/api/worlds/api-apples-800/card.svg"');
    const card = await app.request("/api/worlds/api-apples-800/card.svg");
    expect(card.headers.get("content-type")).toContain("image/svg+xml");
    expect(await card.text()).toContain("800 items apples");
  });

  it("does not create a share preview for an unknown world", async () => {
    const response = await app.request("/api/worlds/not-published/share");
    expect(response.status).toBe(404);
  });

  it("hides remixes and keeps only the best copy of duplicate worlds in the gallery", async () => {
    const response = await app.request("/api/worlds");
    const result = await response.json() as { worlds: { id: string; quantity: { value: number; subject: string; scope: string }; parentSlug?: string }[] };
    const apples = result.worlds.filter((world) => world.quantity.value === 800 && world.quantity.subject === "apples");
    expect(apples).toHaveLength(1);
    expect(apples[0]!.id).not.toBe("api-apples-800-old");
    expect(apples[0]!.id).not.toContain("remix");
    expect(result.worlds.some((world) => world.parentSlug || world.id.includes("remix"))).toBe(false);
  });

  it("rejects self comparison and returns re-encoded shared layouts for a valid pair", async () => {
    const self = await app.request("/api/compare?left=api-apples-800&right=api-apples-800");
    expect(self.status).toBe(422);
    expect((await self.json()).error).toMatch(/different worlds/i);
    const response = await app.request("/api/compare?left=api-apples-800&right=api-pears-4000");
    expect(response.status).toBe(200);
    const result = await response.json() as { specs: { encoding: { scale: { factor: number }; layout: { itemsPerRendered: number } } }[]; commonScale: number };
    expect(result.specs[0]!.encoding.scale.factor).toBe(result.specs[1]!.encoding.scale.factor);
    expect(result.specs[0]!.encoding.layout.itemsPerRendered).toBe(result.specs[1]!.encoding.layout.itemsPerRendered);
    expect(result.commonScale).toBe(result.specs[0]!.encoding.scale.factor);
    const unlike = await app.request("/api/compare?left=api-apples-800&right=api-canyon-volume");
    expect(unlike.status).toBe(422);
    expect((await unlike.json()).error).toMatch(/cannot share a scale/i);
    const converted = await app.request("/api/compare?left=api-food-waste&right=api-canyon-volume");
    expect(converted.status).toBe(200);
    const convertedResult = await converted.json() as { specs: { encoding: { scale: { factor: number }; layout: { solid?: { widthM: number } } } }[]; metric: { lane1: number; lane2: number; unit: string } };
    expect(convertedResult.metric.unit).toBe("m³");
    expect(convertedResult.metric.lane2 / convertedResult.metric.lane1).toBeCloseTo(476.57, 1);
    expect(convertedResult.specs[0]!.encoding.scale.factor).toBe(convertedResult.specs[1]!.encoding.scale.factor);
    expect(convertedResult.specs[0]!.encoding.layout.solid).toBeDefined();
    expect(convertedResult.specs[1]!.encoding.layout.solid).toBeDefined();
  });

  it("returns 201 for a new deterministic world and 200 when it already exists", async () => {
    const create = () => app.request("/api/worlds", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ input: "800 apples in Singapore in 2024" })
    });
    const first = await create();
    const firstPayload = await first.json() as { slug: string };
    const second = await create();
    const secondPayload = await second.json() as { slug: string };
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(secondPayload.slug).toBe(firstPayload.slug);
  });

  it("persists the parent slug when a world is remixed", async () => {
    const response = await app.request("/api/worlds/api-apples-800/remix", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ overrides: { metaphor: "count_file" } })
    });
    const result = await response.json() as { slug: string; parentSlug: string; spec: { integrity: { parentSlug?: string } } };
    expect(response.status).toBe(201);
    expect(result.parentSlug).toBe("api-apples-800");
    expect(result.spec.integrity.parentSlug).toBe("api-apples-800");
  });

  it("serves the app shell on a cold walk URL and its built assets", async () => {
    const shell = await app.request("/w/api-apples-800");
    expect(shell.status).toBe(200);
    expect(await shell.text()).toContain("Fathom test shell");
    const asset = await app.request("/assets/main.js");
    expect(asset.headers.get("content-type")).toContain("text/javascript");
    expect(await asset.text()).toContain("cold-load");
    const worker = await app.request("/sw.js");
    expect(worker.headers.get("content-type")).toContain("text/javascript");
  });
});

afterAll(async () => { await rm(dataDirectory, { recursive: true, force: true }); });
