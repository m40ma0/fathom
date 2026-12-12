import { neon } from "@neondatabase/serverless";
import { validateWorldSpec, type WorldSpec } from "@fathom/spec";
import type { ResolvedWorld, StoredWorld, WorldStore } from "./store";

type Row = { slug: string; spec: unknown; published: boolean };

/** Durable store for Vercel/serverless deployments. DATABASE_URL should point at Neon Postgres. */
export class PostgresWorldStore implements WorldStore {
  private readonly sql;
  private initialized?: Promise<void>;

  constructor(connectionString: string) {
    if (!connectionString) throw new Error("DATABASE_URL is required for PostgresWorldStore.");
    this.sql = neon(connectionString);
  }

  async init() {
    this.initialized ??= (async () => {
      await this.sql`CREATE TABLE IF NOT EXISTS fathom_worlds (
        slug text PRIMARY KEY,
        spec jsonb NOT NULL,
        published boolean NOT NULL DEFAULT true,
        updated_at timestamptz NOT NULL DEFAULT now()
      )`;
      await this.sql`CREATE INDEX IF NOT EXISTS fathom_worlds_published_idx ON fathom_worlds (published)`;
    })();
    await this.initialized;
  }

  async put(spec: WorldSpec, replace = false): Promise<StoredWorld> {
    await this.init();
    if (!/^[a-z0-9-]{1,80}$/i.test(spec.id)) throw new Error("Invalid world slug.");
    if (spec.integrity.supersededBy) throw new Error(`Cannot publish superseded world ${spec.id}.`);
    const current = await this.get(spec.id);
    if (current?.spec.integrity.supersededBy) throw new Error(`Cannot republish superseded world ${spec.id}.`);
    if (current && !replace) return current;

    if (replace) {
      const rows = await this.sql`UPDATE fathom_worlds SET spec = ${JSON.stringify(spec)}::jsonb, published = true, updated_at = now()
        WHERE slug = ${spec.id} AND COALESCE(spec->'integrity'->>'supersededBy', '') = '' RETURNING slug`;
      if (rows.length) return { spec, published: true };
      if (current) throw new Error(`Cannot republish superseded world ${spec.id}.`);
    }

    const inserted = await this.sql`INSERT INTO fathom_worlds (slug, spec, published)
      VALUES (${spec.id}, ${JSON.stringify(spec)}::jsonb, true) ON CONFLICT (slug) DO NOTHING RETURNING slug`;
    if (inserted.length) return { spec, published: true };
    const raced = await this.get(spec.id);
    if (raced) return raced;
    throw new Error(`Could not save world ${spec.id}.`);
  }

  async get(slug: string): Promise<StoredWorld | undefined> {
    await this.init();
    if (!/^[a-z0-9-]{1,80}$/i.test(slug)) throw new Error("Invalid world slug.");
    const rows = await this.sql`SELECT slug, spec, published FROM fathom_worlds WHERE slug = ${slug}` as Row[];
    const row = rows[0];
    return row ? this.toStored(row) : undefined;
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
      const previousTarget = (record.spec as WorldSpec | undefined)?.integrity?.supersededBy;
      if (!previousTarget) continue;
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
    const rows = await this.sql`SELECT slug, spec, published FROM fathom_worlds WHERE published = true` as Row[];
    return rows.flatMap((row) => {
      const record = this.toStored(row);
      return record.published && !record.spec.integrity.supersededBy && (!dimension || record.spec.quantity.dimension === dimension) ? [record.spec] : [];
    });
  }

  async rawRecords() {
    await this.init();
    const rows = await this.sql`SELECT slug, spec, published FROM fathom_worlds` as Row[];
    return rows.map((row) => ({ slug: row.slug, record: { spec: row.spec, published: row.published } }));
  }

  async supersede(slug: string, replacementId: string) {
    const record = await this.get(slug);
    if (!record) throw new Error(`World ${slug} does not exist.`);
    const spec = structuredClone(record.spec) as WorldSpec & { integrity: Record<string, any> };
    spec.integrity.supersededBy = replacementId;
    const embodiment = spec.encoding?.embodiment;
    if (embodiment?.timeSlices && spec.quantity?.quantityKind !== "flow") delete embodiment.timeSlices;
    if (embodiment?.mode === "wade" && embodiment.depthM !== undefined && (embodiment.depthM > 1.3 || ![0.5, 1, 1.3].includes(embodiment.depthM))) {
      embodiment.mode = "walk_alongside";
      delete embodiment.depthM;
    }
    await this.save(slug, spec, false);
  }

  private async repointAlias(slug: string, replacementId: string) {
    const record = await this.get(slug);
    if (!record) throw new Error(`World alias ${slug} does not exist.`);
    const spec = structuredClone(record.spec) as WorldSpec & { integrity: Record<string, any> };
    if (spec.integrity.supersededBy === replacementId && !record.published) return;
    spec.integrity.supersededBy = replacementId;
    await this.save(slug, spec, false);
  }

  private async save(slug: string, spec: WorldSpec, published: boolean) {
    await this.init();
    await this.sql`UPDATE fathom_worlds SET spec = ${JSON.stringify(spec)}::jsonb, published = ${published}, updated_at = now() WHERE slug = ${slug}`;
  }

  private toStored(row: Row): StoredWorld {
    const validated = validateWorldSpec(row.spec);
    if ("errors" in validated) throw new Error(`Stored world ${row.slug} failed validation: ${validated.errors.join("; ")}`);
    return { spec: validated.data, published: row.published };
  }
}
