import { serve } from "@hono/node-server";
import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { extname, join, resolve } from "node:path";
import { encode } from "@fathom/encoder";
import { FileWorldStore } from "@fathom/gallery";
import { parseClaim, type ParseOptions } from "@fathom/parser";
import { lockComparisonScales } from "@fathom/renderer";
import { assertDisplayableWorld, validateWorldSpec, type Metaphor, type ReferenceObject, type WorldSpec } from "@fathom/spec";
import { seedVerifiedWorlds, type SeedReportEntry } from "./seeds";
import { migrateLegacyWorlds } from "./migrations";
import { renderSharePage } from "./share";

const dataDirectory = process.env.FATHOM_DATA_DIR || fileURLToPath(new URL("../../../data/worlds", import.meta.url));
const webDistDirectory = process.env.FATHOM_WEB_DIST || fileURLToPath(new URL("../../web/dist/", import.meta.url));
const store = new FileWorldStore(dataDirectory);
let worldInitialization: Promise<void> | undefined;
const seedReport: SeedReportEntry[] = [];
const ensureWorlds = () => worldInitialization ??= (async () => {
  const migrated = await migrateLegacyWorlds(store);
  if (migrated) console.log(`Fathom re-encoded ${migrated} legacy worlds.`);
  const added = await seedVerifiedWorlds(store, parseClaim, seedReport);
  if (added) console.log(`Fathom added ${added} source-verified seed worlds.`);
  const compressed = await store.compressSupersededChains();
  if (compressed) console.log(`Fathom compressed ${compressed} superseded world links.`);
})().catch((error) => { console.warn(`Fathom world initialization failed: ${error instanceof Error ? error.message : String(error)}`); });
const app = new Hono();
app.use("/api/*", cors({ origin: process.env.WEB_ORIGIN || "http://localhost:5173", allowMethods: ["GET", "POST", "OPTIONS"], allowHeaders: ["Content-Type"] }));
app.get("/api/health", (c) => c.json({ ok: true, service: "fathom-api" }));
if (process.env.NODE_ENV !== "production") app.get("/api/dev/seed-report", async (c) => {
  await ensureWorlds();
  const ordered = seedReport;
  return c.json({ seeds: ordered, summary: { published: ordered.filter((entry) => entry.status === "published").length, updated: ordered.filter((entry) => entry.status === "updated").length, unchanged: ordered.filter((entry) => entry.status === "unchanged").length, skipped: ordered.filter((entry) => entry.status === "skipped").length } });
});

app.post("/api/parse", async (c) => {
  const body = await readJson(c);
  if (!body || typeof body.input !== "string" || !body.input.trim()) return c.json({ ok: false, reason: "no_quantity", detail: "Enter a claim to get started." }, 400);
  const result = await parseClaim(body.input, parseOptions(body));
  return c.json(result, result.ok ? 200 : 422);
});

app.post("/api/worlds", async (c) => {
  const body = await readJson(c);
  if (!body || typeof body.input !== "string") return c.json({ error: "A claim is required." }, 400);
  const parsed = await parseClaim(body.input, parseOptions(body));
  if (!parsed.ok) return c.json({ error: parsed.detail, parse: parsed }, 422);
  let spec: WorldSpec;
  try {
    spec = encode(parsed.quantity, parsed.sources, parsed.assumptions, { claimText: body.input.replace(/https?:\/\/[^\s]+/g, "").trim(), ...(validMetaphor(body.metaphor) ? { metaphor: body.metaphor } : {}) });
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : "This quantity could not be encoded." }, 422);
  }
  const checked = validateWorldSpec(spec);
  if (!checked.success) return c.json({ error: "The generated world did not pass validation.", details: checked.errors }, 500);
  assertDisplayableWorld(checked.data);
  const existing = await store.get(checked.data.id);
  if (existing?.spec.integrity.supersededBy) return c.json({ error: "This world was superseded by a newer verified record." }, 409);
  const stored = await store.put(checked.data);
  return c.json({ slug: stored.spec.id, spec: stored.spec, url: "/w/" + stored.spec.id }, existing?.published ? 200 : 201);
});

