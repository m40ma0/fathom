import { WALK_SPEED_MPS, REFERENCE_OBJECTS, WALK_BUDGET, MAX_RENDERED_INSTANCES, MAX_ROWS, MIN_APPARENT_SIZE_M, deriveEmbodiment, type Assumption, type Embodiment, type Metaphor, type Quantity, type Source, type WorldSpec } from "@fathom/spec";
import { solveCountLayout, solvePeopleCountLayout, solvePath, estimateSeconds } from "./solve";
import { METAPHOR_RULES } from "./metaphors/rules";
import { selectMetaphor } from "./select";

export type EncodeOptions = { id?: string; claimText?: string; metaphor?: Metaphor; parentSlug?: string; createdAt?: string };
const dateNow = () => new Date().toISOString();
const stableSlug = (input: string) => {
  const hash = (start: number) => {
    let value = start;
    for (let index = 0; index < input.length; index++) { value ^= input.charCodeAt(index); value = Math.imul(value, 16777619); }
    return (value >>> 0).toString(36).padStart(7, "0");
  };
  return `w-${hash(2166136261)}${hash(2246822519)}`;
};
const getAssumption = (key: string, assumptions: Assumption[]) => assumptions.find((item) => item.key === key);
const alternativesFor = (metaphor: Metaphor) => [{ metaphor: METAPHOR_RULES[metaphor].alternative, whyNot: METAPHOR_RULES[metaphor].whyNot }];

function scaledPath(path: number, shortReason: string) {
  const solved = solvePath(path, shortReason);
  return { pathLengthM: solved.pathLengthM, scale: { factor: solved.scaleFactor, statement: solved.scaleStatement, isOneToOne: solved.scaleFactor === 1 }, shortWalkReason: solved.shortWalkReason, timeScale: solved.timeScale };
}

function wadeSquareSide(volumeM3: number, depthM: number, rampLengthM: number) {
  const transitionVolume = depthM * rampLengthM ** 2 / 2;
  if (volumeM3 <= transitionVolume) return Math.cbrt(2 * rampLengthM * volumeM3 / depthM);
  const halfRamp = rampLengthM / 2;
  return (halfRamp + Math.sqrt(halfRamp ** 2 + 4 * volumeM3 / depthM)) / 2;
}

