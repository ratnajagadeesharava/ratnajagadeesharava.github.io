/**
 * Looks: Day ("daylight studio") and Evening ("evening warm").
 *
 * Day: the shadowed sun and hemisphere fill, a sky gradient dome, AgX tone mapping.
 * Evening: a low, warm dusk light in the sun's direction; one warm (CEILING_LIGHT_K) point light
 * near the ceiling of each room near the point of interest (`litRoomsNear`: the flat you are in
 * first, never a balcony), plus one at the top of each `glow` piece in the slots left, at most
 * MAX_POINT_LIGHTS in all (none casting shadows); emissive discs on the ceiling; lamps glow; lower
 * exposure and a dusk dome. `followPoi` rebuilds the room lights only when that set changes.
 *
 * The mood is kept in localStorage (`planner.mood`), apart from layouts, and is not part of undo.
 */
import { CircleGeometry, Color, Group, Mesh, MeshBasicNodeMaterial, PointLight, type Object3D, type Scene } from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Layout, Piece } from '../layout/types';
import { pointInPolygon } from '../plan/derive';
import type { Plan, Room, Vec2 } from '../plan/types';
import { CEILING_LIGHT_K, MAX_POINT_LIGHTS } from '../play/constants';
import { setGlow } from './furniture';
import { setLightMood } from './lights';
import { setSky } from './sky';

export type Mood = 'day' | 'evening';

export const MOOD_KEY = 'planner.mood';

const M = 1 / 1000;
/** Room lights hang this far below the ceiling (mm). */
const LIGHT_DROP = 300;
const ROOM_LIGHT = 7;
const LAMP_LIGHT = 2.5;
/** Point lights reach this far (m); a smooth cut-off keeps them from lighting the whole flat. */
const LIGHT_RANGE = 7;
const DISC_R = 160;
const EXPOSURE: Record<Mood, number> = { day: 1, evening: 0.8 };

export function loadMood(s: Storage): Mood {
  let v: string | null = null;
  try {
    v = s.getItem(MOOD_KEY);
  } catch {
    // storage refused: the default
  }
  return v === 'evening' ? 'evening' : 'day';
}

export function saveMood(s: Storage, m: Mood): void {
  try {
    s.setItem(MOOD_KEY, m);
  } catch {
    // not saved; the mood still applies for this visit
  }
}

/** Approximate sRGB colour of a black body at `k` kelvin (Tanner Helland's fit, 1000 to 6600 K). */
export function kelvinColor(k: number): Color {
  const t = k / 100;
  const c = (v: number) => Math.min(255, Math.max(0, v)) / 255;
  const r = t <= 66 ? 1 : c(329.7 * (t - 60) ** -0.1332);
  const g = t <= 66 ? c(99.47 * Math.log(t) - 161.12) : c(288.12 * (t - 60) ** -0.0755);
  const b = t >= 66 ? 1 : t <= 19 ? 0 : c(138.52 * Math.log(t - 10) - 305.04);
  return new Color().setRGB(r, g, b, 'srgb');
}

const WARM = kelvinColor(CEILING_LIGHT_K);

export interface MoodContext {
  scene: Scene;
  plan: Plan;
  layout: Layout;
  requestRender(): void;
  /** The point of interest (plan mm): the walker, the car while driving, else the view's target. */
  poi: Vec2;
  /** Exposure follows the mood when given. */
  renderer?: { toneMappingExposure: number };
}

interface EveningParts {
  group: Group;
  discs: Mesh | null;
  /** Lamp pieces that got a light, in order. */
  lamps: string[];
  /** The lit rooms' ids, sorted and joined (the set `followPoi` compares). */
  rooms: string;
}

const evenings = new WeakMap<Scene, EveningParts>();

const centres = new WeakMap<Vec2[], Vec2>();

/** Centre of a room's floor (area centroid; the bounding-box centre for a degenerate polygon). Cached per polygon. */
function roomCentre(r: Room): Vec2 {
  let c = centres.get(r.poly);
  if (!c) centres.set(r.poly, (c = polyCentre(r.poly)));
  return c;
}