app.get("/api/worlds", async (c) => {
  void ensureWorlds();
  const dimension = c.req.query("dimension") as WorldSpec["quantity"]["dimension"] | undefined;
  const worlds = await store.list(dimension);
  return c.json({ worlds: galleryWorlds(worlds).map((spec) => summary(spec)) });
});

app.get("/api/worlds/:slug", async (c) => {
  void ensureWorlds();
  try {
    const resolved = await store.resolveCurrent(c.req.param("slug"));
    if (!resolved) return c.json({ error: "World not found." }, 404);
    if (resolved.wasSuperseded) return c.json({ supersededBy: resolved.id });
    assertDisplayableWorld(resolved.world.spec);
    return c.json({ spec: resolved.world.spec });
  } catch (error) { return c.json({ error: error instanceof Error ? error.message : "World unavailable." }, 400); }
});

app.get("/api/compare", async (c) => {
  void ensureWorlds();
  const leftSlug = c.req.query("left") ?? "";
  const rightSlug = c.req.query("right") ?? "";
  if (!leftSlug || !rightSlug) return c.json({ error: "Choose two worlds to compare." }, 400);
  if (leftSlug === rightSlug) return c.json({ error: "Choose two different worlds to compare." }, 422);
  try {
    const [leftRecord, rightRecord] = await Promise.all([store.get(leftSlug), store.get(rightSlug)]);
    if (!leftRecord?.published || !rightRecord?.published || leftRecord.spec.integrity.supersededBy || rightRecord.spec.integrity.supersededBy) return c.json({ error: "One of these worlds could not be found." }, 404);
    assertDisplayableWorld(leftRecord.spec); assertDisplayableWorld(rightRecord.spec);
    const comparison = lockComparisonScales(leftRecord.spec, rightRecord.spec);
    return c.json({ specs: [comparison.left, comparison.right], commonScale: comparison.commonScale, scaleKind: comparison.scaleKind, notice: comparison.notice, metric: comparison.metric });
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : "These worlds cannot share a scale." }, 422);
  }
});

app.post("/api/worlds/:slug/remix", async (c) => {
  void ensureWorlds();
  const parent = await store.get(c.req.param("slug"));
  if (!parent?.published) return c.json({ error: "World not found." }, 404);
  const body = await readJson(c);
  const metaphor = body && validMetaphor(body.overrides?.metaphor) ? body.overrides.metaphor as Metaphor : parent.spec.encoding.metaphor;
  const anchorValue = body?.overrides?.anchor;
  if (anchorValue !== undefined && !validReference(anchorValue)) return c.json({ error: "Choose a supported comparison anchor." }, 422);
  try {
    const sourceSpec = parent.spec;
    const spec = encode(sourceSpec.quantity, sourceSpec.sources, sourceSpec.assumptions, {
      claimText: sourceSpec.claim.text, metaphor, parentSlug: sourceSpec.id,
      id: `${sourceSpec.id}-remix-${Date.now().toString(36)}`
    });
    if (anchorValue) {
      const anchor = anchorValue as ReferenceObject;
      spec.encoding.referenceObjects = [...new Set<ReferenceObject>(["human", anchor])];
      spec.integrity.encoderChoiceNote += ` ${anchor.replaceAll("_", " ")} is included as the selected comparison anchor.`;
    } else if (Array.isArray(body?.overrides?.referenceObjects) && body.overrides.referenceObjects.length && body.overrides.referenceObjects.every(validReference)) {
      spec.encoding.referenceObjects = [...new Set<ReferenceObject>(["human", ...body.overrides.referenceObjects])];
    }
    const checked = validateWorldSpec(spec);
    if (!checked.success) return c.json({ error: "The remix did not pass validation.", details: checked.errors }, 422);
    assertDisplayableWorld(checked.data);
    const stored = await store.put(checked.data);
    return c.json({ slug: stored.spec.id, spec: stored.spec, parentSlug: sourceSpec.id, url: `/w/${stored.spec.id}` }, 201);
  } catch (error) { return c.json({ error: error instanceof Error ? error.message : "The remix could not be built." }, 422); }
});

