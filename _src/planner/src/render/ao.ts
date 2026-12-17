/**
 * Ambient occlusion (lazy chunk, high tier only): a TSL GTAO node through a RenderPipeline.
 *
 * three 0.187 renamed PostProcessing to RenderPipeline (PostProcessing still exists as a
 * deprecated wrapper that warns), so this uses RenderPipeline. One scene pass writes colour and
 * packed view normals (MRT); GTAO runs at half resolution from its depth and normals, is
 * denoised, and darkens the colour. It only runs when the viewer draws a frame, so rendering
 * on demand is unchanged: an idle view draws nothing.
 */
import { type Node, PerspectiveCamera, RenderPipeline, UnsignedByteType, type Camera, type Scene, type WebGPURenderer } from 'three/webgpu';
import { float, mix, mrt, normalView, output, packNormalToRGB, pass, sample, unpackRGBToNormal, vec4 } from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { denoise } from 'three/addons/tsl/display/DenoiseNode.js';

/** World-space AO radius (metres): about a hand's width, right for furniture against walls. */
const RADIUS = 0.35;
/** How much of the occlusion is applied (1 = all). */
const STRENGTH = 0.85;

export interface AO {
  /** Draws the frame with AO; false when this camera is not handled (the caller draws plainly). */
  render(cam: Camera): boolean;
}

export function createAO(renderer: WebGPURenderer, scene: Scene): AO {
  const pipelines = new WeakMap<Camera, RenderPipeline>();

  const build = (cam: PerspectiveCamera): RenderPipeline => {
    const scenePass = pass(scene, cam);
    scenePass.setMRT(mrt({ output, normal: packNormalToRGB(normalView) }));
    const color = scenePass.getTextureNode('output');
    const depth = scenePass.getTextureNode('depth');
    const packed = scenePass.getTextureNode('normal');
    // 8-bit normals: a quarter of the bandwidth of the default half-float target
    packed.value.type = UnsignedByteType;
    const normal = sample((uv) => unpackRGBToNormal(packed.sample(uv)));

    const gtao = ao(depth, normal, cam);
    gtao.resolutionScale = 0.5;
    gtao.radius.value = RADIUS;
    const occlusion = denoise(gtao.getTextureNode(), depth, normal, cam);
    // DenoiseNode's typings miss the swizzles every Node has at runtime
    const shade = mix(float(1), (occlusion as unknown as Node<'vec4'>).r, STRENGTH);

    const pipeline = new RenderPipeline(renderer);
    pipeline.outputNode = vec4(color.rgb.mul(shade), color.a);
    return pipeline;
  };

  return {
    render(cam) {
      if (!(cam instanceof PerspectiveCamera)) return false;
      let p = pipelines.get(cam);
      if (!p) {
        p = build(cam);
        pipelines.set(cam, p);
      }
      p.render();
      return true;
    },
  };
}
