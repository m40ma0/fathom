import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { validateWorldSpec, type WorldSpec } from "@fathom/spec";

export type StoredWorld = { spec: WorldSpec; published: boolean };
export type ResolvedWorld = { world: StoredWorld; id: string; wasSuperseded: boolean };
export interface WorldStore {
  init?(): Promise<void>;
  put(spec: WorldSpec, replace?: boolean): Promise<StoredWorld>;
  get(slug: string): Promise<StoredWorld | undefined>;
  resolveCurrent(slug: string): Promise<ResolvedWorld | undefined>;
  compressSupersededChains(): Promise<number>;
  redirectAliasesTo(slugs: string[], replacementId: string): Promise<void>;
  list(dimension?: WorldSpec["quantity"]["dimension"]): Promise<WorldSpec[]>;
  rawRecords(): Promise<{ slug: string; record: { spec: unknown; published?: boolean } }[]>;
  supersede(slug: string, replacementId: string): Promise<void>;
}

export class FileWorldStore implements WorldStore {
  constructor(private readonly directory: string) {}
  async init() { await mkdir(this.directory, { recursive: true }); }
  async put(spec: WorldSpec, replace = false) {
    await this.init();
    if (spec.integrity.supersededBy) throw new Error(`Cannot publish superseded world ${spec.id}.`);
    const path = this.path(spec.id);
    try {
      const current = JSON.parse(await readFile(path, "utf8")) as { spec?: { integrity?: { supersededBy?: string } } };
      if (current.spec?.integrity?.supersededBy) throw new Error(`Cannot republish superseded world ${spec.id}.`);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") { /* new world */ }
      else throw error;
    }
    if (!replace) {
      try {
        const existing = await this.get(spec.id);
        if (existing) return existing;
      } catch (error) { if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error; }
    }
    const temporary = `${path}.tmp`;
    await writeFile(temporary, JSON.stringify({ spec, published: true }, null, 2), { encoding: "utf8", flag: "wx" }).catch(async (error: unknown) => {
      if (error instanceof Error && "code" in error && error.code === "EEXIST") await writeFile(temporary, JSON.stringify({ spec, published: true }, null, 2), "utf8");
      else throw error;
    });
    const { rename } = await import("node:fs/promises");
    await rename(temporary, path);
    return { spec, published: true } satisfies StoredWorld;
  }
  async get(slug: string): Promise<StoredWorld | undefined> {
    try {
      const data = JSON.parse(await readFile(this.path(slug), "utf8")) as { spec: unknown; published?: boolean };
      const validated = validateWorldSpec(data.spec);
      if ("errors" in validated) throw new Error(`Stored world ${slug} failed validation: ${validated.errors.join("; ")}`);
      return { spec: validated.data, published: data.published !== false };
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
      throw error;
    }
  }
  async resolveCurrent(slug: string): Promise<ResolvedWorld | undefined> {
    const chain: string[] = [];
    const visited = new Set<string>();
    let current = slug;
    while (true) {
      if (visited.has(current)) throw new Error(`World update aliases contain a cycle at ${current}.`);
      visited.add(current);
      const record = await this.get(current);
      if (!record) {
        if (chain.length) throw new Error(`World update alias ${chain.at(-1)} points to missing world ${current}.`);
        return undefined;
      }
      const next = record.spec.integrity.supersededBy;
      if (!next) {
        if (!record.published) return undefined;
        for (const alias of chain) await this.repointAlias(alias, current);
        return { world: record, id: current, wasSuperseded: chain.length > 0 };
      }
      chain.push(current);
      current = next;
    }
  }
  async compressSupersededChains() {
    let compressed = 0;
    for (const { slug, record } of await this.rawRecords()) {
      const spec = record.spec as { integrity?: { supersededBy?: string } } | undefined;
      if (!spec?.integrity?.supersededBy) continue;
      const previousTarget = spec.integrity.supersededBy;
      await this.resolveCurrent(slug);
      const updated = await this.get(slug);
      if (updated?.spec.integrity.supersededBy && updated.spec.integrity.supersededBy !== previousTarget) compressed++;
    }
    return compressed;
  }
  async redirectAliasesTo(slugs: string[], replacementId: string) {
    for (const slug of slugs) await this.repointAlias(slug, replacementId);
  }
  async list(dimension?: WorldSpec["quantity"]["dimension"]): Promise<WorldSpec[]> {
    await this.init();
    const files = (await readdir(this.directory)).filter((file) => file.endsWith(".json"));
    const records = await Promise.all(files.map((file) => this.get(file.slice(0, -5))));
    return records.flatMap((record) => record && record.published && !record.spec.integrity.supersededBy && (!dimension || record.spec.quantity.dimension === dimension) ? [record.spec] : []);
  }
  async rawRecords(): Promise<{ slug: string; record: { spec: unknown; published?: boolean } }[]> {
    await this.init();
    const files = (await readdir(this.directory)).filter((file) => file.endsWith(".json"));
    return Promise.all(files.map(async (file) => ({ slug: file.slice(0, -5), record: JSON.parse(await readFile(join(this.directory, file), "utf8")) as { spec: unknown; published?: boolean } })));
  }
  async supersede(slug: string, replacementId: string) {
    const path = this.path(slug);
    const record = JSON.parse(await readFile(path, "utf8")) as { spec: Record<string, any>; published?: boolean };
    const spec = record.spec;
    spec.integrity ??= {};
    spec.integrity.supersededBy = replacementId;
    const embodiment = spec.encoding?.embodiment;
    if (embodiment?.timeSlices && spec.quantity?.quantityKind !== "flow") delete embodiment.timeSlices;
    if (embodiment?.mode === "wade" && (embodiment.depthM > 1.3 || ![0.5, 1, 1.3].includes(embodiment.depthM))) {
      embodiment.mode = "walk_alongside";
      delete embodiment.depthM;
    }
    const temporary = `${path}.tmp`;
    await writeFile(temporary, JSON.stringify({ spec, published: false }, null, 2), "utf8");
    const { rename } = await import("node:fs/promises");
    await rename(temporary, path);
  }
  private async repointAlias(slug: string, replacementId: string) {
    const path = this.path(slug);
    const record = JSON.parse(await readFile(path, "utf8")) as { spec: Record<string, any>; published?: boolean };
    record.spec.integrity ??= {};
    if (record.spec.integrity.supersededBy === replacementId && record.published === false) return;
    record.spec.integrity.supersededBy = replacementId;
    record.published = false;
    const temporary = `${path}.alias.tmp`;
    await writeFile(temporary, JSON.stringify(record, null, 2), "utf8");
    const { rename } = await import("node:fs/promises");
    await rename(temporary, path);
  }
  private path(slug: string) {
    if (!/^[a-z0-9-]{1,80}$/i.test(slug)) throw new Error("Invalid world slug.");
    return join(this.directory, `${slug}.json`);
  }
}
