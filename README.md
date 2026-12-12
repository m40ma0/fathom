# Fathom

**Numbers you can walk through.** Fathom turns a quantity found in a fetched source into a deterministic first-person world. Walk speed is fixed at 1.4 m/s; any compressed scale stays visible; comparisons use one scale factor; and each world includes a text transcript.

## Run locally

Requires Node.js 20+ and pnpm 11.

```sh
pnpm install
cp .env.example .env
pnpm dev
```

Open `http://localhost:5173`. The API runs at `http://localhost:8787`; Vite proxies `/api` requests to it. You can browse and create worlds without an API key when the local parser understands the claim. `OPENAI_API_KEY` enables structured quantity extraction for other claim formats. It never supplies geometry or bypasses source checks.

The first request to `/api/worlds` attempts to create eleven source-backed seed worlds. Every seed goes through the same fetch, numeral, scope, and assumption verification path as a user claim. A failed or unavailable source is skipped and logged; it is never replaced by a fixture. Seed creation needs public internet access. User worlds are stored as JSON files in `data/worlds/` locally by default. When `DATABASE_URL` is set, the API uses the durable PostgreSQL store instead.

## Build and checks

```sh
pnpm typecheck
pnpm test
pnpm build
```

The tests cover the WorldSpec contract, deterministic encoder and 1,000 generated quantities, source guards, parser checks, fixed-speed motion, and shared comparison scales. GitHub Actions runs typecheck, tests, and production builds on pushes and pull requests.

For the browser regression, start `pnpm dev` and run `pnpm test:browser`. It requires Python Playwright, Pillow, and Chrome; it checks marker-pixel coverage for every published count world and completes three walks in both WebGPU and WebGL. Set `FATHOM_BASE_URL` or `CHROME_BIN` to override the defaults.

## Create, walk, compare, share

1. Paste a quantity or a source URL. If the claim has no URL, Fathom searches for candidates. You can also enter quantity fields manually.
2. Fathom fetches candidate pages and checks the numeral, place, and date in the claim. A world is not built when these checks fail.
3. Add separately sourced assumptions when an encoding needs a conversion, such as mass-to-volume density or banknote dimensions. Each assumption source is fetched and checked too.
4. Walk with WASD/arrows, touch controls, or the guided rail. No control changes movement speed. Skip-to-end is labelled as an incomplete walk.
5. Share the link from a world. It first serves server-rendered Open Graph metadata and a generated social card, then opens the walk route. The normal `/w/:slug` route also works on a cold load when the web host is configured with SPA fallback.
6. Use the gallery to filter worlds or select two for a shared-scale comparison. Remixing makes a new immutable world and records its parent.

## Honesty and safety rules

- The model, when used, returns only structured quantity fields. The pure TypeScript encoder chooses geometry and layout.
- A world needs at least one fetched, verified source. The parser fails closed on source, quantity, scope, and assumption checks.
- Walking speed is fixed at 1.4 m/s. The app pauses walk time while its tab is hidden.
- Non-1:1 scale remains visible. Comparisons apply the larger stored scale factor to both lanes and explain the adjustment.
- Any derived conversion appears as a sourced assumption. The note and source link appear in the end card and transcript.
- Golden fixtures are test-only and production display checks reject them.
- Reference geometry is deterministic. Supported values and their limits are listed in [docs/REFERENCE_SIZES.md](docs/REFERENCE_SIZES.md).

## Workspace

- `packages/spec`: Zod WorldSpec contract, constants, and six golden fixtures.
- `packages/encoder`: pure unit conversion, metaphor selection, and layout solving.
- `packages/parser`: source fetch/search, SSRF checks, numeral/scope verification, manual and optional model extraction.
- `packages/renderer`: procedural Three.js world, chunked instances, fixed-speed movement, and comparison scenes.
- `packages/gallery`: immutable JSON-file store and remix lineage.
- `apps/api`: Hono routes for parsing, worlds, remixing, gallery, and social cards.
- `apps/web`: React/Vite creation, first-person walk, comparison, gallery, and transcript.

See [docs/ENCODER_RULES.md](docs/ENCODER_RULES.md), [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md), and [docs/EVALUATION_PROTOCOL.md](docs/EVALUATION_PROTOCOL.md).

## Deployment notes and current limits

### Vercel

Deploy the web and API as two Vercel projects from this pnpm monorepo:

1. Import the `api` app with root directory `apps/api` and the Hono preset. Its Vercel entry is `src/index.ts`.
2. Create a Neon PostgreSQL database and add its connection string as `DATABASE_URL` in the API project's Production environment. Add `WEB_ORIGIN` with the deployed web origin; `PUBLIC_ORIGIN` can be set to the API project's origin for share metadata.
3. Deploy the API and confirm `https://<api-domain>/api/health` returns `{"ok":true,"service":"fathom-api"}`.
4. Import the `web` app with root directory `apps/web` and the Vite preset. Set `VITE_API_BASE_URL` to the API origin (for example, `https://fathom-api.vercel.app`) in the web project's Production environment, then deploy or redeploy it.
5. Open the web deployment and test the gallery, world creation, remixing, compare view, and share link.

Local development continues to use the JSON-file adapter. Vercel refuses to start the API without `DATABASE_URL`, so production writes cannot silently fall back to ephemeral function storage.

The procedural scene uses instancing, 25 m chunks, a 120 m visibility limit, and fog. A three-second local Chrome sample of the crowd world measured 59.9 fps in WebGPU and 60 fps in WebGL; other device-specific targets have not been benchmarked. XR/native builds and a participant evaluation are not included in this web MVP.