function polyCentre(p: Vec2[]): Vec2 {
  let a = 0;
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < p.length; i++) {
    const u = p[i]!;
    const v = p[(i + 1) % p.length]!;
    const k = u.x * v.z - v.x * u.z;
    a += k;
    cx += (u.x + v.x) * k;
    cz += (u.z + v.z) * k;
  }
  if (Math.abs(a) > 1e-6) return { x: cx / (3 * a), z: cz / (3 * a) };
  const xs = p.map((q) => q.x);
  const zs = p.map((q) => q.z);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2 };
}

/**
 * A balcony (open to the sky: no ceiling light). By id or name, so prefixed ids such as
 * 'f3-balcony' and 'balconyTop' count as well as UNIT8's 'balcony'. The one test used everywhere.
 */
export const isBalcony = (r: Pick<Room, 'id' | 'name'>): boolean => /balcon/i.test(r.id) || /balcon/i.test(r.name);

const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.z - b.z);

/**
 * The flat at point `p` (plan mm): the one whose outline contains it, else the flat of the room
 * whose centre is nearest (from the corridor, the flat you are next to). Null when no room has a flat.
 */
export function flatNear(plan: Plan, p: Vec2): string | null {
  const inside = plan.flats.find((f) => pointInPolygon(p, f.poly));
  if (inside) return inside.id;
  let flat: string | null = null;
  let best = Infinity;
  for (const r of plan.rooms) {
    if (r.flat === null) continue;
    const d = dist(roomCentre(r), p);
    if (d < best) {
      best = d;
      flat = r.flat;
    }
  }
  return flat;
}

/**
 * The rooms to light around point `p`: first those of the flat containing p (or the nearest
 * flat), nearest to p first, then the other rooms nearest to that flat's centre (so the set
 * stays the same while you move about one flat); balconies never; at most `max`.
 */
export function litRoomsNear(plan: Plan, p: Vec2, max: number): Room[] {
  const flat = flatNear(plan, p);
  const info = flat === null ? undefined : plan.flats.find((f) => f.id === flat);
  const anchor = info?.poly.length ? polyCentre(info.poly) : p;
  const cands = plan.rooms
    .filter((r) => !isBalcony(r))
    .map((r) => {
      const mine = flat !== null && r.flat === flat;
      return { r, mine, d: dist(roomCentre(r), mine ? p : anchor) };
    });
  return cands
    .sort((a, b) => Number(b.mine) - Number(a.mine) || a.d - b.d)
    .slice(0, Math.max(0, max))
    .map((c) => c.r);
}

const roomsKey = (rooms: Room[]): string =>
  rooms
    .map((r) => r.id)
    .sort()
    .join('|');

/** The lamps that get a light: the slots left after `rooms` room lights, in layout order. */
function lampPieces(rooms: number, layout: Layout): Piece[] {
  const slots = Math.max(0, MAX_POINT_LIGHTS - Math.min(rooms, MAX_POINT_LIGHTS));
  return layout.pieces.filter((p) => p.glow).slice(0, slots);
}

function placeLamp(light: Object3D, p: Piece): void {
  light.position.set(p.x * M, (p.elevation + p.h) * M, p.z * M);
}

function removeEvening(scene: Scene): void {
  const e = evenings.get(scene);
  if (!e) return;
  scene.remove(e.group);
  for (const l of e.group.children) (l as PointLight).dispose?.();
  if (e.discs) {
    e.discs.removeFromParent();
    e.discs.geometry.dispose();
    (e.discs.material as MeshBasicNodeMaterial).dispose();
  }
  evenings.delete(scene);
}

