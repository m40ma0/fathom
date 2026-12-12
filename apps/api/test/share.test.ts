import { describe, expect, it } from "vitest";
import { encode } from "@fathom/encoder";
import { renderSharePage } from "../src/share";

describe("server-rendered share page", () => {
  it("includes crawlable world metadata and links to the cold-load route", () => {
    const spec = encode(
      { value: 800, unit: "items", siValue: 800, siUnit: "item", dimension: "count", subject: "apples", scope: "Singapore, 2024" },
      [{ title: "Verified report", publisher: "Example", url: "https://example.com/report", retrieved: "2026-12-07", verified: true }],
      [], { id: "apples-800", claimText: "800 apples" }
    );
    const html = renderSharePage(spec, "https://fathom.example");
    expect(html).toContain('property="og:title" content="800 apples — Fathom"');
    expect(html).toContain('property="og:image" content="https://fathom.example/api/worlds/apples-800/card.svg"');
    expect(html).toContain('href="/w/apples-800"');
    expect(html).toContain("window.location.replace(\"/w/apples-800\")");
  });

  it("escapes claim text in markup", () => {
    const spec = encode(
      { value: 1, unit: "items", siValue: 1, siUnit: "item", dimension: "count", subject: "<script>alert(1)</script>", scope: "Singapore, 2024" },
      [{ title: "Report", publisher: "Example", url: "https://example.com/report", retrieved: "2026-12-07", verified: true }],
      [], { id: "safe-world", claimText: "one item" }
    );
    expect(renderSharePage(spec, "https://fathom.example")).toContain("&lt;script&gt;");
  });
});
