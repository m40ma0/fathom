export type FetchedSource = { url: string; title: string; publisher: string; text: string; retrieved: string; quote?: string; candidateUrls?: string[] };

export function extractUrls(input: string): string[] {
  return [...input.matchAll(/https?:\/\/[^\s<>"']+/gi)].map((match) => match[0]!.replace(/[),.;]+$/, ""));
}

export function cleanPageText(html: string): string {
  const rowsFlattened = html.replace(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi, (_row, contents: string) => {
    const cells = [...contents.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]\s*>/gi)]
      .map((cell) => cell[1]!.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())
      .filter(Boolean);
    return cells.length ? `\n${cells.join(" | ")}\n` : `\n${contents}\n`;
  });
  const tableRows = rowsFlattened
    .replace(/<(?:p|li|h[1-6]|section|article)\b[^>]*>/gi, "\n")
    .replace(/<\/(?:p|li|h[1-6]|section|article)\s*>/gi, "\n");
  return tableRows
    .replace(/<(nav|header|footer|aside|form|button|script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+\b(?:aria-hidden|hidden)(?:\s*=\s*["'][^"']*["'])?[^>]*>[\s\S]*?<\/[^>]+>/gi, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;|&#8239;|&#8201;|&#8199;/gi, " ").replace(/&amp;/gi, "&").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/[\t\f\v ]+/g, " ").split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join("\n").trim();
}

export function parseNumeral(raw: string): number | undefined {
  const normalized = raw.toLowerCase().trim();
  const match = normalized.match(/^(\d+(?:[ ,\u00a0\u2007\u2009\u202f'’]\d{3})*(?:\.\d+)?)\s*(kt|mt|gt|k|m|b|thousand|million|billion|trillion)?$/);
  if (!match) return undefined;
  const factor = ({ k: 1e3, kt: 1e3, thousand: 1e3, m: 1e6, mt: 1e6, million: 1e6, b: 1e9, gt: 1e9, billion: 1e9, trillion: 1e12 } as Record<string, number>)[match[2] ?? ""] ?? 1;
  return Number(match[1]!.replace(/[ ,\u00a0\u2007\u2009\u202f'’]/g, "")) * factor;
}

export function numberAppears(value: number, text: string): { found: boolean; quote?: string } {
  const patterns = [
    /\b\d{1,3}(?:[ ,\u00a0\u2007\u2009\u202f'’]\d{3})+(?:\.\d+)?(?:\s*(?:kt|mt|gt|k|m|b|thousand|million|billion|trillion))?\b/gi,
    /\b\d+(?:\.\d+)?(?:\s*(?:kt|mt|gt|k|m|b|thousand|million|billion|trillion))?\b/gi
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const parsed = parseNumeral(match[0]!);
      if (parsed !== undefined && Math.abs(parsed - value) <= Math.max(1e-8, value * 1e-8)) {
        const quote = quoteAroundMatch(text, match.index ?? 0, match[0]!.length);
        if (quote && quote.toLowerCase().includes(match[0]!.toLowerCase())) return { found: true, quote };
        return { found: false };
      }
    }
  }
  return { found: false };
}

/** Enforce the year that owns a value when a source contains a year-by-year series. */
export function valueAppearsForYear(value: number, year: string | undefined, text: string): boolean {
  if (!year) return true;
  const pairs = yearValueSegments(text);
  if (new Set(pairs.map((pair) => pair.year)).size >= 2) return pairs.some((pair) => pair.year === year && numberAppears(value, pair.segment).found);
  const years = [...text.matchAll(/\b(?:19|20)\d{2}\b/g)];
  if (years.length < 2) return true;
  const rows = years.map((match, index) => {
    const start = (match.index ?? 0) + match[0].length;
    const next = years[index + 1]?.index ?? Math.min(text.length, start + 120);
    const recordText = text.slice(start, Math.min(next, start + 120));
    return { year: match[0], recordText, hasNumber: /\b\d{1,3}(?:[ ,]\d{3})+(?:\.\d+)?\b|\b\d+(?:\.\d+)?\s*(?:k|m|b|thousand|million|billion|trillion)\b/i.test(recordText) };
  });
  // Pages can mention several publication years without presenting a data series.
  // Only bind the claim to a year once at least two year/value rows are visible.
  if (rows.filter((row) => row.hasNumber).length < 2) return true;
  return rows.some((row) => row.year === year && numberAppears(value, row.recordText).found);
}

export function yearAssociatedWithValue(value: number, text: string): string | undefined {
  const pair = yearValueSegments(text).find((item) => numberAppears(value, item.segment).found);
  if (pair) return pair.year;
  const years = [...text.matchAll(/\b(?:19|20)\d{2}\b/g)];
  if (years.length < 2) return undefined;
  const rows = years.map((match, index) => {
    const start = (match.index ?? 0) + match[0].length;
    const next = years[index + 1]?.index ?? Math.min(text.length, start + 120);
    return { year: match[0]!, recordText: text.slice(start, Math.min(next, start + 120)) };
  });
  return rows.find((row) => numberAppears(value, row.recordText).found)?.year;
}

/** Keep each year attached to values before the next year, even on compact multi-column rows. */
function yearValueSegments(text: string) {
  const segments: { year: string; segment: string }[] = [];
  for (const line of text.split(/\r?\n/)) {
    const years = [...line.matchAll(/\b(?:19|20)\d{2}\b/g)];
    for (let index = 0; index < years.length; index++) {
      const current = years[index]!;
      const start = (current.index ?? 0) + current[0].length;
      const end = years[index + 1]?.index ?? line.length;
      const segment = line.slice(start, end);
      if (numberAppearsInAnyForm(segment)) segments.push({ year: current[0], segment });
    }
  }
  return segments;
}

function numberAppearsInAnyForm(text: string) {
  return /\b\d{1,3}(?:[ ,\u00a0\u2007\u2009\u202f'’]\d{3})+(?:\.\d+)?\b|\b\d+(?:\.\d+)?\s*(?:kt|mt|gt|k|m|b|thousand|million|billion|trillion)\b/i.test(text);
}

export function subjectMeaningMatches(subject: string, claim: string, sourceText: string): boolean {
  const normalizedSubject = subject.toLowerCase();
  if (/\b(crossword|cross word|clue|quiz|trivia|word finder|solver|answer key|answers)\b/i.test(sourceText)) return false;
  if (/\bunicorns?\b/.test(normalizedSubject)) {
    const animalClaim = /\b(living|lives|wild|animal|species|habitat|zoo|mythical|creature)\b/i.test(claim);
    const businessClaim = /\b(startups?|companies|company|businesses|valuation|investors?|venture capital)\b/i.test(claim);
    const businessSource = /\b(startups?|companies|company|valuation|investors?|venture capital|billion[- ]dollar)\b/i.test(sourceText);
    if (animalClaim && businessSource && !businessClaim) return false;
    if (animalClaim && !businessClaim && !/\b(animal|species|habitat|wildlife|creature|mythical|zoolog|equid|horse)\b/i.test(sourceText)) return false;
  }
  return true;
}

export function subjectAppearsWithValue(subject: string, quote: string | undefined, sourceText: string): boolean {
  if (!quote) return false;
  const quotePattern = quote.trim().split(/\s+/).map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
  const quoteMatch = new RegExp(quotePattern, "i").exec(sourceText);
  if (!quoteMatch) return false;
  const quoteStart = quoteMatch.index;
  const nearbyText = sourceText.slice(Math.max(0, quoteStart - 240), Math.min(sourceText.length, quoteStart + quote.length + 240));
  const lines = sourceText.split(/\r?\n/);
  const rowIndex = sourceText.slice(0, quoteStart).split(/\r?\n/).length - 1;
  const tableContext = lines.slice(Math.max(0, rowIndex - 2), Math.min(lines.length, rowIndex + 3)).join(" ");
  const context = `${nearbyText} ${tableContext}`.toLowerCase();
  const normalized = subject.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, " ").replace(/\s+/g, " ").trim();
  const aliases: Record<string, RegExp> = {
    "land area": /\b(area|park size|square (miles?|kilomet(?:er|re)s?))\b/i,
    distance: /\b(distance|length|long|measured|measures)\b/i,
    duration: /\b(years?|ago|time span|duration|over time)\b/i,
    visitors: /\b(visitors?|visitation|visits?)\b/i,
    people: /\b(people|persons|population|residents?)\b/i,
    "urban population": /\b(urban population|urban areas?)\b/i,
    volume: /\b(volume|cubic metres?|cubic meters?)\b/i,
    "food waste": /\b(food waste)\b/i,
    hunger: /\bhunger\b/i,
    births: /\bbirths?\b/i,
    electricity: /\belectricity\b/i
  };
  const alias = aliases[normalized];
  if (alias) return alias.test(context);
  const ignored = new Set(["a", "an", "the", "of", "in", "on", "to", "from", "for", "worldwide", "global", "world"]);
  const terms = normalized.split(/[\s-]+/).filter((word) => word.length > 2 && !ignored.has(word));
  return terms.length > 0 && terms.every((word) => new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(context));
}

export function quoteAroundMatch(text: string, matchStart: number, matchLength: number): string | undefined {
  const tokens = [...text.matchAll(/\S+/g)].map((match) => ({ text: match[0]!, start: match.index ?? 0, end: (match.index ?? 0) + match[0]!.length }));
  const matchEnd = matchStart + matchLength;
  const firstCore = tokens.findIndex((token) => token.end > matchStart);
  let lastCore = -1;
  for (let index = 0; index < tokens.length; index++) if (tokens[index]!.start < matchEnd) lastCore = index;
  if (firstCore < 0 || lastCore < firstCore) return undefined;
  let first = firstCore; let last = lastCore;
  while (last - first + 1 < 15 && (first > 0 || last < tokens.length - 1)) {
    const leftDistance = firstCore - first;
    const rightDistance = last - lastCore;
    if (first > 0 && (first === firstCore || leftDistance <= rightDistance)) first--;
    else if (last < tokens.length - 1) last++;
    else first--;
  }
  const render = () => tokens.slice(first, last + 1).map((token) => token.text).join(" ");
  while (render().length > 120 && first < firstCore) first++;
  while (render().length > 120 && last > lastCore) last--;
  const quote = render().replace(/^[^\p{L}\p{N}]+/u, "").replace(/[^\p{L}\p{N}%]+$/u, "").trim();
  if (!quote || quote.length > 120 || quote.split(/\s+/).length > 15) return undefined;
  return quote;
}

export async function fetchSource(url: string): Promise<FetchedSource> {
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw new Error("Enter a valid source URL."); }
  let response: Response | undefined;
  for (let redirects = 0; redirects <= 5; redirects++) {
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error("Only public HTTP or HTTPS source URLs can be verified.");
    if (parsed.username || parsed.password) throw new Error("URLs with embedded credentials cannot be fetched.");
    await assertPublicHost(parsed.hostname);
    response = await fetch(parsed, { headers: { "user-agent": "FathomSourceVerifier/1.0", accept: "text/html,text/plain,application/xhtml+xml,application/pdf" }, signal: AbortSignal.timeout(12_000), redirect: "manual" });
    if (![301, 302, 303, 307, 308].includes(response.status)) break;
    const location = response.headers.get("location");
    if (!location || redirects === 5) throw new Error("The source redirected too many times or returned an invalid redirect.");
    await response.body?.cancel();
    parsed = new URL(location, parsed);
  }
  if (!response) throw new Error("The source could not be fetched.");
  if (!response.ok) throw new Error(`The source could not be fetched (HTTP ${response.status}).`);
  const type = response.headers.get("content-type") ?? "";
  let title: string;
  let text: string;
  let candidateUrls: string[] = [];
  if (/application\/pdf/i.test(type)) {
    const bytes = await readBinaryBody(response, 2_000_000);
    text = await extractPdfText(bytes);
    title = decodeURIComponent(parsed.pathname.split("/").pop() || parsed.hostname).replace(/\.pdf$/i, "").replace(/[-_]+/g, " ");
  } else {
    if (!/text\/html|text\/plain|application\/xhtml\+xml/i.test(type)) throw new Error("The source URL did not return a readable web page, text document, or PDF.");
    const html = await readTextBody(response, 2_000_000);
    title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<[^>]+>/g, "").trim() || parsed.hostname;
    text = cleanPageText(html);
    candidateUrls = parsed.hostname.endsWith("duckduckgo.com") ? extractSearchLinks(html) : extractPrimarySourceLinks(html, parsed.hostname);
  }
  if (text.length < 80) throw new Error("The fetched page did not contain enough readable text to verify the claim.");
  return { url: parsed.toString(), title, publisher: parsed.hostname.replace(/^www\./, ""), text, retrieved: new Date().toISOString().slice(0, 10), ...(candidateUrls.length ? { candidateUrls } : {}) };
}

export async function extractPdfText(data: Uint8Array): Promise<string> {
  try {
    const pdfjsPath = "pdfjs-dist/legacy/build/pdf.mjs";
    const { getDocument } = await import(pdfjsPath) as typeof import("pdfjs-dist");
    const loadingTask = getDocument({ data, useWasm: false, useSystemFonts: true, verbosity: 0 });
    const document = await loadingTask.promise;
    try {
      if (document.numPages > 200) throw new Error("The PDF has too many pages to verify safely (maximum 200).");
      const pages: string[] = [];
      for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
        const page = await document.getPage(pageNumber);
        const content = await page.getTextContent();
        pages.push(content.items.map((item) => "str" in item ? `${item.str}${item.hasEOL ? "\n" : " "}` : "").join(""));
      }
      return pages.join("\n").replace(/[\t\f\v ]+/g, " ").replace(/ *\n */g, "\n").trim();
    } finally {
      await loadingTask.destroy();
    }
  } catch (error) {
    if (error instanceof Error && /too many pages/.test(error.message)) throw error;
    throw new Error("The PDF source could not be read as text.");
  }
}

async function readTextBody(response: Response, maxBytes: number): Promise<string> {
  return new TextDecoder().decode(await readBinaryBody(response, maxBytes));
}

async function readBinaryBody(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await response.body?.cancel();
    throw new Error("The source page is too large to verify safely (maximum 2 MB).");
  }
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("The source page is too large to verify safely (maximum 2 MB).");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

export async function searchSourceUrls(query: string): Promise<string[]> {
  const searchUrl = new URL("https://html.duckduckgo.com/html/");
  searchUrl.searchParams.set("q", query.trim().slice(0, 400));
  const result = await fetchSource(searchUrl.toString());
  return (result.candidateUrls ?? []).sort((a, b) => sourceAuthorityRank(a) - sourceAuthorityRank(b));
}

export function sourceAuthorityRank(value: string): number {
  try {
    const hostname = new URL(value).hostname.toLowerCase().replace(/^www\./, "");
    if (hostname.endsWith(".gov") || hostname.endsWith(".gov.sg") || hostname.endsWith(".gov.uk") || hostname === "gov.uk" || ["un.org", "unep.org", "who.int", "worldbank.org", "singstat.gov.sg", "data.gov.sg"].some((domain) => hostname === domain || hostname.endsWith(`.${domain}`))) return 0;
    if (["nature.com", "springer.com", "sciencedirect.com", "pnas.org", "pubmed.ncbi.nlm.nih.gov", "thelancet.com", "bmj.com", "jamanetwork.com"].some((domain) => hostname === domain || hostname.endsWith(`.${domain}`)) || hostname.endsWith(".edu")) return 1;
    if (["reuters.com", "apnews.com", "bbc.com", "bbc.co.uk", "npr.org", "nytimes.com", "theguardian.com", "ft.com", "bloomberg.com", "scmp.com", "channelnewsasia.com"].some((domain) => hostname === domain || hostname.endsWith(`.${domain}`))) return 1;
    return 2;
  } catch { return 3; }
}

function extractSearchLinks(html: string): string[] {
  const links: string[] = [];
  for (const anchor of html.matchAll(/<a\b([^>]+)>/gi)) {
    const attributes = anchor[1] ?? "";
    const className = attributes.match(/\bclass\s*=\s*["']([^"']+)["']/i)?.[1] ?? "";
    if (!className.split(/\s+/).includes("result__a")) continue;
    const href = attributes.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
    if (!href) continue;
    try {
      const link = new URL(href.replaceAll("&amp;", "&"), "https://html.duckduckgo.com");
      const target = link.hostname.endsWith("duckduckgo.com") ? link.searchParams.get("uddg") : link.toString();
      if (!target) continue;
      const candidate = new URL(target);
      if ((candidate.protocol === "https:" || candidate.protocol === "http:") && !links.includes(candidate.toString())) links.push(candidate.toString());
    } catch { /* Ignore malformed search result links. */ }
    if (links.length >= 8) break;
  }
  return links;
}

function extractPrimarySourceLinks(html: string, hostname: string): string[] {
  const links: string[] = [];
  for (const anchor of html.matchAll(/<a\b([^>]+)>/gi)) {
    const href = anchor[1]?.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
    if (!href) continue;
    try {
      const candidate = new URL(href.replaceAll("&amp;", "&"), `https://${hostname}`);
      if (candidate.hostname === hostname || sourceAuthorityRank(candidate.toString()) > 1) continue;
      const cleanUrl = candidate.toString();
      if (!links.includes(cleanUrl)) links.push(cleanUrl);
    } catch { /* Ignore malformed outgoing links. */ }
    if (links.length >= 8) break;
  }
  return links.sort((a, b) => sourceAuthorityRank(a) - sourceAuthorityRank(b));
}

async function assertPublicHost(hostname: string) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) throw new Error("Private and local network source URLs cannot be fetched.");
  if (isIP(host)) {
    if (!isPublicAddress(host)) throw new Error("Private and reserved IP source URLs cannot be fetched.");
    return;
  }
  let addresses: Awaited<ReturnType<typeof lookup>>[];
  try { addresses = await lookup(host, { all: true, verbatim: true }) as Awaited<ReturnType<typeof lookup>>[]; }
  catch { throw new Error("The source hostname could not be resolved."); }
  if (!addresses.length || addresses.some((address) => !isPublicAddress(address.address))) throw new Error("The source hostname resolves to a private or reserved network address.");
}

function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const parts = address.split(".").map(Number);
    const [a, b, c] = parts;
    if (parts.length !== 4 || parts.some((part) => part < 0 || part > 255)) return false;
    return !(a === 0 || a === 10 || a === 127 || a! >= 224 || (a === 100 && b! >= 64 && b! <= 127) || (a === 169 && b === 254) || (a === 172 && b! >= 16 && b! <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0 && c === 2) || (a === 198 && (b === 18 || b === 19 || b === 51)) || (a === 203 && b === 0 && c === 113));
  }
  if (isIP(address) === 6) {
    const value = address.toLowerCase();
    if (value === "::" || value === "::1" || value.startsWith("fc") || value.startsWith("fd") || value.startsWith("fe8") || value.startsWith("fe9") || value.startsWith("fea") || value.startsWith("feb") || value.startsWith("ff")) return false;
    const mapped = value.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    return mapped ? isPublicAddress(mapped[1]!) : true;
  }
  return false;
}

export function scopeIsGrounded(scope: string, claim: string, sourceText: string): boolean {
  const year = scope.match(/\b(?:19|20)\d{2}\b/)?.[0];
  const groundedText = `${claim} ${sourceText}`.toLowerCase();
  const place = scope.toLowerCase().replace(/\b(?:as of|in|during)\b/g, " ").replace(/\b(?:19|20)\d{2}\b/g, " ").replace(/[,;]+/g, " ").replace(/\s+/g, " ").trim();
  if (!place || !groundedText.includes(place)) return false;
  return !year || groundedText.includes(year);
}
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
