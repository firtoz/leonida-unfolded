import type { StreetFrameOverlay } from "../world/street-world-frame-types";
import type { StreetWebgpuPreview } from "./street-webgpu-preview";
import type { GpuDiffuse } from "./street-webgpu-resources";
import { surfacesByKind } from "./street-webgpu-pipeline-types";

type Binding = {
  diffuse: GpuDiffuse;
  pipeline: GPURenderPipeline;
  group: GPUBindGroup;
  reference: number;
  mip: number;
  quality: number;
};
export type ExteriorDecalBindings = WeakMap<StreetFrameOverlay, Binding>;

// The queue already establishes blend order. Only combine adjacent triangles
// in the same index buffer with identical pipeline, texture and stencil state.
// An unavailable input returns control at that exact overlay for normal retry.
export function drawStaticDecals(
  preview: StreetWebgpuPreview,
  overlays: readonly StreetFrameOverlay[],
  start: number,
) {
  const pass = preview.staticSpanPass();
  const mesh = overlays[start].nativeMesh;
  if (!pass || !mesh || !preview.hasTextureInput(overlays[start].texture)) return 0;
  const geometry = preview.mesh(mesh, false);
  if (!geometry) return 0;
  const cached = (geometry.exteriorDecals ??= new WeakMap<StreetFrameOverlay, Binding>());
  const quality = preview.staticSpanQualityRevision;
  let mip: number | undefined;
  let end = start;
  while (end < overlays.length) {
    const overlay = overlays[end];
    const surface = overlay.staticDecal;
    if (!surface || overlay.nativeMesh !== mesh) break;
    const texture = overlay.texture;
    let binding = cached.get(overlay);
    const previous = binding?.diffuse;
    const diffuse =
      previous?.surfaceFrame === preview.frame &&
      !previous.retired &&
      preview.textureInputChangeFrame < preview.frame
        ? previous
        : preview.hasTextureInput(texture) && preview.textureForDraw(texture);
    if (!diffuse || diffuse.retired) break;
    if (preview.distanceQuality) mip ??= preview.textureFirstMip(mesh);
    if (
      !binding ||
      binding.diffuse !== diffuse ||
      binding.quality !== quality ||
      (mip !== undefined && binding.mip !== mip)
    ) {
      const pipeline = preview.surfacePipeline(
        preview.pipelines.get(surface),
        Boolean(overlay.singleSided || overlay.frontOnly),
        false,
      );
      if (!pipeline) break;
      mip ??= preview.textureFirstMip(mesh);
      const material = mip ? preview.colorMipMaterial(diffuse, mip) : diffuse;
      binding = {
        diffuse,
        group: material.group,
        reference: surfacesByKind[surface].reference,
        pipeline,
        mip,
        quality,
      };
      cached.set(overlay, binding);
    }
    diffuse.surfaceFrame = preview.frame;
    preview.bindInteriorClip(pass, 0);
    preview.bindDrawGeometry(pass, binding.pipeline, geometry);
    preview.bindDrawSurface(pass, binding.group, binding.reference);
    let count = overlay.count;
    end++;
    while (end < overlays.length && count % 3 === 0) {
      const next = overlays[end];
      if (
        next.staticDecal !== surface ||
        next.nativeMesh !== mesh ||
        next.texture !== texture ||
        next.first !== overlay.first + count ||
        next.singleSided !== overlay.singleSided ||
        next.frontOnly !== overlay.frontOnly
      )
        break;
      count += next.count;
      end++;
    }
    pass.drawIndexed(count, 1, overlay.first);
    if (preview.sceneDraws) preview.sceneDraws.meshes++;
    preview.ready = true;
  }
  return end - start;
}
