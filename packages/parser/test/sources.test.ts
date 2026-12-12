import { describe, expect, it } from "vitest";
import { cleanPageText, extractPdfText, numberAppears, parseNumeral, scopeIsGrounded, valueAppearsForYear, yearAssociatedWithValue } from "../src/sources";

function smallPdf(text: string) {
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    `5 0 obj\n<< /Length ${new TextEncoder().encode(stream).length} >>\nstream\n${stream}\nendstream\nendobj\n`
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const object of objects) {
    offsets.push(new TextEncoder().encode(pdf).length);
    pdf += object;
  }
  const xrefOffset = new TextEncoder().encode(pdf).length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}

describe("source verification helpers", () => {
  it("normalizes common numeral formats", () => {
    expect(parseNumeral("800,000")).toBe(800_000);
    expect(parseNumeral("0.8 million")).toBe(800_000);
    expect(parseNumeral("800k")).toBe(800_000);
    expect(parseNumeral("4\u202f931")).toBe(4_931);
    expect(parseNumeral("1.7 Mt")).toBe(1_700_000);
  });
  it("finds and quotes a matching source value", () => {
    const match = numberAppears(800_000, "In Singapore, 2024, the total was 0.8 million items according to the report.");
    expect(match.found).toBe(true);
    expect(match.quote?.split(/\s+/).length).toBeLessThanOrEqual(15);
  });
  it("keeps the matched value inside a centred, complete source locator", () => {
    const cases = [[1_050_000_000, "The report says 1.05 billion tonnes were wasted.", "1.05 billion"], [5_450_000_000_000, "The canyon contains 5.45 trillion cubic yards.", "5.45 trillion"], [800_000, "The estimate is 0.8 million residents.", "0.8 million"], [800_000, "The total reached 800 000 people.", "800 000"]] as const;
    for (const [value, text, token] of cases) {
      const result = numberAppears(value, text);
      expect(result.found).toBe(true);
      expect(result.quote).toContain(token);
      expect(result.quote!.split(/\s+/).length).toBeLessThanOrEqual(15);
      expect(result.quote!.length).toBeLessThanOrEqual(120);
      expect(text.toLowerCase()).toContain(result.quote!.toLowerCase());
    }
  });
  it("strips HTML and requires scope evidence", () => {
    expect(cleanPageText("<title>Report</title><p>Singapore 2024 &amp; more</p>")).toContain("Singapore 2024 & more");
    expect(scopeIsGrounded("Singapore, 2024", "", "The report for Singapore was published in 2024." )).toBe(true);
    expect(scopeIsGrounded("Singapore", "", "The report was published in 2024.")).toBe(false);
  });
  it("keeps table cells and rows available for value and year checks", () => {
    const text = cleanPageText("<table><tr>\n <th>Year</th>\n <th>Tonnes of Plastic Waste Generated</th>\n</tr><tr>\n <td>2023</td>\n <td>957,000</td>\n</tr><tr>\n <td>2024</td>\n <td>918,000</td>\n</tr></table>");
    expect(text).toContain("2024 | 918,000");
    expect(numberAppears(918_000, text).found).toBe(true);
    expect(valueAppearsForYear(918_000, "2024", text)).toBe(true);
    expect(valueAppearsForYear(918_000, "2023", text)).toBe(false);
    expect(yearAssociatedWithValue(918_000, text)).toBe("2024");
  });
  it("binds each value to its year when a source flattens several pairs onto one line", () => {
    const text = "Total Visitation 2021: 4,550,921 2022: 4,732,101 2023: 4,733,705 2024: 4,919,163 2025: 4,430,653";
    expect(valueAppearsForYear(4_919_163, "2024", text)).toBe(true);
    expect(valueAppearsForYear(4_919_163, "2023", text)).toBe(false);
    expect(yearAssociatedWithValue(4_919_163, text)).toBe("2024");
  });
  it("extracts text from a PDF source", async () => {
    const text = await extractPdfText(smallPdf("Median bulk density: 0.09 kg/L for lightweight packaging waste in an 80 litre container; 0.05 kg/L in a 240 litre container."));
    expect(text).toContain("0.09 kg/L");
    expect(text).toContain("0.05 kg/L");
  });
});
