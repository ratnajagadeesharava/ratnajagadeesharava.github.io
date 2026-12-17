/**
 * The sky dome behind the flat: a gradient from a ground haze below the horizon, through the
 * horizon, to the zenith, drawn by the renderer's own background sphere (scene.backgroundNode).
 * The colours are uniforms, so a mood switch rebuilds nothing.
 */
import { Color, type Scene, type UniformNode } from 'three/webgpu';
import { clamp, mix, normalWorldGeometry, pow, smoothstep, uniform } from 'three/tsl';

export type SkyMood = 'day' | 'evening';

/** Zenith, horizon and below-horizon colours per mood. */
const SKIES: Record<SkyMood, { zenith: string; horizon: string; ground: string }> = {
  day: { zenith: '#7fa9dc', horizon: '#eef2f2', ground: '#d8d2c6' },
  evening: { zenith: '#1a2140', horizon: '#e0895a', ground: '#2b2530' },
};

type C = UniformNode<'color', Color>;
const skies = new WeakMap<Scene, { zenith: C; horizon: C; ground: C }>();

/** Shows the dome (once per scene) in the given mood's colours. */
export function setSky(scene: Scene, mood: SkyMood): void {
  let u = skies.get(scene);
  if (!u) {
    u = {
      zenith: uniform(new Color()) as C,
      horizon: uniform(new Color()) as C,
      ground: uniform(new Color()) as C,
    };
    const y = normalWorldGeometry.y;
    const up = mix(u.horizon, u.zenith, pow(clamp(y, 0, 1), 0.55));
    scene.backgroundNode = mix(up, u.ground, smoothstep(0, 0.12, y.negate()));
    skies.set(scene, u);
  }
  const s = SKIES[mood];
  u.zenith.value.set(s.zenith);
  u.horizon.value.set(s.horizon);
  u.ground.value.set(s.ground);
}
