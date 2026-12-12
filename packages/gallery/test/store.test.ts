import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileWorldStore } from "../src/store";

let directory = "";
afterEach(async () => { if (directory) await rm(directory, { recursive: true, force: true }); });
describe("immutable world store", () => {
  it("stores, validates, lists and retrieves world specs", async () => {
    directory = await mkdtemp(join(tmpdir(), "fathom-"));
    const store = new FileWorldStore(directory);
    const fixture = JSON.parse(await (await import("node:fs/promises")).readFile(new URL("../../spec/fixtures/count_file.json", import.meta.url), "utf8"));
    await store.put(fixture);
    expect((await store.get("fixture-count"))?.spec.id).toBe("fixture-count");
    expect((await store.list("count")).length).toBe(1);
    expect((await store.list("area")).length).toBe(0);
  });

  it("does not list or republish a superseded id", async () => {
    directory = await mkdtemp(join(tmpdir(), "fathom-superseded-"));
    const store = new FileWorldStore(directory);
    const fixture = JSON.parse(await (await import("node:fs/promises")).readFile(new URL("../../spec/fixtures/count_file.json", import.meta.url), "utf8"));
    await store.put(fixture);
    await store.supersede("fixture-count", "replacement-count");
    expect((await store.list()).map((world) => world.id)).toEqual([]);
    await expect(store.put(fixture, true)).rejects.toThrow(/superseded/i);
  });
});
