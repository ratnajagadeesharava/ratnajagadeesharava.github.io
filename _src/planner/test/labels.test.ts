import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three/webgpu';
import { placeLabel } from '../src/render/overlays';

/** A camera at the origin looking down -z. */
function camera(): PerspectiveCamera {
  const cam = new PerspectiveCamera(60, 1, 0.05, 200);
  cam.updateMatrixWorld();
  return cam;
}
const label = () => ({ hidden: false, style: { transform: '' } }) as unknown as HTMLElement;

describe('screen labels over 3D points', () => {
  it('a point in front is shown at its screen position', () => {
    const el = label();
    placeLabel(el, new Vector3(0, 0, -5), camera(), 800, 600);
    expect(el.hidden).toBe(false);
    expect(el.style.transform).toBe('translate(400px, 300px) translate(-50%, -50%)');
  });

  it('a point behind the camera is hidden (it would otherwise mirror onto the screen)', () => {
    const el = label();
    placeLabel(el, new Vector3(0.2, 0, 5), camera(), 800, 600);
    expect(el.hidden).toBe(true);
  });
});
