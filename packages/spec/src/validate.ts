import { WorldSpec, type WorldSpec as WorldSpecType } from "./schema";

export function validateWorldSpec(input: unknown): { success: true; data: WorldSpecType } | { success: false; errors: string[] } {
  const result = WorldSpec.safeParse(input);
  if (result.success) return { success: true, data: result.data };
  return { success: false, errors: result.error.issues.map((issue) => `${issue.path.join(".") || "spec"}: ${issue.message}`) };
}

export function assertDisplayableWorld(input: WorldSpecType): void {
  if (input.sources.some((source) => source.publisher.startsWith("FIXTURE —"))) {
    throw new Error("This is a golden test fixture and cannot be displayed as a published world.");
  }
}
