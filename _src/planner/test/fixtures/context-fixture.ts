/**
 * A tiny synthetic complete-floor shell for unit tests (never the real one in reference/).
 * In the flat's plan frame: a 2 m corridor along the main-door wall (whose outer face is
 * x = -230), closed top and bottom, and one lift car across it, its door facing the main door.
 */
import type { ContextShell } from '../../src/context/types';
import { CEILING } from '../../src/plan/constants';
import type { Vec2, Wall } from '../../src/plan/types';
import { LIFT_DOOR_H, LIFT_DOOR_W } from '../../src/play/constants';

const v = (x: number, z: number): Vec2 => ({ x, z });
const rect = (x0: number, z0: number, x1: number, z1: number): Vec2[] => [v(x0, z0), v(x1, z0), v(x1, z1), v(x0, z1)];
const wall = (id: string, a: Vec2, b: Vec2): Wall => ({ id, a, b, thickness: 115, height: CEILING, exterior: false });

/** Corridor: x -2230..-230, z 2000..6000. Lift car: x -4345..-2345, z 3190..4490 (2000 deep, 1300 wide). */
export const LIFT_CENTRE: Vec2 = v(-3345, 3840);

export const CONTEXT_FIXTURE: ContextShell = {
  marker: 'FLOOR_CONTEXT_V1',
  walls: [
    wall('c-top', v(-2345, 1942.5), v(-230, 1942.5)),
    wall('c-bot', v(-2345, 6057.5), v(-230, 6057.5)),
    wall('c-west', v(-2287.5, 1885), v(-2287.5, 6115)),
    wall('l-top', v(-4460, 3132.5), v(-2345, 3132.5)),
    wall('l-bot', v(-4460, 4547.5), v(-2345, 4547.5)),
    wall('l-back', v(-4402.5, 3075), v(-4402.5, 4605)),
  ],
  // the lift door, centred on the main door across the corridor
  openings: [{ id: 'lift-a-door', wallId: 'c-west', kind: 'door', offset: 3840 - 1885, width: LIFT_DOOR_W, height: LIFT_DOOR_H, sill: 0 }],
  floors: [rect(-2230, 2000, -230, 6000), rect(-4345, 3190, -2345, 4490)],
  areas: [
    { kind: 'flat', key: 'x', poly: rect(-4345, 3190, -2345, 4490) },
    { kind: 'corridor', poly: rect(-2230, 2000, -230, 6000) },
  ],
  lifts: [{ id: 'lift-a', car: rect(-4345, 3190, -2345, 4490), door: { a: v(-2287.5, 3390), b: v(-2287.5, 4290) } }],
  lobby: v(-1230, 2600),
  mainDoorOutside: v(-730, 3840),
};
