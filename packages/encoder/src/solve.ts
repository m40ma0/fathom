import { MAX_RENDERED_INSTANCES, MAX_ROWS, WALK_BUDGET, WALK_SPEED_MPS } from "@fathom/spec";

export function solveCountLayout(count: number, spacingM: number) {
  if (!(count > 0) || !(spacingM > 0)) throw new Error("Count and item spacing must be positive.");
  const maxWalkM = WALK_BUDGET.maxSeconds * WALK_SPEED_MPS;
  const perRow = Math.max(1, Math.floor(maxWalkM / spacingM));
  const maxCells = perRow * MAX_ROWS;
  const itemCapacity = Math.min(MAX_RENDERED_INSTANCES, maxCells);
  const groupedCapacity = Math.min(Math.floor(MAX_RENDERED_INSTANCES / 3), maxCells);
  const itemsPerRendered = count <= itemCapacity ? 1 : Math.max(1, Math.ceil(count / groupedCapacity));
  const itemsRendered = Math.ceil(count / itemsPerRendered);
  const rows = Math.max(1, Math.min(MAX_ROWS, Math.ceil(itemsRendered / perRow)));
  const pathLengthM = Math.max(spacingM, Math.ceil(itemsRendered / rows) * spacingM);
  const grouped = itemsPerRendered > 1;
  return {
    pathLengthM, laneWidthM: Math.max(4, rows * 0.55), rows, spacingM, itemsRendered,
    itemsRepresented: count, itemsPerRendered,
    scaleFactor: grouped ? itemsPerRendered : 1,
    scaleStatement: grouped ? `1 marker represents ${itemsPerRendered.toLocaleString()} ${"items"}; ${rows} rows shown.` : `1:1 — ${rows} ${rows === 1 ? "row" : "rows"} abreast`
  };
}

export function solvePeopleCountLayout(count: number, spacingM: number) {
  if (!(count > 0) || !(spacingM > 0)) throw new Error("Count and item spacing must be positive.");
  const rows = 2;
  const maxWalkM = WALK_BUDGET.maxSeconds * WALK_SPEED_MPS;
  const naturalCapacity = rows * Math.max(1, Math.floor(maxWalkM / spacingM));
  const markerSpacingM = count <= naturalCapacity ? spacingM : Math.max(2, spacingM);
  // WALK_SPEED_MPS * maxSeconds can land a few ULPs below a whole-metre
  // boundary (for example, 180 * 1.4 is 251.99999999999997). Preserve the
  // final column when the mathematical capacity is exact.
  const columnsPerBank = Math.max(1, Math.floor((maxWalkM + 1e-9) / markerSpacingM));
  const groupedCapacity = rows * columnsPerBank;
  const itemsPerRendered = count <= groupedCapacity ? 1 : Math.ceil(count / groupedCapacity);
  const itemsRendered = Math.ceil(count / itemsPerRendered);
  const pathLengthM = Math.max(markerSpacingM, Math.ceil(itemsRendered / rows) * markerSpacingM);
  return {
    pathLengthM,
    laneWidthM: 5,
    rows,
    spacingM: markerSpacingM,
    itemsRendered,
    itemsRepresented: count,
    itemsPerRendered,
    scaleFactor: itemsPerRendered,
    scaleStatement: itemsPerRendered > 1
      ? `1 group of 3 figures represents ${itemsPerRendered.toLocaleString()} people; groups use a ${markerSpacingM} m diagram interval on 2 lines flanking the aisle. The group is a visual unit, not a population-density claim.`
      : "1:1 — two lines of people flank the aisle."
  };
}

export function solvePath(naturalPathM: number, shortWalkReason: string) {
  if (!(naturalPathM > 0) || !Number.isFinite(naturalPathM)) throw new Error("The world layout needs a finite positive path length.");
  const maxPathM = WALK_BUDGET.maxSeconds * WALK_SPEED_MPS;
  if (naturalPathM <= maxPathM) return { pathLengthM: naturalPathM, scaleFactor: 1, scaleStatement: "1:1", shortWalkReason: naturalPathM / WALK_SPEED_MPS < WALK_BUDGET.minSeconds ? shortWalkReason : undefined, timeScale: 1 };
  const timeScale = Math.ceil(naturalPathM / maxPathM);
  return { pathLengthM: naturalPathM / timeScale, scaleFactor: timeScale, scaleStatement: `1 metre walked represents ${timeScale.toLocaleString()} metres at 1:1.`, timeScale };
}

export function estimateSeconds(pathLengthM: number) { return pathLengthM / WALK_SPEED_MPS; }