export function encode(quantity: Quantity, sources: Source[], assumptions: Assumption[], options: EncodeOptions = {}): WorldSpec {
  if (!sources.length || sources.some((source) => !source.verified)) throw new Error("A verified source is required before a world can be built.");
  const badAssumption = assumptions.find((assumption) => !sources[assumption.sourceIndex]);
  if (badAssumption) throw new Error(`Assumption “${badAssumption.key}” has no included source.`);
  const metaphor = selectMetaphor(quantity, options.metaphor);
  const id = options.id ?? stableSlug(JSON.stringify({ quantity, sources: sources.map((source) => source.url), assumptions, metaphor, claim: options.claimText }));
  const base: WorldSpec["encoding"]["layout"] = { pathLengthM: 45 * WALK_SPEED_MPS, laneWidthM: 5, rows: 1, spacingM: 1, itemsRendered: 1, itemsRepresented: quantity.siValue, itemsPerRendered: Math.max(1, quantity.siValue) };
  let layout: WorldSpec["encoding"]["layout"] = { ...base };
  let scale = { factor: 1, statement: "1:1", isOneToOne: true };
  let referenceObjects: WorldSpec["encoding"]["referenceObjects"] = ["human"];
  let counterUnit = quantity.siUnit;
  let counterPerMetre = quantity.siValue / base.pathLengthM;
  let note = "The encoder selected a direct physical representation of the sourced quantity.";
  let shortWalkReason: string | undefined;
  let milestoneTotal = quantity.siValue;
  let selectedMetaphor = metaphor;
  const embodiment: Embodiment = { ...deriveEmbodiment(quantity, metaphor) };

  if (metaphor === "count_file") {
    const itemDepth = getAssumption("item_depth_m", assumptions);
    const isPeople = /people|person|population|resident|worker|student|visitor/i.test(`${quantity.subject} ${quantity.unit}`);
    const spacingM = itemDepth?.value ? itemDepth.value * 1.4 : (isPeople ? REFERENCE_OBJECTS.human.d * 1.4 : 0.42);
    const solved = isPeople ? solvePeopleCountLayout(quantity.siValue, spacingM) : solveCountLayout(quantity.siValue, spacingM);
    layout = { ...base, ...solved, itemsRepresented: quantity.siValue };
    scale = { factor: solved.scaleFactor, statement: solved.scaleStatement.replace("items", quantity.unit), isOneToOne: solved.scaleFactor === 1 };
    shortWalkReason = solved.pathLengthM / WALK_SPEED_MPS < WALK_BUDGET.minSeconds ? "This short walk shows the entire sourced count at 1:1; it has not been enlarged." : undefined;
    counterUnit = quantity.unit;
    counterPerMetre = quantity.siValue / solved.pathLengthM;
    note = isPeople
      ? itemDepth ? `Each marker represents ${quantity.unit}, spaced using the sourced ${itemDepth.value} m item depth.`
        : solved.itemsPerRendered > 1 ? `Each group of three figures represents ${quantity.unit}; groups use a ${solved.spacingM} m diagram interval on two lines beside the aisle. This visual grouping does not claim a real population density.`
          : `Each marker represents one person; two lines flank the aisle with spacing based on the human reference footprint.`
      : itemDepth ? `Each marker represents ${quantity.unit}; the sourced ${itemDepth.value} m item depth sets the spacing.` : "Count markers use a 0.42 m diagram spacing as an explicit encoder layout convention; their positions do not assert real-world spacing.";
    if (itemDepth) note = `Each marker represents ${quantity.unit}, spaced using the sourced ${itemDepth.value} m item depth.`;
  } else if (metaphor === "volume_solid" && embodiment.mode === "wade") {
    const density = getAssumption("bulk_density_kg_m3", assumptions);
    if (quantity.dimension === "mass" && !density) throw new Error("Loose material needs a sourced bulk density before it can be shown as a wading field.");
    if (density && density.value <= 0) throw new Error("Bulk density must be positive.");
    const volumeM3 = quantity.dimension === "mass" ? quantity.siValue / density!.value : quantity.siValue;
    const depthM = 1;
    const rampLengthM = 10;
    const sideM = wadeSquareSide(volumeM3, depthM, rampLengthM);
    const maxWalkM = WALK_BUDGET.maxSeconds * WALK_SPEED_MPS;
    const pathLengthM = Math.min(sideM, maxWalkM);
    const secondaryDensity = getAssumption("bulk_density_low_kg_m3", assumptions);
    const uncertaintySideM = secondaryDensity && quantity.dimension === "mass"
      ? wadeSquareSide(quantity.siValue / secondaryDensity.value, depthM, rampLengthM) : undefined;
    embodiment.depthM = depthM;
    embodiment.rampLengthM = rampLengthM;
    embodiment.footprint = { widthM: sideM, depthM: sideM };
    if (uncertaintySideM && uncertaintySideM > sideM) {
      embodiment.uncertaintyFootprint = { widthM: uncertaintySideM, depthM: uncertaintySideM, label: "range of published densities" };
    }
    layout = { ...base, pathLengthM, laneWidthM: 5, rows: 1, spacingM: 1, itemsRendered: 1, itemsRepresented: quantity.siValue, itemsPerRendered: quantity.siValue, solid: { widthM: sideM, depthM: sideM, heightM: depthM } };
    // Establish daily square geometry before the readout is calculated. The
    // displayed counter and the day grid must share this exact side length.
    const completedWade = completeEmbodiment(embodiment, quantity, selectedMetaphor, layout, scale.factor, assumptions);
    if (completedWade.timeSlices?.unit === "day") embodiment.timeSlices = completedWade.timeSlices;
    scale = { factor: 1, isOneToOne: true, statement: `Full footprint shown at 1:1; material depth rises to ${depthM} m (waist height) over the first ${rampLengthM} m. Depth is a layout choice; the sourced volume sets the footprint.` };
    counterUnit = "days of material";
    const daySideM = embodiment.timeSlices?.unit === "day" ? embodiment.timeSlices.sliceSideM : Math.sqrt(embodiment.footprint.widthM * embodiment.footprint.depthM / 365);
    counterPerMetre = 1 / daySideM;
    milestoneTotal = pathLengthM * counterPerMetre;
    shortWalkReason = pathLengthM < sideM ? "This walk crosses the first true-scale part of the field; the pull-back shows its full footprint." : "This short walk crosses the full field at 1:1.";
    layout.shortWalkReason = shortWalkReason;
    note = `Shown as a gathered field with material depth rising to ${depthM} m (waist height) over the first ${rampLengthM} m, using a sourced bulk density${density ? ` of ${density.value.toLocaleString()} ${density.unit}` : ""}. The field gathers the quantity in one place to show its size; its loose material appearance does not set the measured volume.`;
    if (uncertaintySideM && secondaryDensity) note += ` The translucent outer fringe uses ${secondaryDensity.value.toLocaleString()} ${secondaryDensity.unit} as a published-density uncertainty shoreline.`;
  } else if (metaphor === "volume_solid") {
    let volumeM3 = quantity.siValue;
    if (quantity.dimension === "mass") {
      const density = getAssumption("bulk_density_kg_m3", assumptions);
      if (!density) throw new Error("This mass needs a sourced bulk density. Add a density assumption with its source before building.");
      if (density.value <= 0) throw new Error("Bulk density must be positive.");
      volumeM3 = quantity.siValue / density.value;
      note = `Shown as volume using a sourced bulk density of ${density.value.toLocaleString()} ${density.unit}: ${density.note}`;
    } else if (quantity.dimension === "energy") {
      const energyDensity = getAssumption("energy_density_j_m3", assumptions);
      if (!energyDensity) throw new Error("Energy needs a sourced energy-density conversion before it can be encoded.");
      if (energyDensity.value <= 0) throw new Error("Energy density must be positive.");
      volumeM3 = quantity.siValue / energyDensity.value;
      note = `Shown as volume using a sourced energy density of ${energyDensity.value.toLocaleString()} ${energyDensity.unit}: ${energyDensity.note}`;
    }
    const footprints = ["hdb_flat", "basketball_court", "football_pitch"] as const;
    let chosen: keyof typeof REFERENCE_OBJECTS = "hdb_flat";
    let dimensions: (typeof REFERENCE_OBJECTS)[keyof typeof REFERENCE_OBJECTS] = REFERENCE_OBJECTS[chosen];
    let widthM: number = dimensions.w; let depthM: number = dimensions.d;
    let height: number = volumeM3 / (widthM * depthM);
    for (const candidate of footprints) {
      const candidateDimensions = REFERENCE_OBJECTS[candidate];
      const candidateHeight = volumeM3 / (candidateDimensions.w * candidateDimensions.d);
      if (candidateHeight >= 2 && candidateHeight <= 40) { chosen = candidate; dimensions = candidateDimensions; widthM = dimensions.w; depthM = dimensions.d; height = candidateHeight; break; }
    }
    if (height < 2) {
      const side = Math.cbrt(volumeM3);
      widthM = side; depthM = side; height = side;
      shortWalkReason = "This short walk shows the full sourced volume at 1:1 as a natural-size cube beside human references.";
    } else if (height > 40) {
      // Grow the pitch footprint as a grid until the true volume fits beneath
      // the 40 m height ceiling. Any later distance compression is explicit.
      chosen = "football_pitch"; dimensions = REFERENCE_OBJECTS.football_pitch;
      const pitchArea = dimensions.w * dimensions.d;
      const gridSide = Math.ceil(Math.sqrt(volumeM3 / (40 * pitchArea)));
      widthM = dimensions.w * gridSide; depthM = dimensions.d * gridSide;
      height = volumeM3 / (widthM * depthM);
    }
    const naturalPath = Math.max(5, depthM + 3);
    const solved = scaledPath(naturalPath, shortWalkReason ?? "This short walk shows the full solid at its sourced size.");
    const solidScale = solved.scale.factor;
    // Keep the vertical reference true to the source dimensions. Compress the
    // footprint to fit the walk, and state that non-uniform distortion clearly.
    layout.solid = { widthM: widthM / solidScale, depthM: depthM / solidScale, heightM: height };
    layout.pathLengthM = solved.pathLengthM;
    layout.itemsRendered = 1;
    layout.itemsRepresented = quantity.siValue;
    layout.itemsPerRendered = quantity.siValue;
    const volumeRatio = solidScale ** 2;
    scale = { factor: solidScale, isOneToOne: solidScale === 1, statement: solidScale === 1 ? solved.scale.statement : `Footprint shown ${solidScale.toLocaleString(undefined, { maximumSignificantDigits: 5 })}× smaller in both horizontal directions, about ${volumeRatio.toLocaleString(undefined, { maximumSignificantDigits: 5 })}× smaller by volume; height remains 1:1. The displayed footprint is compressed to fit the walk.` };
    shortWalkReason = solved.shortWalkReason;
    counterUnit = quantity.unit;
    counterPerMetre = quantity.value / layout.pathLengthM;
    milestoneTotal = quantity.value;
    if (quantity.dimension === "volume") {
      const solid = layout.solid!;
      const cube = Math.abs(solid.widthM - solid.depthM) < 1e-8 && Math.abs(solid.depthM - solid.heightM) < 1e-8;
      note = cube
        ? `Shown as a cube derived from the sourced ${volumeM3.toLocaleString()} m³ volume${scale.factor > 1 ? ` at ${scale.factor.toLocaleString(undefined, { maximumSignificantDigits: 5 })}:1 linear scale` : " at 1:1"}.`
        : `Shown as a solid derived from the sourced ${volumeM3.toLocaleString()} m³ volume; its footprint is based on the documented ${dimensions.w} m × ${dimensions.d} m ${chosen.replaceAll("_", " ")} footprint${chosen === "football_pitch" && widthM > dimensions.w ? ` tiled ${Math.round(widthM / dimensions.w)} by ${Math.round(depthM / dimensions.d)}` : ""}.`;
    }
    if (quantity.dimension === "mass") note = `Mass is shown as volume using a source-backed density. ${note}`;
  } else if (metaphor === "area_ground") {
    const side = Math.sqrt(quantity.siValue);
    const diagonal = side * Math.SQRT2;
    const solved = scaledPath(diagonal, "This short diagonal crosses the full sourced area at 1:1.");
    layout = { ...base, pathLengthM: solved.pathLengthM, laneWidthM: 5, rows: 1, spacingM: 1, itemsRendered: 1, itemsRepresented: quantity.siValue, itemsPerRendered: quantity.siValue };
    scale = {
      ...solved.scale,
      statement: solved.scale.factor === 1
        ? solved.scale.statement
        : "Shown " + solved.scale.factor.toLocaleString(undefined, { maximumSignificantDigits: 5 }) + "× smaller in each direction, about " + (solved.scale.factor ** 2).toLocaleString(undefined, { maximumSignificantDigits: 5 }) + "× smaller by area."
    };
    shortWalkReason = solved.shortWalkReason;
    referenceObjects = ["human", "football_pitch"];
    counterUnit = "m²";
    counterPerMetre = quantity.siValue / layout.pathLengthM;
    const pitchAreaM2 = REFERENCE_OBJECTS.football_pitch.w * REFERENCE_OBJECTS.football_pitch.d;
    const pitchCount = quantity.siValue / pitchAreaM2;
    note = `Shown as a square plane${scale.factor === 1 ? " at 1:1" : ` with displayed lengths at ${scale.factor.toLocaleString(undefined, { maximumSignificantDigits: 5 })}:1 and an area reduction of about ${(scale.factor ** 2).toLocaleString(undefined, { maximumSignificantDigits: 5 })}:1`}; its area is about ${pitchCount.toLocaleString(undefined, { maximumSignificantDigits: 5 })} football-pitch footprints using the documented ${REFERENCE_OBJECTS.football_pitch.w} m × ${REFERENCE_OBJECTS.football_pitch.d} m dimensions. The plane draws a representative pitch grid.`;
  } else if (metaphor === "length_direct") {
    const solved = scaledPath(quantity.siValue, "This short path is the full sourced distance at 1:1.");
    layout = { ...base, pathLengthM: solved.pathLengthM, laneWidthM: 5, rows: 1, spacingM: 1, itemsRendered: 1, itemsRepresented: quantity.siValue, itemsPerRendered: quantity.siValue, timeScale: solved.timeScale };
    scale = solved.scale;
    shortWalkReason = solved.shortWalkReason;
    counterUnit = "m";
    counterPerMetre = quantity.siValue / layout.pathLengthM;
    note = scale.factor === 1 ? "Walked at the sourced distance, 1:1." : "The natural distance exceeds the walk budget; the explicit path scale preserves its full length in the readout.";
  } else if (metaphor === "duration_corridor") {
    const yearSeconds = 31_557_600;
    const totalYears = quantity.siValue / yearSeconds;
    const ladder = [
      { yearsPerMetre: 1 / 365.25, label: "day" }, { yearsPerMetre: 1 / 12, label: "month" }, { yearsPerMetre: 1, label: "year" },
      ...Array.from({ length: 9 }, (_, index) => 10 ** (index + 1)).map((yearsPerMetre) => ({ yearsPerMetre, label: `${yearsPerMetre.toLocaleString()} years` }))
    ];
    const rung = ladder.find((candidate) => totalYears / candidate.yearsPerMetre <= WALK_BUDGET.maxSeconds * WALK_SPEED_MPS) ?? ladder.at(-1)!;
    const naturalPath = totalYears / rung.yearsPerMetre;
    const solved = scaledPath(naturalPath, "This short corridor shows the full duration using the stated time-to-distance mapping.");
    layout = { ...base, pathLengthM: solved.pathLengthM, laneWidthM: 5, rows: 1, spacingM: 1, itemsRendered: Math.min(180, Math.max(1, Math.ceil(solved.pathLengthM / 5))), itemsRepresented: quantity.siValue, itemsPerRendered: 1, timeScale: solved.timeScale };
    const effectiveYearsPerMetre = rung.yearsPerMetre * solved.scale.factor;
    scale = { factor: effectiveYearsPerMetre, isOneToOne: effectiveYearsPerMetre === 1, statement: `1 metre walked represents ${effectiveYearsPerMetre.toLocaleString(undefined, { maximumSignificantDigits: 5 })} years (${effectiveYearsPerMetre < 1 ? `1 metre = ${(1 / effectiveYearsPerMetre).toLocaleString(undefined, { maximumSignificantDigits: 5 })} days` : `1 metre = ${effectiveYearsPerMetre.toLocaleString(undefined, { maximumSignificantDigits: 5 })} years`}).` };
    shortWalkReason = solved.shortWalkReason;
    counterUnit = "years";
    counterPerMetre = totalYears / layout.pathLengthM;
    milestoneTotal = totalYears;
    note = `Time is mapped to distance at 1 metre = ${effectiveYearsPerMetre.toLocaleString(undefined, { maximumSignificantDigits: 5 })} years; the mapping remains visible throughout the walk.`;
  } else if (metaphor === "proportion_crowd") {
    const numerator = quantity.numerator!;
    const denominator = quantity.denominator!;
    const ratio = numerator / denominator;
    const candidates = [100, 1000, denominator].filter((candidate, index, all) => candidate <= denominator && candidate <= MAX_RENDERED_INSTANCES && all.indexOf(candidate) === index && Math.abs(ratio * candidate - Math.round(ratio * candidate)) < 1e-8);
    const crowd = Math.min(...candidates);
    if (!Number.isFinite(crowd)) throw new Error("This proportion cannot be represented exactly within the crowd rendering limit. The text transcript remains available.");
    const rendered = crowd;
    const representedPerMarker = denominator / rendered;
    const rows = Math.min(MAX_ROWS, Math.max(1, Math.ceil(rendered / 30)));
    const path = Math.max(5, Math.ceil(rendered / rows));
    const solved = scaledPath(path, "This short corridor shows the whole group at 1:1.");
    layout = { ...base, pathLengthM: solved.pathLengthM, laneWidthM: rows * 0.55, rows, spacingM: 1, itemsRendered: rendered, itemsRepresented: denominator, itemsPerRendered: representedPerMarker, timeScale: solved.timeScale };
    const grouped = representedPerMarker > 1;
    const factor = representedPerMarker * solved.scale.factor;
    const percentShare = quantity.unit.toLowerCase() === "percent";
    const percentagePointsPerFigure = 100 / rendered;
    scale = {
      factor, isOneToOne: factor === 1,
      statement: percentShare
        ? `${rendered.toLocaleString()} figures show the share in ${denominator.toLocaleString()} equal parts; ${Math.round(ratio * rendered).toLocaleString()} are marked. Each figure represents ${percentagePointsPerFigure.toLocaleString(undefined, { maximumSignificantDigits: 5 })} percentage points.${solved.scale.factor > 1 ? ` The path also uses a ${solved.scale.factor}:1 distance scale.` : ""}`
        : `${rendered.toLocaleString()} ${grouped ? "figure clusters" : "figures"} represent ${denominator.toLocaleString()} people; ${Math.round(ratio * rendered).toLocaleString()} ${grouped ? "clusters" : "figures"} are marked in the same proportion.${solved.scale.factor > 1 ? ` The path also uses a ${solved.scale.factor}:1 distance scale.` : ""}`
    };
    shortWalkReason = solved.shortWalkReason;
    counterUnit = percentShare ? "percentage points" : "people";
    counterPerMetre = (percentShare ? quantity.siValue * 100 : denominator) / layout.pathLengthM;
    note = percentShare
      ? `The highlighted share is stratified across 100 equal percentage points. Each of the ${rendered} figures represents ${percentagePointsPerFigure.toLocaleString(undefined, { maximumSignificantDigits: 5 })} percentage points; this is not a claim about the source population's size.`
      : `The highlighted share is stratified across the full group. ${grouped ? `Each small figure cluster represents ${representedPerMarker.toLocaleString()} people, so the displayed ratio remains exact.` : "Each figure represents one person."}`;
  } else if (metaphor === "rate_stream") {
    const quantityPerSecond = quantity.siValue;
    const durationSeconds = WALK_BUDGET.targetSeconds;
    const path = WALK_SPEED_MPS * durationSeconds;
    const solved = scaledPath(path, "The stream is shorter than a 15 second walk; its observation duration is shown honestly.");
    const expectedEmissions = quantityPerSecond * durationSeconds;
    const emitted = Math.floor(expectedEmissions);
    const rateMarkerBudget = Math.min(MAX_RENDERED_INSTANCES, Math.floor(path / MIN_APPARENT_SIZE_M));
    const rateItemsPerRendered = Math.max(1, Math.ceil(emitted / rateMarkerBudget));
    const rateItemsRendered = Math.ceil(emitted / rateItemsPerRendered);
    const finalGroupSize = emitted > 0 ? emitted - (rateItemsRendered - 1) * rateItemsPerRendered : 0;
    layout = { ...base, pathLengthM: solved.pathLengthM, laneWidthM: 5, rows: 1, spacingM: 1, itemsRendered: rateItemsRendered, itemsRepresented: emitted, itemsPerRendered: rateItemsPerRendered, timeScale: solved.timeScale };
    const grouped = layout.itemsPerRendered > 1;
    const rateFactor = layout.itemsPerRendered * solved.scale.factor;
    scale = { factor: rateFactor, isOneToOne: rateFactor === 1, statement: `${grouped ? `Each marker represents up to ${layout.itemsPerRendered.toLocaleString()} emitted items; the final marker represents ${finalGroupSize.toLocaleString()}. ` : ""}${solved.scale.factor > 1 ? `The walk uses a ${solved.scale.factor}:1 distance scale.` : "1:1 emitted count and walk distance."}` };
    shortWalkReason = solved.shortWalkReason;
    counterUnit = quantity.unit.split(/\s*(?:\/|per)\s*/i)[0] ?? quantity.siUnit.split("/")[0] ?? "items";
    counterPerMetre = emitted / layout.pathLengthM;
    milestoneTotal = emitted;
    note = `The stream uses the sourced average rate for a ${durationSeconds}-second walk window. That produces ${emitted.toLocaleString()} complete scheduled events; the expected count before whole-event rounding is ${expectedEmissions.toLocaleString(undefined, { maximumSignificantDigits: 6 })}. The observation window is an encoder choice; no fractional event is rendered.`;
    if (quantity.unit.toLowerCase().includes("year")) note += " The annual total is converted to a per-second average using a 365.25-day year; this is not a live observation of individual events.";
  } else if (metaphor === "money_physical") {
    const denomination = getAssumption("note_denomination", assumptions);
    const area = getAssumption("note_area_m2", assumptions);
    const thickness = getAssumption("note_thickness_m", assumptions);
    if (!denomination || !area || !thickness) throw new Error("Physical money needs sourced banknote denomination, area, and thickness assumptions.");
    const notes = quantity.siValue / denomination.value;
    const volume = notes * area.value * thickness.value;
    const boxSide = Math.cbrt(volume);
    const solved = scaledPath(Math.max(5, boxSide + 3), "This short cash volume is shown at 1:1 beside a human reference.");
    layout = { ...base, pathLengthM: solved.pathLengthM, laneWidthM: Math.max(5, boxSide), rows: 1, spacingM: 1, itemsRendered: 1, itemsRepresented: quantity.siValue, itemsPerRendered: quantity.siValue, solid: { widthM: boxSide, depthM: boxSide, heightM: boxSide } };
    scale = solved.scale;
    shortWalkReason = solved.shortWalkReason;
    counterUnit = quantity.siUnit;
    counterPerMetre = quantity.siValue / layout.pathLengthM;
    note = `Cash volume is derived from a ${denomination.value} ${quantity.siUnit} note using three sourced note assumptions: ${denomination.note}; ${area.note}; ${thickness.note}`;
  } else if (metaphor === "money_equivalence") {
    const price = getAssumption("unit_price", assumptions);
    const itemDepth = getAssumption("item_depth_m", assumptions);
    if (!price || !itemDepth) throw new Error("Money equivalence needs a sourced unit price and item size, each tied to a source.");
    const count = quantity.siValue / price.value;
    if (count < 1) throw new Error("This amount is less than one unit at the sourced price, so it cannot be shown as a count of whole goods.");
    const solved = solveCountLayout(count, itemDepth.value * 1.4);
    layout = { ...base, ...solved, itemsRepresented: count };
    scale = { factor: solved.scaleFactor, statement: solved.scaleStatement.replace("items", price.unit), isOneToOne: solved.scaleFactor === 1 };
    counterUnit = price.unit;
    counterPerMetre = count / solved.pathLengthM;
    shortWalkReason = solved.pathLengthM / WALK_SPEED_MPS < WALK_BUDGET.minSeconds ? "The full sourced equivalence is shown at 1:1 in a short walk." : undefined;
    note = `At ${price.value} ${quantity.siUnit} per ${price.unit}: ${price.note}`;
  }

  if (shortWalkReason) layout.shortWalkReason = shortWalkReason;
  const spec: WorldSpec = {
    id, specVersion: 1, createdAt: options.createdAt ?? dateNow(),
    claim: { text: options.claimText ?? `${quantity.value.toLocaleString()} ${quantity.unit} ${quantity.subject} (${quantity.scope})`, language: "en" },
    quantity: { ...quantity, quantityKind: quantity.quantityKind ?? "stock" }, sources, assumptions,
    encoding: {
      metaphor: selectedMetaphor, scale, layout, referenceObjects, palette: "neutral",
      embodiment: completeEmbodiment(embodiment, quantity, selectedMetaphor, layout, scale.factor, assumptions)
    },
    walk: {
      speedMps: WALK_SPEED_MPS,
      estimatedSeconds: estimateSeconds(layout.pathLengthM),
      milestones: createMilestones(layout.pathLengthM, milestoneTotal, counterUnit, selectedMetaphor)
    },
    readout: { counterUnit, counterPerMetre },
    integrity: { encoderChoiceNote: note, alternatives: alternativesFor(metaphor), anchorIsEditable: true, ...(options.parentSlug ? { parentSlug: options.parentSlug } : {}) }
  };
  return spec;
}

