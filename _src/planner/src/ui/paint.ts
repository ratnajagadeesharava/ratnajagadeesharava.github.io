/**
 * Paint and Floors: wall picking and highlighting, wall and ceiling colours, recent colours,
 * and each room's floor finish and tint. Every change goes through the store; the shell
 * follows the store (syncShell), so undo and redo repaint too.
 */
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Mesh,
  MeshBasicNodeMaterial,
  Raycaster,
  Vector2,
} from 'three/webgpu';
import { wallFaces, type WallFace } from '../plan/derive';
import type { FloorFinish, Plan, RoomId } from '../plan/types';
import { DEFAULT_CEILING, DEFAULT_WALL, FLOOR_TINT } from '../layout/defaults';
import type { Layout } from '../layout/types';
import type { Store } from '../layout/store';
import type { Viewer } from '../render/renderer';
import type { Shell } from '../render/shell';
import type { Furniture } from '../render/furniture';
import type { Measure } from '../interact/measure';
import { WALK_PICK, type WalkPickDetail } from '../views/views';
import { el, uid } from './dom';
import { groupRoomsByFlat } from './rooms';

export const RECENT_MAX = 8;
const RECENT_KEY = 'planner.recentColours';
const CLICK_PX = 4;
/** The highlight floats this far off the face (m), along its normal. */
const HIGHLIGHT_OFFSET = 0.002;
const HIGHLIGHT = '#6366f1';
const FINISHES: FloorFinish[] = ['tile', 'wood', 'marble', 'cement'];
const HEX = /^#[0-9a-f]{6}$/;

// ---- pure helpers -----------------------------------------------------------

/** Puts hex first in the list, without duplicates, keeping at most `max`. */
export function pushRecent(list: readonly string[], hex: string, max = RECENT_MAX): string[] {
  const h = hex.toLowerCase();
  if (!HEX.test(h)) return [...list];
  return [h, ...list.filter((c) => c !== h)].slice(0, max);
}

/** Ids of every face that looks into the room. */
export function facesInRoom(faces: readonly WallFace[], room: RoomId): string[] {
  return faces.filter((f) => f.room === room).map((f) => f.id);
}

/** The wall faces, ceiling and floors that differ between two layouts. */
export function shellChanges(prev: Layout, next: Layout): { walls: string[]; ceiling: boolean; floors: RoomId[] } {
  const walls = new Set<string>();
  if (prev.wallColors !== next.wallColors) {
    for (const id of Object.keys(next.wallColors)) if (prev.wallColors[id] !== next.wallColors[id]) walls.add(id);
    for (const id of Object.keys(prev.wallColors)) if (!(id in next.wallColors)) walls.add(id);
  }
  const floors: RoomId[] = [];
  if (prev.floors !== next.floors) {
    const ids = new Set([...Object.keys(prev.floors), ...Object.keys(next.floors)] as RoomId[]);
    for (const id of ids) {
      const a = prev.floors[id];
      const b = next.floors[id];
      if (a?.finish !== b?.finish || a?.tint !== b?.tint) floors.push(id);
    }
  }
  return { walls: [...walls], ceiling: prev.ceilingColor !== next.ceilingColor, floors };
}

/** Pushes the layout's colours and floors that changed into the shell. */
export function syncShell(shell: Shell, plan: Plan, prev: Layout, next: Layout, ceilingVisible: boolean): void {
  const c = shellChanges(prev, next);
  for (const id of c.walls) shell.setWallColor(id, next.wallColors[id] ?? DEFAULT_WALL);
  if (c.ceiling) shell.setCeiling(next.ceilingColor, ceilingVisible);
  for (const id of c.floors) {
    const room = plan.rooms.find((r) => r.id === id);
    if (!room) continue;
    const f = next.floors[id] ?? { finish: room.floor, tint: FLOOR_TINT[room.floor] };
    shell.setFloor(id, f.finish, f.tint);
  }
}

