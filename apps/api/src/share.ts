import type { WorldSpec } from "@fathom/spec";

export function renderSharePage(spec: WorldSpec, webOrigin: string, apiOrigin = webOrigin): string {
  const webBase = new URL(webOrigin).origin;
  const apiBase = new URL(apiOrigin).origin;
  const shareUrl = `${apiBase}/api/worlds/${encodeURIComponent(spec.id)}/share`;
  const worldUrl = `${webBase}/w/${encodeURIComponent(spec.id)}`;
  const imageUrl = `${apiBase}/api/worlds/${encodeURIComponent(spec.id)}/card.svg`;
  const title = `${spec.claim.text} — Fathom`;
  const description = `${spec.quantity.scope}. Walk this sourced quantity at a fixed 1.4 m/s. ${spec.encoding.scale.statement}`;
  const source = spec.sources[0]!;
  const jsonWorldUrl = JSON.stringify(worldUrl).replaceAll("<", "\\u003c");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title><meta name="description" content="${escapeHtml(description)}">
<link rel="canonical" href="${escapeHtml(shareUrl)}"><meta property="og:type" content="article"><meta property="og:url" content="${escapeHtml(shareUrl)}"><meta property="og:title" content="${escapeHtml(title)}"><meta property="og:description" content="${escapeHtml(description)}"><meta property="og:image" content="${escapeHtml(imageUrl)}"><meta property="og:image:type" content="image/svg+xml"><meta name="twitter:card" content="summary_large_image">
<style>body{margin:0;background:#f5f4ee;color:#28342e;font:16px system-ui,sans-serif}.card{max-width:760px;margin:10vh auto;padding:32px}h1{font:clamp(32px,7vw,64px)/1.04 Georgia,serif;letter-spacing:-.04em}p{line-height:1.65;color:#59665d}a{color:#17695e}</style></head>
<body><main class="card"><p>FATHOM / NUMBERS YOU CAN WALK THROUGH</p><h1>${escapeHtml(spec.quantity.value.toLocaleString())} ${escapeHtml(spec.quantity.unit)} ${escapeHtml(spec.quantity.subject)}</h1><p>${escapeHtml(spec.quantity.scope)} · fixed walking speed: 1.4 m/s</p><p>${escapeHtml(spec.encoding.scale.statement)}</p><p>Source: <a href="${escapeHtml(source.url)}">${escapeHtml(source.title)}</a> (${escapeHtml(source.publisher)})</p><p><a href="${worldUrl}">Open this world and begin the walk</a></p></main><script>window.location.replace(${jsonWorldUrl})</script></body></html>`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
}
