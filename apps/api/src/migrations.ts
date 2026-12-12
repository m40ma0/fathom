import { encode } from "@fathom/encoder";
import { FileWorldStore } from "@fathom/gallery";
import { inferQuantityKind } from "@fathom/parser";
import { validateWorldSpec, type Metaphor } from "@fathom/spec";

/** Rebuild stale layouts, counters, and duplicate scope variants through the current encoder. */
export async function migrateLegacyWorlds(store: FileWorldStore) {
  let migrated = 0;
  for (const { slug, record } of await store.rawRecords()) {
    if (record.published === false || !record.spec || typeof record.spec !== "object") continue;
    const raw = record.spec as Record<string, any>;
    if (raw.integrity?.supersededBy) continue;
    const quantity = raw.quantity as Record<string, any> | undefined;
    const encoding = raw.encoding as Record<string, any> | undefined;
    const embodiment = encoding?.embodiment as Record<string, any> | undefined;
    if (!quantity || !encoding) continue;
    const sourceEvidence = (raw.sources as { quote?: string }[] | undefined)?.map((source) => source.quote ?? "").join(" ") ?? "";
    const quantityKind = quantity.quantityKind ?? inferQuantityKind(`${raw.claim?.text ?? ""} ${sourceEvidence}`, `${quantity.subject ?? ""} ${quantity.unit ?? ""}`);
    const untypedQuantity = quantity.quantityKind === undefined;
    const oldWadingDepth = embodiment?.mode === "wade" && (![0.5, 1, 1.3].some((depth) => Math.abs((embodiment.depthM ?? 0) - depth) < 1e-8));
    const legacyWall = Boolean(encoding.layout?.solid) && (
      /the wall is the right height|footprint is squeezed to fit the walk/i.test(encoding.scale?.statement ?? "")
      || (!embodiment && /plastic|food waste|garbage|rubbish|debris|litter/i.test(`${quantity.subject ?? ""} ${raw.claim?.text ?? ""}`))
    );
    const staleStockTimeline = quantityKind === "stock" && Boolean(embodiment?.timeSlices);
    const untypedTimeline = quantity.quantityKind === undefined && Boolean(embodiment?.timeSlices);
    const wadeSlices = embodiment?.timeSlices as { unit?: string; sliceSideM?: number } | undefined;
    const wadeCounterPerMetre = (raw.readout as { counterPerMetre?: number } | undefined)?.counterPerMetre;
    const staleWadeCounter = embodiment?.mode === "wade" && wadeSlices?.unit === "day"
      && (wadeCounterPerMetre === undefined || Math.abs(wadeCounterPerMetre * wadeSlices.sliceSideM! - 1) > 1e-6);
    const missingWadeDaySlices = embodiment?.mode === "wade" && quantityKind === "flow"
      && /\b(?:19|20)\d{2}\b|\b(?:annual|yearly|per year)\b/i.test(`${quantity.scope ?? ""} ${raw.claim?.text ?? ""}`)
      && wadeSlices?.unit !== "day";
    if (!untypedQuantity && !oldWadingDepth && !legacyWall && !staleStockTimeline && !untypedTimeline && !staleWadeCounter && !missingWadeDaySlices) continue;

    const migrationInput = structuredClone(raw) as Record<string, any>;
    const migrationEmbodiment = migrationInput.encoding?.embodiment;
    if (oldWadingDepth && migrationEmbodiment) {
      migrationEmbodiment.mode = "walk_alongside";
      delete migrationEmbodiment.depthM;
    }
    if (staleStockTimeline && migrationEmbodiment) delete migrationEmbodiment.timeSlices;
    const validated = validateWorldSpec(migrationInput);
    if (!validated.success) {
      console.warn(`Fathom could not migrate ${slug}: ${validated.errors.join("; ")}`);
      continue;
    }
    const currentQuantity = { ...validated.data.quantity, quantityKind };
    try {
      const encodeOptions = { claimText: validated.data.claim.text, metaphor: validated.data.encoding.metaphor as Metaphor, ...(validated.data.integrity.parentSlug ? { parentSlug: validated.data.integrity.parentSlug } : {}) };
      let replacement = encode(currentQuantity, validated.data.sources, validated.data.assumptions, encodeOptions);
      if (replacement.id === slug) replacement = encode(currentQuantity, validated.data.sources, validated.data.assumptions, { ...encodeOptions, id: `${slug}-v2` });
      await store.put(replacement, true);
      await store.supersede(slug, replacement.id);
      migrated++;
    } catch (error) {
      console.warn(`Fathom could not re-encode ${slug}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // A parser update once copied a nearby statistics-table year into the scope
  // even when the claim itself had no year. Collapse those source-identical
  // copies and leave the unyearened claim as the published record.
  const records = (await store.rawRecords()).filter(({ record }) => record.published !== false && record.spec && typeof record.spec === "object" && !(record.spec as any).integrity?.supersededBy && !(record.spec as any).integrity?.parentSlug);
  const groups = new Map<string, typeof records>();
  for (const entry of records) {
    const spec = entry.record.spec as any;
    const sourceUrl = canonicalSourceUrl(spec.sources?.[0]?.url ?? "");
    if (!sourceUrl || typeof spec.quantity?.siValue !== "number" || typeof spec.quantity?.siUnit !== "string") continue;
    const claim = String(spec.claim?.text ?? "");
    const claimYears = new Set([...claim.matchAll(/\b(?:19|20)\d{2}\b/g)].map((match) => match[0]));
    const claimIdentity = claim.toLowerCase().replace(/\b(?:19|20)\d{2}\b/g, "").replace(/[^a-z0-9]+/g, " ").trim();
    const subject = String(spec.quantity?.subject ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const key = `${spec.quantity.siValue}|${spec.quantity.siUnit}|${sourceUrl}|${subject}|${claimIdentity}`;
    const group = groups.get(key) ?? [];
    group.push(entry);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const score = (entry: (typeof group)[number]) => {
      const spec = entry.record.spec as any;
      const scopeYear = String(spec.quantity?.scope ?? "").match(/\b(?:19|20)\d{2}\b/)?.[0];
      const claimYears = [...String(spec.claim?.text ?? "").matchAll(/\b(?:19|20)\d{2}\b/g)].map((match) => match[0]);
      const normalizedScope = String(spec.quantity?.scope ?? "").replace(/\b(?:19|20)\d{2}\b/g, (year) => claimYears.includes(year) ? year : "");
      const yearScore = !scopeYear ? 3 : claimYears.includes(scopeYear) ? 2 : -3;
      const source = spec.sources?.[0];
      const poorQuote = /navigation|visit this link|cookie policy/i.test(source?.quote ?? "");
      return yearScore + (normalizedScope.trim() ? 1 : 0) + (source?.secondary ? -20 : 20) + (source?.quote?.length >= 35 ? 5 : 0) + (source?.verified ? 2 : 0) - (poorQuote ? 35 : 0);
    };
    group.sort((a, b) => score(b) - score(a) || String((b.record.spec as any).createdAt).localeCompare(String((a.record.spec as any).createdAt)));
    const winner = group[0]!;
    for (const duplicate of group.slice(1)) {
      await store.supersede(duplicate.slug, winner.slug);
      migrated++;
    }
  }
  return migrated;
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
