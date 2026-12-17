/**
 * Routes in the scene: each checked path as a dashed line on the floor, a red pin where a route
 * that does not fit gets stuck, and amber pins at its tight turns. Two draw calls for the lines
 * and one per pin.
 */
import { BufferAttribute, BufferGeometry, ConeGeometry, Group, LineBasicNodeMaterial, LineSegments, Mesh, MeshBasicNodeMaterial } from 'three/webgpu';
import type { Vec2 } from '../plan/types';
import type { RouteResult } from './route';

const M = 1 / 1000;
/** Dash and gap along the path (mm), and the line's lift off the floor. */
const DASH = 150;
const GAP = 100;
const LIFT = 12;
const PIN_H = 360;
const PIN_R = 90;
export const ROUTE_RED = '#e0453a';
export const ROUTE_AMBER = '#e5a50a';
const LINE = '#3b82f6';

/** Dash segments (pairs of points) along a polyline. */
export function dashes(path: Vec2[], dash = DASH, gap = GAP): [Vec2, Vec2][] {
  const out: [Vec2, Vec2][] = [];
  let phase = 0; // distance into the current dash+gap period
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i]!;
    const b = path[i + 1]!;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    let s = 0;
    while (s < len) {
      const inDash = phase < dash;
      const step = Math.min(len - s, inDash ? dash - phase : dash + gap - phase);
      if (inDash) {
        const p = (t: number): Vec2 => ({ x: a.x + ((b.x - a.x) * t) / len, z: a.z + ((b.z - a.z) * t) / len });
        out.push([p(s), p(s + step)]);
      }
      s += step;
      phase = (phase + step) % (dash + gap);
    }
  }
  return out;
}

export interface RouteView {
  root: Group;
  update(items: RouteResult[]): void;
  dispose(): void;
}

export function createRouteView(): RouteView {
  const root = new Group();
  root.name = 'routes';
  const geo = new BufferGeometry();
  const line = new LineSegments(geo, new LineBasicNodeMaterial({ color: LINE, depthTest: false, transparent: true }));
  line.renderOrder = 18;
  line.frustumCulled = false;
  const pins = new Group();
  pins.name = 'route-pins';
  root.add(line, pins);
  // a cone standing on its tip at the spot
  const pinGeo = new ConeGeometry(PIN_R * M, PIN_H * M, 16);
  pinGeo.rotateX(Math.PI);
  pinGeo.translate(0, (PIN_H / 2) * M, 0);
  const red = new MeshBasicNodeMaterial({ color: ROUTE_RED });
  const amber = new MeshBasicNodeMaterial({ color: ROUTE_AMBER });

  return {
    root,
    update(items) {
      const pos: number[] = [];
      const y = LIFT * M;
      for (const r of items) if (r.ok) for (const [a, b] of dashes(r.path)) pos.push(a.x * M, y, a.z * M, b.x * M, y, b.z * M);
      geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
      line.visible = pos.length > 0;
      pins.clear();
      const pin = (p: Vec2, mat: MeshBasicNodeMaterial) => {
        const m = new Mesh(pinGeo, mat);
        m.position.set(p.x * M, 0, p.z * M);
        pins.add(m);
      };
      for (const r of items) {
        if (!r.ok) pin(r.blockAt, red);
        else for (const t of r.tightTurns) pin(t, amber);
      }
    },
    dispose() {
      root.removeFromParent();
      geo.dispose();
      pinGeo.dispose();
      (line.material as LineBasicNodeMaterial).dispose();
      red.dispose();
      amber.dispose();
    },
  };
}