function loadRecent(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((c): c is string => typeof c === 'string' && HEX.test(c)).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

function saveRecent(list: string[]): void {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    // private mode: recent colours just are not kept
  }
}

// ---- wall picking -------------------------------------------------------------

export interface WallPicker {
  selected(): string | null;
  select(faceId: string | null): void;
  onSelect(fn: (faceId: string | null) => void): () => void;
}

/**
 * A click (not a drag) on a wall face in Orbit selects it; a click on a piece is left to the
 * pointer. In Walk the input layer sends WALK_PICK events instead: the centre dot while the
 * mouse is captured, or a tap's point on touch. The selected face gets a translucent accent overlay; its stored colour
 * is untouched.
 */
export function attachWallPicker(viewer: Viewer, shell: Shell, furniture: Furniture, measure: Measure): WallPicker {
  const canvas = viewer.dom;
  const raycaster = new Raycaster();
  const ndc = new Vector2();
  const subs = new Set<(id: string | null) => void>();
  let selected: string | null = null;
  let down: { id: number; x: number; y: number } | null = null;

  const mat = new MeshBasicNodeMaterial({ color: HIGHLIGHT, transparent: true, opacity: 0.38, depthWrite: false, side: DoubleSide });
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -1;
  mat.polygonOffsetUnits = -1;
  const highlight = new Mesh(new BufferGeometry(), mat);
  highlight.name = 'wall-highlight';
  highlight.renderOrder = 3;
  highlight.visible = false;
  viewer.scene.add(highlight);

  /** A copy of the face's triangles, nudged off the wall along their normals. */
  function highlightFace(id: string | null): void {
    highlight.geometry.dispose();
    highlight.geometry = new BufferGeometry();
    highlight.visible = false;
    if (id) {
      const src = shell.walls.geometry;
      const p = src.getAttribute('position');
      const n = src.getAttribute('normal');
      const out: number[] = [];
      const tris = p.count / 3;
      for (let t = 0; t < tris; t++) {
        if (shell.faceOfTriangle(t) !== id) continue;
        for (let k = t * 3; k < t * 3 + 3; k++) {
          out.push(
            p.getX(k) + n.getX(k) * HIGHLIGHT_OFFSET,
            p.getY(k) + n.getY(k) * HIGHLIGHT_OFFSET,
            p.getZ(k) + n.getZ(k) * HIGHLIGHT_OFFSET,
          );
        }
      }
      if (out.length) {
        highlight.geometry.setAttribute('position', new BufferAttribute(new Float32Array(out), 3));
        highlight.geometry.computeBoundingSphere();
        highlight.visible = true;
      }
    }
    viewer.requestRender();
  }

  function select(id: string | null): void {
    if (id === selected) return;
    selected = id;
    highlightFace(id);
    subs.forEach((f) => f(id));
  }

  canvas.addEventListener('pointerdown', (ev) => {
    down = ev.button === 0 && ev.isPrimary ? { id: ev.pointerId, x: ev.clientX, y: ev.clientY } : null;
  });
  canvas.addEventListener('pointerup', (ev) => {
    const d = down;
    down = null;
    if (!d || ev.pointerId !== d.id || Math.hypot(ev.clientX - d.x, ev.clientY - d.y) >= CLICK_PX) return;
    if (viewer.view() !== 'orbit' || measure.active()) return;
    pickAt(ev.clientX, ev.clientY);
  });

  // Walk's input layer covers the canvas and sends its clicks and taps here
  (canvas.parentElement ?? canvas).addEventListener(WALK_PICK, (ev) => {
    // a door leaf under the dot took this pick (render/doors.ts attachWalkDoorPick)
    if (viewer.view() !== 'walk' || ev.defaultPrevented) return;
    const at = (ev as CustomEvent<WalkPickDetail>).detail;
    const rect = canvas.getBoundingClientRect();
    pickAt(at?.clientX ?? rect.left + rect.width / 2, at?.clientY ?? rect.top + rect.height / 2);
  });

  /** Selects the wall face under a client point (a piece in the way picks nothing). */
  function pickAt(clientX: number, clientY: number): void {
    if (furniture.pickPiece({ clientX, clientY })) return;
    const rect = canvas.getBoundingClientRect();
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, viewer.camera());
    const hit = raycaster.intersectObject(shell.walls, false)[0];
    const face = hit?.faceIndex !== undefined && hit.faceIndex !== null ? shell.faceOfTriangle(hit.faceIndex) : null;
    select(face);
  }

  return {
    selected: () => selected,
    select,
    onSelect(fn) {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
  };
}

