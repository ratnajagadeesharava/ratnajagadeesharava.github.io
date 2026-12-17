/** Assumed building values (the brochure gives only interior room sizes). All in mm. */

export const MM_PER_FT = 304.8;

/** External wall thickness. */
export const EXT_WALL = 230;
/** Internal partition thickness. */
export const INT_WALL = 115;
/** Clear floor-to-ceiling height (9'0"). */
export const CEILING = 2750;

export const DOOR_H = 2100;
export const DOOR_MAIN = 1050;
export const DOOR_BEDROOM = 900;
export const DOOR_TOILET = 750;
/** Kitchen-to-utility door; the drawn swing radius matches a toilet-size door. */
export const DOOR_UTILITY = 750;

export const WINDOW_SILL = 900;
export const WINDOW_H = 1200;
export const VENT_W = 600;
export const VENT_H = 450;
/** Ventilators sit high, with their top at door-head height. */
export const VENT_SILL = DOOR_H - VENT_H;

/** Sanitary fittings. */
export const WC_W = 400;
export const WC_D = 700;
/** WC obstacle height includes the cistern, so nothing is placed over it. */
export const WC_H = 800;
export const BASIN_W = 500;
export const BASIN_D = 400;
export const BASIN_H = 850;
export const SHOWER = 900;
export const SHOWER_H = 0;

/** Kitchen counter. */
export const COUNTER_D = 600;
export const COUNTER_H = 850;
export const SINK_H = 850;

/** Structural column: length along the wall, and how far it stands proud of the wall's room face. */
export const COLUMN_LEN = 450;
export const COLUMN_PROJECTION = 75;
