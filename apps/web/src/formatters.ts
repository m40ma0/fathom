const TONNE_UNITS = /^(?:tonne|tonnes|metric ton|metric tons|t)$/i;

export function formatMeasure(value: number, unit: string) {
  if (/^m(?:etres|eters)?$/i.test(unit) && Math.abs(value) >= 1_000) {
    return { value: (value / 1_000).toLocaleString(undefined, { maximumFractionDigits: 2 }), unit: "km" };
  }
  return { value: value.toLocaleString(undefined, { maximumSignificantDigits: 6 }), unit };
}

export function formatEstimateComparison(estimate: number, actual: number, subject: string) {
  if (!Number.isFinite(estimate) || estimate <= 0 || !Number.isFinite(actual) || actual < 0) return "";
  if (actual === estimate) return `Your estimate matched the actual ${subject}.`;
  if (actual === 0) return `No ${subject} arrived; your estimate was ${estimate.toLocaleString(undefined, { maximumSignificantDigits: 3 })}.`;
  if (actual > estimate) {
    const ratio = (actual / estimate).toLocaleString(undefined, { maximumSignificantDigits: 3 });
    return `The actual ${subject} was ${ratio}× your estimate.`;
  }
  const ratio = (estimate / actual).toLocaleString(undefined, { maximumSignificantDigits: 3 });
  return `Your estimate was ${ratio}× the actual ${subject}.`;
}

export function formatCubeApproximation(edgeM: number) {
  const edge = edgeM.toFixed(1);
  const wholeNumber = Math.floor(Math.abs(edgeM));
  const article = wholeNumber === 8 || wholeNumber === 11 || wholeNumber === 18 || (wholeNumber >= 80 && wholeNumber <= 89) ? "an" : "a";
  return `about ${article} ${edge} m cube`;
}

export function formatMaterialDays(days: number) {
  const safeDays = Math.max(0, days);
  const roundedDays = Number(safeDays.toFixed(2));
  const dayCount = roundedDays.toLocaleString(undefined, { minimumFractionDigits: roundedDays < 1 ? 2 : 0, maximumFractionDigits: 2 });
  const hours = Math.max(1, Math.round(safeDays * 24));
  const hourUnit = hours === 1 ? "hour" : "hours";
  return `${dayCount} ${roundedDays === 1 ? "day" : "days"}, about ${hours.toLocaleString()} ${hourUnit} of material`;
}

export function formatMassDisplay(value: number, unit: string) {
  if (!TONNE_UNITS.test(unit)) return undefined;
  const absolute = Math.abs(value);
  if (absolute > 1_000_000_000) return { value: value / 1_000_000_000, unit: "billion t" };
  if (absolute >= 1_000_000) return { value: value / 1_000_000, unit: "Mt" };
  return undefined;
}
