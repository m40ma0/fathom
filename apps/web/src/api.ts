import type { Assumption, Metaphor, Quantity, Source, WorldSpec } from "@fathom/spec";

export type ParsePayload = { ok: true; quantity: Quantity; sources: Source[]; assumptions: Assumption[] } | { ok: false; reason: string; detail: string };
export type ManualQuantity = { value: number; unit: string; dimension: Quantity["dimension"]; subject: string; scope: string; numerator?: number; denominator?: number };
export type CreateWorldPayload = { input: string; sourceUrl?: string; manual?: ManualQuantity; assumptions?: (Omit<Assumption, "sourceIndex"> & { sourceUrl?: string })[]; metaphor?: Metaphor };

const pendingGets = new Map<string, Promise<unknown>>();
const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");

export function apiUrl(path: string) { return `${apiBaseUrl}${path}`; }

export function request<T>(path: string, body?: unknown): Promise<T> {
  if (body === undefined) {
    const pending = pendingGets.get(path);
    if (pending) return pending as Promise<T>;
  }
  const promise = fetch(apiUrl(path), { method: body === undefined ? "GET" : "POST", headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) })
    .then(async (response) => {
      const payload = await response.json().catch(() => ({})) as T & { error?: string; detail?: string };
      if (!response.ok) throw new Error(payload.error || payload.detail || "Request failed (" + response.status + ").");
      return payload;
    });
  if (body === undefined) {
    pendingGets.set(path, promise);
    promise.then(() => { if (pendingGets.get(path) === promise) pendingGets.delete(path); }, () => { if (pendingGets.get(path) === promise) pendingGets.delete(path); });
  }
  return promise;
}

export async function fetchWorld(slug: string): Promise<{ spec: WorldSpec; wasRedirected: boolean }> {
  const seen = new Set<string>();
  let current = slug;
  for (let hop = 0; hop < 16; hop++) {
    if (seen.has(current)) throw new Error("This world's update links contain a loop.");
    seen.add(current);
    const result = await request<{ spec?: WorldSpec; supersededBy?: string }>(`/api/worlds/${encodeURIComponent(current)}`);
    if (result.spec) return { spec: result.spec, wasRedirected: current !== slug };
    if (!result.supersededBy) throw new Error("World not found.");
    current = result.supersededBy;
  }
  throw new Error("This world has too many update links to follow safely.");
}

export function getWorldSlug(path: string) { return path.split("/").filter(Boolean).at(-1) ?? ""; }
