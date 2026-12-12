export const WALK_SPEED_MPS = 1.4 as const;
export const EYE_HEIGHT_M = 1.68;
export const WALK_BUDGET = { minSeconds: 15, targetSeconds: 45, maxSeconds: 180 } as const;
export const MAX_RENDERED_INSTANCES = 150_000;
export const MAX_ROWS = 40;
export const MIN_APPARENT_SIZE_M = 0.15;

// Layout approximations only; the scene labels their scale and never uses these as claim data.
export const REFERENCE_OBJECTS = {
  human: { w: 0.5, d: 0.3, h: 1.75 },
  door: { w: 0.9, d: 0.1, h: 2.1 },
  bus: { w: 2.55, d: 12.5, h: 4.3 },
  hdb_flat: { w: 9, d: 10, h: 2.8 },
  basketball_court: { w: 15, d: 28, h: 0 },
  football_pitch: { w: 68, d: 105, h: 0 },
  shipping_container: { w: 2.44, d: 12.19, h: 2.59 },
  olympic_pool: { w: 25, d: 50, h: 0 }
} as const;