// ---- Paint section --------------------------------------------------------------

export function mountPaint(
  root: HTMLElement,
  ctx: { store: Store; plan: Plan; picker: WallPicker },
): { update(): void } {
  const { store, plan, picker } = ctx;
  const faces = wallFaces(plan);
  const faceById = new Map(faces.map((f) => [f.id, f]));
  const roomName = (id: RoomId | null) => (id ? (plan.rooms.find((r) => r.id === id)?.name ?? id) : 'Outside');
  let recent = loadRecent();
  let previewing = false;

  const status = el('p', { class: 'muted' });
  const wallId = uid('paint-wall');
  const wall = el('input', { id: wallId, type: 'color', value: DEFAULT_WALL });
  const applyRoom = el('button', { type: 'button', class: 'btn' }, ['Apply to whole room']);
  const reset = el('button', { type: 'button', class: 'btn', title: 'Every wall and the ceiling back to their default colours' }, ['Reset']);
  const recentRow = el('div', { class: 'swatches', role: 'list', 'aria-label': 'Recent colours' });
  const ceilId = uid('paint-ceil');
  const ceiling = el('input', { id: ceilId, type: 'color', value: store.get().ceilingColor });

  const setWalls = (ids: string[], hex: string, history: boolean) => {
    const l = store.get();
    store.set({ ...l, wallColors: { ...l.wallColors, ...Object.fromEntries(ids.map((id) => [id, hex])) } }, { history });
  };
  const remember = (hex: string) => {
    recent = pushRecent(recent, hex);
    saveRecent(recent);
    renderRecent();
  };

  wall.addEventListener('input', () => {
    const id = picker.selected();
    if (!id) return;
    previewing = true;
    setWalls([id], wall.value, false);
  });
  wall.addEventListener('change', () => {
    const id = picker.selected();
    if (!id) return;
    if (previewing || store.get().wallColors[id] !== wall.value) setWalls([id], wall.value, true);
    previewing = false;
    remember(wall.value);
  });
  applyRoom.addEventListener('click', () => {
    const f = faceById.get(picker.selected() ?? '');
    if (!f?.room) return;
    setWalls(facesInRoom(faces, f.room), wall.value, true);
    remember(wall.value);
  });
  reset.addEventListener('click', () => {
    const l = store.get();
    const wallColors = Object.fromEntries(Object.keys(l.wallColors).map((id) => [id, DEFAULT_WALL]));
    for (const f of faces) wallColors[f.id] = DEFAULT_WALL;
    store.set({ ...l, wallColors, ceilingColor: DEFAULT_CEILING });
  });

  let ceilPreview = false;
  ceiling.addEventListener('input', () => {
    ceilPreview = true;
    store.set({ ...store.get(), ceilingColor: ceiling.value }, { history: false });
  });
  ceiling.addEventListener('change', () => {
    if (ceilPreview || store.get().ceilingColor !== ceiling.value) store.set({ ...store.get(), ceilingColor: ceiling.value });
    ceilPreview = false;
    remember(ceiling.value);
  });

  function renderRecent(): void {
    recentRow.replaceChildren(
      ...recent.map((hex) =>
        el('button', {
          type: 'button',
          class: 'swatch-btn',
          role: 'listitem',
          title: hex,
          'aria-label': `Use ${hex}`,
          style: `background:${hex}`,
          onclick: () => {
            wall.value = hex;
            const id = picker.selected();
            if (id) setWalls([id], hex, true);
            remember(hex);
          },
        }),
      ),
    );
    if (!recent.length) recentRow.append(el('small', { class: 'muted' }, ['Colours you use show here.']));
  }

  root.append(
    status,
    el('div', { class: 'row2' }, [
      el('div', { class: 'field' }, [el('label', { for: wallId }, ['Wall colour']), wall]),
      el('div', { class: 'field' }, [el('label', { for: ceilId }, ['Ceiling colour']), ceiling]),
    ]),
    el('div', { class: 'actions' }, [applyRoom, reset]),
    el('div', { class: 'field' }, [el('span', { class: 'label' }, ['Recent']), recentRow]),
  );
  renderRecent();

  function update(): void {
    const id = picker.selected();
    const f = id ? faceById.get(id) : undefined;
    status.textContent = f ? `${roomName(f.room)} wall selected` : 'Click a wall in Orbit or Walk view to paint it (in Walk, aim the centre dot, or tap the wall on touch).';
    status.classList.toggle('muted', !f);
    wall.disabled = !f;
    applyRoom.disabled = !f?.room;
    applyRoom.textContent = f?.room ? `Apply to whole ${roomName(f.room)}` : 'Apply to whole room';
    if (f) wall.value = store.get().wallColors[f.id] ?? DEFAULT_WALL;
    ceiling.value = store.get().ceilingColor;
  }
  update();
  return { update };
}

