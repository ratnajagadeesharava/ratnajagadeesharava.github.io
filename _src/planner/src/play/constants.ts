/** Shared numbers for the play features. mm unless stated. */
export const BODY_PRESETS = {
  person: { w: 600, d: 450, h: 1700 },
  tray: { w: 750, d: 450, h: 1700 },
  wheelchair: { w: 700, d: 1100, h: 1300 },
  vacuum: { w: 350, d: 350, h: 100 },
} as const;

export const CAR_SPEED = 1500; // mm/s
export const CAR_TURN = 270; // deg/s
export const SUBSTEP = 20; // mm
export const ARRIVE = 30; // mm
export const TRAIL_SECONDS = 30;
export const GRID_CELL = 25; // mm
export const GRID_DEBOUNCE = 150; // ms
export const DOOR_ANIM_MS = 400;
export const LEAF_THICK = 40;
export const SKIRTING_H = 100;
export const CEILING_LIGHT_K = 2700;
export const MAX_POINT_LIGHTS = 12;
export const LIFT_DOOR_W = 900;
export const LIFT_DOOR_H = 2100;
export const LIFT_CAR = { w: 1300, d: 2000 } as const;
/** Default drawer depth = d - DRAWER_GAP. */
export const DRAWER_GAP = 50;
/** Display names of the body presets. */
export const BODY_LABELS = { person: 'Person', tray: 'Person with tray', wheelchair: 'Wheelchair', vacuum: 'Robot vacuum' } as const;