function completeEmbodiment(
  embodiment: Embodiment, quantity: Quantity, metaphor: Metaphor,
  layout: WorldSpec["encoding"]["layout"], scaleFactor: number, assumptions: Assumption[]
): WorldSpec["encoding"]["embodiment"] {
  const result = { ...embodiment };
  if (!result.footprint) {
    if (layout.solid) result.footprint = { widthM: layout.solid.widthM * scaleFactor, depthM: layout.solid.depthM * scaleFactor };
    else if (metaphor === "area_ground") {
      const sideM = Math.sqrt(quantity.siValue) / scaleFactor;
      result.footprint = { widthM: sideM, depthM: sideM };
    } else result.footprint = { widthM: layout.pathLengthM, depthM: layout.laneWidthM };
  }
  if (result.mode === "wade") result.rampLengthM ??= 10;
  if ((quantity.quantityKind ?? "stock") === "flow" && !result.timeSlices && /\b(?:19|20)\d{2}\b|\b(?:annual|yearly|per year)\b/i.test(quantity.scope) && ["mass", "count", "rate", "volume"].includes(quantity.dimension)) {
    const count = 365;
    const sideM = Math.sqrt(result.footprint.widthM * result.footprint.depthM / count);
    result.timeSlices = { unit: "day", count, sliceSideM: sideM };
  }
  return result as WorldSpec["encoding"]["embodiment"];
}

function createMilestones(pathLengthM: number, total: number, unit: string, metaphor: Metaphor) {
  if (metaphor === "proportion_crowd") return [25, 50, 75].map((percent) => ({ atMetres: Number((pathLengthM * percent / 100).toFixed(1)), label: `${percent}% of group passed` }));
  const discrete = ["count_file", "money_equivalence", "rate_stream"].includes(metaphor) || unit === "years";
  const format = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: discrete ? 0 : 4 });
  const milestones = [25, 50, 75].map((percent) => ({ atMetres: Number((pathLengthM * percent / 100).toFixed(1)), label: `${percent}% — ${format(discrete ? Math.round(total * percent / 100) : total * percent / 100)} ${unit}` }));
  if (["count_file", "money_equivalence", "rate_stream"].includes(metaphor) && total >= 10) {
    for (let value = 10; value < total; value *= 10) milestones.push({ atMetres: Number((pathLengthM * value / total).toFixed(1)), label: `${format(value)} ${unit} passed` });
  }
  return [...new Map(milestones.filter((item) => item.atMetres > 0 && item.atMetres < pathLengthM).map((item) => [item.atMetres, item])).values()].sort((a, b) => a.atMetres - b.atMetres);
}