app.get("/api/worlds/:slug/share", async (c) => {
  void ensureWorlds();
  const resolved = await store.resolveCurrent(c.req.param("slug"));
  if (resolved?.wasSuperseded) return c.redirect(`/api/worlds/${encodeURIComponent(resolved.id)}/share`, 301);
  if (!resolved) return c.text("World not found.", 404);
  const stored = resolved.world;
  assertDisplayableWorld(stored.spec);
  const requestUrl = new URL(c.req.url);
  const forwardedHost = c.req.header("x-forwarded-host")?.split(",")[0]?.trim();
  const forwardedProto = c.req.header("x-forwarded-proto")?.split(",")[0]?.trim();
  const publicOrigin = process.env.PUBLIC_ORIGIN || (forwardedHost
    ? `${forwardedProto === "https" ? "https" : requestUrl.protocol.slice(0, -1)}://${forwardedHost}`
    : requestUrl.origin);
  try {
    return c.html(renderSharePage(stored.spec, publicOrigin), 200, { "cache-control": "public, max-age=3600" });
  } catch {
    return c.text("The share preview could not be generated.", 500);
  }
});

app.get("/api/worlds/:slug/card.svg", async (c) => {
  void ensureWorlds();
  const resolved = await store.resolveCurrent(c.req.param("slug"));
  if (resolved?.wasSuperseded) return c.redirect(`/api/worlds/${encodeURIComponent(resolved.id)}/card.svg`, 301);
  if (!resolved) return c.text("Not found", 404);
  const spec = resolved.world.spec;
  const title = escapeXml(`${spec.quantity.value.toLocaleString()} ${spec.quantity.unit} ${spec.quantity.subject}`);
  const scope = escapeXml(spec.quantity.scope);
  const metaphor = escapeXml(spec.encoding.metaphor.replaceAll("_", " "));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><rect width="1200" height="630" fill="#e8e9e2"/><path d="M0 465 Q260 390 580 462 T1200 420 V630 H0Z" fill="#cbd6ce"/><path d="M0 520 H1200" stroke="#7d8c84" stroke-width="3"/><g fill="#27312d"><text x="76" y="120" font-family="Arial,sans-serif" font-size="26" letter-spacing="6">FATHOM / NUMBERS YOU CAN WALK THROUGH</text><text x="76" y="260" font-family="Arial,sans-serif" font-size="58" font-weight="700">${title}</text><text x="76" y="322" font-family="Arial,sans-serif" font-size="30">${scope} · shown as ${metaphor}</text><text x="76" y="562" font-family="Arial,sans-serif" font-size="24">1.4 m/s walking speed · ${escapeXml(spec.encoding.scale.statement)}</text></g><circle cx="1000" cy="375" r="54" fill="#187f73"/><rect x="1068" y="322" width="24" height="104" rx="12" fill="#3c4640"/></svg>`;
  return c.body(svg, 200, { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "public, max-age=31536000, immutable" });
});

// The API can serve the production Vite build from the same origin. During local
// development Vite owns these routes; in production this provides SPA cold loads.
const serveWebShell = async (c: Context) => {
  try {
    const html = await readFile(join(webDistDirectory, "index.html"));
    return c.body(html, 200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" });
  } catch { return c.notFound(); }
};
app.get("/", serveWebShell);
app.get("/gallery", serveWebShell);
app.get("/compare", serveWebShell);
app.get("/w/:slug", serveWebShell);
app.get("/sw.js", async (c) => {
  try {
    const script = await readFile(join(webDistDirectory, "sw.js"));
    return c.body(script, 200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" });
  } catch { return c.notFound(); }
});
app.get("/assets/*", async (c) => {
  let assetName: string;
  try { assetName = decodeURIComponent(c.req.path.slice("/assets/".length)); }
  catch { return c.notFound(); }
  if (!/^[a-z0-9._-]+$/i.test(assetName)) return c.notFound();
  try {
    const asset = await readFile(join(webDistDirectory, "assets", assetName));
    const contentType = ({ ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff": "font/woff", ".woff2": "font/woff2" } as Record<string, string>)[extname(assetName)] ?? "application/octet-stream";
    return c.body(asset, 200, { "content-type": `${contentType}; charset=utf-8`, "cache-control": "public, max-age=31536000, immutable" });
  } catch { return c.notFound(); }
});

function parseOptions(body: Record<string, any>): ParseOptions {
  return {
    ...(typeof body.sourceUrl === "string" ? { sourceUrl: body.sourceUrl } : {}),
    ...(body.manual && typeof body.manual === "object" ? { manual: body.manual } : {}),
    ...(Array.isArray(body.assumptions) ? { assumptions: body.assumptions } : {})
  };
}
async function readJson(c: Context): Promise<Record<string, any> | undefined> {
  try { return await c.req.json() as Record<string, any>; } catch { return undefined; }
}
function validMetaphor(value: unknown): value is Metaphor {
  return ["count_file", "volume_solid", "area_ground", "length_direct", "duration_corridor", "money_physical", "money_equivalence", "rate_stream", "proportion_crowd"].includes(String(value));
}
function validReference(value: unknown): value is ReferenceObject {
  return ["human", "door", "bus", "hdb_flat", "basketball_court", "football_pitch", "shipping_container", "olympic_pool"].includes(String(value));
}
function summary(spec: WorldSpec) { return { id: spec.id, claim: spec.claim.text, quantity: spec.quantity, metaphor: spec.encoding.metaphor, scale: spec.encoding.scale, sources: spec.sources, createdAt: spec.createdAt, ...(spec.integrity.parentSlug ? { parentSlug: spec.integrity.parentSlug } : {}) }; }
export function galleryWorlds(worlds: WorldSpec[]) {
  const sourceKeyFor = (spec: WorldSpec) => `${spec.quantity.siValue}|${spec.quantity.siUnit}|${canonicalSourceUrl(spec.sources[0]?.url ?? "")}`;
  const factKeyFor = (spec: WorldSpec) => {
    const claimYears = new Set([...spec.claim.text.matchAll(/\b(?:19|20)\d{2}\b/g)].map((match) => match[0]));
    const scope = spec.quantity.scope.replace(/\b(?:19|20)\d{2}\b/g, (year) => claimYears.has(year) ? year : "")
      .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const subject = spec.quantity.subject.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    return `${spec.quantity.dimension}|${spec.quantity.siValue}|${spec.quantity.siUnit}|${subject}|${scope}`;
  };
  const quality = (spec: WorldSpec) => {
    const source = spec.sources[0]; const quote = source?.quote ?? "";
    return (source?.secondary ? 0 : 100) + (quote.length >= 45 ? 10 : quote ? 4 : 0) + (/\d/.test(quote) ? 4 : 0) + (/navigation|visit this link|cookie policy/i.test(quote) ? -30 : 0);
  };
  const ranked = worlds.filter((spec) => !spec.integrity.parentSlug && !spec.integrity.supersededBy).sort((a, b) => quality(b) - quality(a) || b.createdAt.localeCompare(a.createdAt));
  const chosen = new Map<string, WorldSpec>();
  const seenSourceFacts = new Set<string>();
  const seenFacts = new Set<string>();
  for (const spec of ranked) {
    const sourceKey = sourceKeyFor(spec);
    const factKey = factKeyFor(spec);
    if (seenSourceFacts.has(sourceKey) || seenFacts.has(factKey)) continue;
    seenSourceFacts.add(sourceKey);
    seenFacts.add(factKey);
    chosen.set(`${sourceKey}|${factKey}`, spec);
  }
  return [...chosen.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
function canonicalSourceUrl(input: string) {
  try {
    const url = new URL(input);
    url.hash = "";
    url.hostname = url.hostname.toLowerCase();
    url.pathname = url.pathname.replace(/\/+$/, "") || "/";
    return url.toString();
  } catch { return input.trim().toLowerCase(); }
}
function escapeXml(input: string) { return input.replace(/[<>&"']/g, (char) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" }[char]!)); }

const port = Number(process.env.PORT || 8787);
const isMain = process.argv[1] !== undefined && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  void ensureWorlds();
  serve({ fetch: app.fetch, port }, (info) => console.log(`Fathom API listening on http://localhost:${info.port}`));
}

export { app };
