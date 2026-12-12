import { readdir, readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const assetRoot = join(root, "apps/web/public/assets");
const manifest = await readFile(join(root, "ASSET_LICENSES.md"), "utf8");
const files = [];

async function walk(directory) {
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); }
  catch (error) { if (error?.code === "ENOENT") return; throw error; }
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await walk(path);
    else if (entry.isFile()) files.push(relative(root, path).split("\\").join("/"));
  }
}

await walk(assetRoot);
const missing = files.filter((path) => !manifest.includes(`| \`${path}\` |`));
if (missing.length) {
  console.error("These public assets are missing from ASSET_LICENSES.md:");
  for (const path of missing) console.error(`- ${path}`);
  process.exitCode = 1;
} else {
  console.log(`Asset licence manifest covers all ${files.length} public asset file(s).`);
}