function buildEvening(ctx: MoodContext): void {
  const { scene, plan, layout } = ctx;
  const group = new Group();
  group.name = 'evening-lights';
  const near = litRoomsNear(plan, ctx.poi, MAX_POINT_LIGHTS);
  const rooms = near.map((r) => ({ r, c: roomCentre(r) }));
  const y = (plan.ceiling - LIGHT_DROP) * M;
  for (const { r, c } of rooms) {
    const l = new PointLight(WARM, ROOM_LIGHT, LIGHT_RANGE, 2);
    l.name = `room-light:${r.id}`;
    l.userData.room = r.id;
    l.castShadow = false;
    l.position.set(c.x * M, y, c.z * M);
    group.add(l);
  }
  const lamps = lampPieces(rooms.length, layout);
  for (const p of lamps) {
    const l = new PointLight(WARM, LAMP_LIGHT, LIGHT_RANGE, 2);
    l.name = `lamp-light:${p.id}`;
    l.userData.pieceId = p.id;
    l.castShadow = false;
    placeLamp(l, p);
    group.add(l);
  }
  scene.add(group);

  // glowing discs under the ceiling: they follow the ceiling's visibility (Walk only)
  let discs: Mesh | null = null;
  const ceiling = scene.getObjectByName('ceiling');
  if (ceiling && rooms.length) {
    const geos = rooms.map(({ c }) => {
      const g = new CircleGeometry(DISC_R * M, 24);
      g.rotateX(Math.PI / 2); // facing down
      g.translate(c.x * M, (plan.ceiling - 2) * M, c.z * M);
      return g;
    });
    const g = mergeGeometries(geos);
    for (const q of geos) q.dispose();
    if (g) {
      discs = new Mesh(g, new MeshBasicNodeMaterial({ color: WARM.clone().multiplyScalar(3) }));
      discs.name = 'ceiling-lights';
      ceiling.add(discs);
    }
  }
  evenings.set(scene, { group, discs, lamps: lamps.map((p) => p.id), rooms: roomsKey(near) });
}

export function applyMood(m: Mood, ctx: MoodContext): void {
  removeEvening(ctx.scene);
  if (m === 'evening') buildEvening(ctx);
  setLightMood(m);
  setSky(ctx.scene, m);
  setGlow(m === 'evening');
  if (ctx.renderer) ctx.renderer.toneMappingExposure = EXPOSURE[m];
  if (typeof document !== 'undefined') document.documentElement.dataset.mood = m;
  ctx.requestRender();
}

/**
 * Keeps the lamps' lights on their pieces after a layout change. Moving a lamp only moves its
 * light; adding or removing one rebuilds the evening lights (a light count change recompiles
 * the shaders, so it is not done while a lamp is merely dragged).
 */
export function syncMoodPieces(m: Mood, ctx: MoodContext): void {
  if (m !== 'evening') return;
  const e = evenings.get(ctx.scene);
  const want = lampPieces(litRoomsNear(ctx.plan, ctx.poi, MAX_POINT_LIGHTS).length, ctx.layout);
  if (!e || want.length !== e.lamps.length || want.some((p, i) => p.id !== e.lamps[i])) {
    applyMood(m, ctx);
    return;
  }
  let moved = false;
  for (const p of want) {
    const l = e.group.getObjectByName(`lamp-light:${p.id}`);
    if (!l) continue;
    const before = l.position.clone();
    placeLamp(l, p);
    moved ||= !before.equals(l.position);
  }
  if (moved) ctx.requestRender();
}

/**
 * Moves the evening lights to the point of interest `ctx.poi`: rebuilds them only when the
 * set of rooms `litRoomsNear` gives has changed (a new flat), so moving about one flat costs
 * nothing but the check. By day it does nothing. True when it rebuilt.
 */
export function followPoi(m: Mood, ctx: MoodContext): boolean {
  if (m !== 'evening') return false;
  const e = evenings.get(ctx.scene);
  if (!e) return false;
  if (e.rooms === roomsKey(litRoomsNear(ctx.plan, ctx.poi, MAX_POINT_LIGHTS))) return false;
  removeEvening(ctx.scene);
  buildEvening(ctx);
  ctx.requestRender();
  return true;
}
