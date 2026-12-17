/**
 * The drive car: a small stylised rounded car, procedural, 5 draw calls (body, cabin, wheels as
 * one instanced mesh, footprint fill, footprint outline). The car is built in a unit box
 * (x across, z forward, y up) and scaled to the body's W x D; the footprint shows the body's
 * true size underneath it. Plan mm in, scene metres out; rotation.y = -yaw.
 */
import {
  BufferGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  LineBasicNodeMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  PlaneGeometry,
} from 'three/webgpu';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { Body, Pose } from './sweep';

const M = 1 / 1000;
const ACCENT = '#e4572e';
/** The car sits a little inside the footprint so the outline stays visible. */
const INSET = 0.9;

export interface CarMesh {
  root: Group;
  setBody(b: Body): void;
  setPose(p: Pose): void;
  dispose(): void;
}

/** Visible height (mm): low and car-like, never taller than the body. */
export const carHeight = (b: Body) => Math.min(b.h, Math.max(80, 0.55 * Math.min(b.w, b.d)));

export function createCarMesh(): CarMesh {
  const root = new Group();
  root.name = 'drive-car';
  const car = new Group();
  const foot = new Group();
  root.add(foot, car);

  const paint = new MeshStandardNodeMaterial({ color: ACCENT, roughness: 0.45, metalness: 0.1 });
  const glass = new MeshStandardNodeMaterial({ color: '#27313d', roughness: 0.25, metalness: 0.2 });
  const tyre = new MeshStandardNodeMaterial({ color: '#1c1c1c', roughness: 0.9, metalness: 0 });

  const bodyGeo = new RoundedBoxGeometry(0.9, 0.45, 0.96, 2, 0.14);
  const body = new Mesh(bodyGeo, paint);
  body.position.set(0, 0.36, 0);
  const cabinGeo = new RoundedBoxGeometry(0.72, 0.36, 0.52, 2, 0.14);
  const cabin = new Mesh(cabinGeo, glass);
  cabin.position.set(0, 0.72, -0.06);

  const wheelGeo = new CylinderGeometry(0.16, 0.16, 0.12, 14);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheels = new InstancedMesh(wheelGeo, tyre, 4);
  const m = new Matrix4();
  [
    [-0.44, 0.3],
    [0.44, 0.3],
    [-0.44, -0.3],
    [0.44, -0.3],
  ].forEach(([x, z], i) => wheels.setMatrixAt(i, m.makeTranslation(x!, 0.16, z!)));
  for (const o of [body, cabin, wheels]) o.castShadow = true;
  car.add(body, cabin, wheels);

  const fillGeo = new PlaneGeometry(1, 1);
  fillGeo.rotateX(-Math.PI / 2);
  const fillMat = new MeshBasicNodeMaterial({ color: ACCENT, transparent: true, opacity: 0.18, depthWrite: false });
  const fill = new Mesh(fillGeo, fillMat);
  fill.position.y = 0.003;
  const lineGeo = new BufferGeometry();
  // four separate edges: WebGPURenderer does not draw LineLoop
  const corners = [-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5];
  const edges: number[] = [];
  for (let i = 0; i < 4; i++) edges.push(...corners.slice(i * 3, i * 3 + 3), ...corners.slice(((i + 1) % 4) * 3, ((i + 1) % 4) * 3 + 3));
  lineGeo.setAttribute('position', new Float32BufferAttribute(edges, 3));
  const lineMat = new LineBasicNodeMaterial({ color: ACCENT, transparent: true, opacity: 0.8, depthWrite: false });
  const line = new LineSegments(lineGeo, lineMat);
  line.position.y = 0.004;
  fill.renderOrder = line.renderOrder = 2;
  foot.add(fill, line);

  return {
    root,
    setBody(b) {
      car.scale.set(b.w * INSET * M, carHeight(b) * M, b.d * INSET * M);
      foot.scale.set(b.w * M, 1, b.d * M);
    },
    setPose(p) {
      root.position.set(p.x * M, 0, p.z * M);
      root.rotation.y = -(p.yaw * Math.PI) / 180;
    },
    dispose() {
      root.removeFromParent();
      for (const g of [bodyGeo, cabinGeo, wheelGeo, fillGeo, lineGeo]) g.dispose();
      for (const mt of [paint, glass, tyre, fillMat, lineMat]) mt.dispose();
      wheels.dispose();
    },
  };
}
