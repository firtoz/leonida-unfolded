import { streetWebgpuAtlasOriginFloats } from "./street-webgpu-constants";

export function submitStreetFrame(
  queue: GPUQueue,
  encoder: GPUCommandEncoder,
  uploads: GPUCommandEncoder | undefined,
  atlasOrigins: GPUBuffer | undefined,
  atlasData: Float32Array<ArrayBuffer>,
  atlasCount: number,
  timestampStart: GPUCommandBuffer | undefined,
) {
  const scene = encoder.finish();
  if (atlasCount)
    queue.writeBuffer(atlasOrigins!, 0, atlasData, 0, atlasCount * streetWebgpuAtlasOriginFloats);
  const work = uploads ? [uploads.finish(), scene] : [scene];
  if (timestampStart) work.unshift(timestampStart);
  queue.submit(work);
}
