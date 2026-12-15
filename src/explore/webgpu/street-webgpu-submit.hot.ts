import type { StreetBufferUpdates } from "./street-webgpu-buffer-updates.hot";
import { streetWebgpuAtlasOriginFloats } from "./street-webgpu-constants";

export function submitStreetFrame(
  queue: GPUQueue,
  encoder: GPUCommandEncoder,
  uploads: GPUCommandEncoder | undefined,
  atlasUpdates: StreetBufferUpdates,
  atlasOrigins: GPUBuffer | undefined,
  atlasData: Float32Array<ArrayBuffer>,
  atlasCount: number,
  timestampStart: GPUCommandBuffer | undefined,
) {
  const scene = encoder.finish();
  if (atlasCount)
    atlasUpdates.write(queue, atlasOrigins!, atlasData, atlasCount * streetWebgpuAtlasOriginFloats);
  const work = uploads ? [uploads.finish(), scene] : [scene];
  if (timestampStart) work.unshift(timestampStart);
  queue.submit(work);
}
