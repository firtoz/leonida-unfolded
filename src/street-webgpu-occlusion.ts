import type { Bounds } from "./native-spatial";
import { streetCameraClipDepths } from "./street-camera-projection";
import { streetNearPlane } from "./street-grid";
import { streetScreenBounds, type StreetStreamView } from "./street-priority";
import { streetWebgpuOcclusion as settings } from "./street-webgpu-constants";

const shader = /* wgsl */ `
@group(0) @binding(0) var depth: texture_depth_2d;
@group(0) @binding(1) var<storage, read_write> tiles: array<f32>;
var<workgroup> maxima: array<f32, ${settings.lanesPerGroup ** 2}>;

@compute @workgroup_size(${settings.lanesPerGroup}, ${settings.lanesPerGroup})
fn main(
  @builtin(workgroup_id) tile: vec3u,
  @builtin(local_invocation_id) lane: vec3u,
  @builtin(local_invocation_index) index: u32,
) {
  let dimensions = textureDimensions(depth);
  let start = tile.xy * ${settings.tilePixels}u;
  var value = 0.0;
  for (var y = lane.y; y < ${settings.tilePixels}u; y += ${settings.lanesPerGroup}u) {
    for (var x = lane.x; x < ${settings.tilePixels}u; x += ${settings.lanesPerGroup}u) {
      let at = start + vec2u(x, y);
      if (all(at < dimensions)) {
        value = max(value, textureLoad(depth, vec2i(at), 0));
      }
    }
  }
  maxima[index] = value;
  workgroupBarrier();
  for (var stride = ${settings.lanesPerGroup ** 2 / 2}u; stride > 0u; stride >>= 1u) {
    if (index < stride) { maxima[index] = max(maxima[index], maxima[index + stride]); }
    workgroupBarrier();
  }
  if (index == 0u) {
    let columns = (dimensions.x + ${settings.tilePixels - 1}u) / ${settings.tilePixels}u;
    tiles[tile.y * columns + tile.x] = maxima[0];
  }
}
`;

export type StreetDepthTiles = {
  width: number;
  height: number;
  columns: number;
  values: Float32Array;
};

function foregroundDepth(camera: StreetStreamView) {
  const { scale } = streetCameraClipDepths(camera);
  // Only near geometry can act as an occluder, so a skipped draw can
  // never be the depth that justified skipping another draw.
  return scale - streetNearPlane / settings.minimumObjectDepthMeters - settings.depthMargin;
}

export function hasStreetOccludingDepth(camera: StreetStreamView, tiles: StreetDepthTiles) {
  const limit = foregroundDepth(camera);
  return tiles.values.some((depth) => depth < limit);
}

export function streetOpaqueOccluder(camera: StreetStreamView, tiles: StreetDepthTiles) {
  const { width, height, columns, values } = tiles;
  const dx = Math.cos(camera.yaw) * Math.cos(camera.pitch);
  const dy = Math.sin(camera.yaw) * Math.cos(camera.pitch);
  const dz = Math.sin(camera.pitch);
  const { eye } = camera;
  const limit = foregroundDepth(camera);
  const tileAt = (position: number, limit: number) =>
    Math.floor(Math.min(limit - 1, Math.max(0, position)) / settings.tilePixels);

  return (bounds: Bounds) => {
    const nearest =
      (bounds[dx < 0 ? 3 : 0] - eye[0]) * dx +
      (bounds[dy < 0 ? 4 : 1] - eye[1]) * dy +
      (bounds[dz < 0 ? 5 : 2] - eye[2]) * dz;
    if (nearest < settings.minimumObjectDepthMeters) return false;
    const projection = streetScreenBounds(bounds, camera);
    if (!projection) return false;
    const [left, bottom, right, top] = projection;
    if (left >= 1 || right <= -1 || bottom >= 1 || top <= -1) return false;
    const x0 = tileAt(((left + 1) * width) / 2 - 1, width);
    const x1 = tileAt(((right + 1) * width) / 2 + 1, width);
    const y0 = tileAt(((1 - top) * height) / 2 - 1, height);
    const y1 = tileAt(((1 - bottom) * height) / 2 + 1, height);
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) if (!(values[y * columns + x] < limit)) return false;
    return true;
  };
}

export class StreetWebgpuOcclusion {
  private readonly pipeline: GPUComputePipeline;
  private pending = false;
  private nextSample = 0;

  constructor(private readonly device: GPUDevice) {
    this.pipeline = device.createComputePipeline({
      label: "Explore opaque depth tiles",
      layout: "auto",
      compute: { module: device.createShaderModule({ code: shader }), entryPoint: "main" },
    });
  }

  get available() {
    return !this.pending && performance.now() >= this.nextSample;
  }

  sample(
    encoder: GPUCommandEncoder,
    depth: GPUTexture,
    receive: (tiles: StreetDepthTiles) => void,
  ) {
    this.pending = true;
    this.nextSample = performance.now() + settings.sampleIntervalMilliseconds;
    const { device } = this;
    const { width, height } = depth;
    const columns = Math.ceil(width / settings.tilePixels);
    const rows = Math.ceil(height / settings.tilePixels);
    const size = columns * rows * Float32Array.BYTES_PER_ELEMENT;
    const output = device.createBuffer({
      size,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    const readback = device.createBuffer({
      size,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const group = device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: depth.createView({ aspect: "depth-only" }) },
        { binding: 1, resource: { buffer: output } },
      ],
    });
    const pass = encoder.beginComputePass();
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(columns, rows);
    pass.end();
    encoder.copyBufferToBuffer(output, 0, readback, 0, size);
    // The frame is submitted synchronously before the readback begins.
    queueMicrotask(() => {
      void readback
        .mapAsync(GPUMapMode.READ)
        .then(() => {
          receive({
            width,
            height,
            columns,
            values: new Float32Array(readback.getMappedRange()).slice(),
          });
        })
        .catch(() => {})
        .finally(() => {
          readback.destroy();
          output.destroy();
          this.pending = false;
        });
    });
  }
}