// ---- Floors section ---------------------------------------------------------------

export function mountFloors(root: HTMLElement, ctx: { store: Store; plan: Plan }): { update(): void } {
  const { store, plan } = ctx;
  const rows = plan.rooms.map((r) => {
    const selId = uid(`floor-${r.id}`);
    const finish = el(
      'select',
      { id: selId, 'aria-label': `${r.name} floor finish` },
      FINISHES.map((f) => el('option', { value: f }, [f[0]!.toUpperCase() + f.slice(1)])),
    );
    const tint = el('input', { type: 'color', 'aria-label': `${r.name} floor tint` });
    const cur = () => store.get().floors[r.id] ?? { finish: r.floor, tint: FLOOR_TINT[r.floor] };
    const put = (v: { finish: FloorFinish; tint: string }, history: boolean) =>
      store.set({ ...store.get(), floors: { ...store.get().floors, [r.id]: v } }, { history });
    finish.addEventListener('change', () => {
      const f = finish.value as FloorFinish;
      // a new finish starts from its own natural tint
      put({ finish: f, tint: FLOOR_TINT[f] }, true);
    });
    let preview = false;
    tint.addEventListener('input', () => {
      preview = true;
      put({ ...cur(), tint: tint.value }, false);
    });
    tint.addEventListener('change', () => {
      if (preview || cur().tint !== tint.value) put({ ...cur(), tint: tint.value }, true);
      preview = false;
    });
    const row = el('div', { class: 'floor-row' }, [el('label', { for: selId }, [r.name]), finish, tint]);
    return { r, row, finish, tint, cur };
  });
  // one collapsible group per flat, the owner's open
  const rowOf = new Map(rows.map((x) => [x.r.id, x.row]));
  for (const g of groupRoomsByFlat(plan)) {
    root.append(
      el('details', { class: 'room-group', open: g.title.endsWith('(yours)') }, [
        el('summary', {}, [g.title]),
        el('div', { class: 'floor-group' }, g.rooms.flatMap((r) => rowOf.get(r.id) ?? [])),
      ]),
    );
  }

  function update(): void {
    for (const row of rows) {
      const v = row.cur();
      row.finish.value = v.finish;
      row.tint.value = v.tint;
    }
  }
  update();
  return { update };
}
