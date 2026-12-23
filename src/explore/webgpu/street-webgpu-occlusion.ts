import type { Bounds } from "../../map/native-spatial";
import { streetCameraClipDepths } from "../view/street-camera-projection.hot";
import {
  streetStreamingFocus,
  streetTexturePlanning,
} from "../streaming/street-streaming-constants";
import type { StreetChunk } from "../assets/street-mesh";
import { streetScreenProjector, type StreetStreamView } from "../streaming/street-priority";
import { sameStreetShadowContributionVolumes } from "../lighting/street-shadows";
import {
  streetWebgpuDepthClear,
  streetWebgpuDepthCompare,
  streetWebgpuOcclusion as settings,
  streetWebgpuVertexLayout,
} from "./street-webgpu-constants";

const { surfaceSamples } = streetStreamingFocus;
const shader = /* wgsl */ `
@group(0) @binding(0) var depth: texture_depth_2d;
@group(0) @binding(1) var<storage, read_write> tiles: array<f32>;
var<workgroup> maxima: array<f32, ${settings.lanesPerGroup ** 2}>;
fn focusDepth(index: u32, dimensions: vec2u) -> f32 {
  let offsets = array<vec2f, ${surfaceSamples.length}>(
    ${surfaceSamples.map(([x, y]) => `vec2f(${x},${y})`).join(", ")}
  );
  let pixel = vec2i(vec2f(dimensions) * (vec2f(0.5) + offsets[index] * vec2f(0.5, -0.5)));
  return 1.0 - textureLoad(depth, pixel, 0);
}

@compute @workgroup_size(${surfaceSamples.length})
fn focus(@builtin(local_invocation_index) index: u32) {
  tiles[index] = focusDepth(index, textureDimensions(depth));
}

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
        value = max(value, 1.0 - textureLoad(depth, vec2i(at), 0));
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
    if (all(tile.xy == vec2u(0))) {
      let rows = (dimensions.y + ${settings.tilePixels - 1}u) / ${settings.tilePixels}u;
      for (var i = 0u; i < ${surfaceSamples.length}u; i += 1u) {
        tiles[rows * columns + i] = focusDepth(i, dimensions);
      }
    }
  }
}
`;

export type StreetDepthTiles = {
  width: number;
  height: number;
  columns: number;
  values: Float32Array;
  solid?: Float32Array;
  focus?: Float32Array;
  retainSolid?: true;
  garageShell?: true;
  priorityShadowVolumes?: readonly (readonly (readonly number[])[])[];
  priorityWaveStrength?: number;
};

function foregroundDepth(
  camera: StreetStreamView,
  range: number = settings.minimumObjectDepthMeters,
) {
  const { scale, offset: nearPlane } = streetCameraClipDepths(camera);
  // Only near geometry can act as an occluder, so a skipped draw can
  // never be the depth that justified skipping another draw.
  return scale - nearPlane / range - settings.depthMargin;
}

export function hasStreetOccludingDepth(camera: StreetStreamView, tiles: StreetDepthTiles) {
  const limit = foregroundDepth(camera);
  const solidLimit = foregroundDepth(camera, settings.solidObjectDepthMeters);
  return (
    tiles.values.some((depth) => depth < limit) ||
    Boolean(tiles.solid?.some((depth) => depth < solidLimit))
  );
}

// A simplified solid draw can cover pixels where the actual opaque pass did not.
// Requiring both depths prevents that extra coverage from acting as an occluder.
export function streetConfirmedSolidDepth({ values, solid }: StreetDepthTiles) {
  if (!solid || solid.length !== values.length) return;
  return solid.map((depth, index) => {
    const farthest = Math.max(depth, values[index]);
    return Number.isFinite(farthest) && depth >= 0 && values[index] >= 0
      ? Math.min(farthest, 1)
      : 1;
  });
}

export function sameStreetOcclusionView(camera: StreetStreamView, view?: StreetStreamView) {
  return (
    !!view &&
    camera.eye.every((value, axis) => value === view.eye[axis]) &&
    camera.yaw === view.yaw &&
    camera.pitch === view.pitch &&
    (camera.roll ?? 0) === (view.roll ?? 0) &&
    camera.fov === view.fov &&
    camera.aspect === view.aspect &&
    camera.pixelHeight === view.pixelHeight &&
    camera.nearPlane === view.nearPlane &&
    camera.farPlane === view.farPlane
  );
}

type StreetStreamDepthProof = { camera: StreetStreamView; tiles: StreetDepthTiles };

export function sameStreetStreamingDepthProof(
  { camera, tiles }: StreetStreamDepthProof,
  previous: StreetStreamDepthProof,
) {
  const { solid, priorityShadowVolumes: shadows } = tiles;
  const { solid: priorSolid, priorityShadowVolumes: priorShadows } = previous.tiles;
  // Ranking reads confirmed solid depths and shadow volumes. Ordinary
  // admission gets the latest main depth even when ranking can be reused.
  return Boolean(
    tiles.retainSolid &&
    previous.tiles.retainSolid &&
    sameStreetOcclusionView(camera, previous.camera) &&
    tiles.width === previous.tiles.width &&
    tiles.height === previous.tiles.height &&
    tiles.columns === previous.tiles.columns &&
    tiles.priorityWaveStrength === previous.tiles.priorityWaveStrength &&
    solid &&
    priorSolid &&
    solid.length === priorSolid.length &&
    solid.every((depth, index) => depth === priorSolid[index]) &&
    sameStreetShadowContributionVolumes(shadows, priorShadows),
  );
}

export function streetConfirmedObjectOccluder(
  camera: StreetStreamView,
  tiles: StreetDepthTiles,
  solid?: Float32Array,
) {
  return solid && streetOpaqueOccluder(camera, { ...tiles, values: solid, solid });
}

export function streetHasStaticOcclusionBounds(mesh: Pick<StreetChunk, "appearance" | "roller">) {
  // Rollers move outside their rest bounds, and a mixed drawable can carry
  // animated water. Water checks its expanded bounds in the water pass.
  return !mesh.roller && !mesh.appearance?.spans.some((span) => span.water);
}

export function streetOcclusionLodParticipants<Chunk>({
  replacements,
  bridgeFallbacks,
  skylineChildren,
}: {
  replacements: ReadonlyMap<Chunk, readonly Chunk[]>;
  bridgeFallbacks: ReadonlyMap<Chunk, Chunk>;
  skylineChildren: ReadonlyMap<Chunk, readonly Chunk[]>;
}) {
  const participants = new Set<Chunk>();
  // A hidden detail mesh can still suppress another representation. Preserve
  // that selection walk and let the later span proof suppress its camera draws.
  for (const family of [replacements, skylineChildren]) {
    for (const [parent, children] of family) {
      participants.add(parent);
      for (const child of children) participants.add(child);
    }
  }
  for (const [detail, fallback] of bridgeFallbacks) {
    participants.add(detail);
    participants.add(fallback);
  }
  return participants;
}

export function streetOpaqueOccluder(
  camera: StreetStreamView,
  tiles: StreetDepthTiles,
  solidSpans = false,
) {
  const { width, height, columns, values, solid } = tiles;
  const dx = Math.cos(camera.yaw) * Math.cos(camera.pitch);
  const dy = Math.sin(camera.yaw) * Math.cos(camera.pitch);
  const dz = Math.sin(camera.pitch);
  const { eye } = camera;
  const { scale, offset: nearPlane } = streetCameraClipDepths(camera);
  const limit = foregroundDepth(camera);
  const solidLimit = foregroundDepth(camera, settings.solidObjectDepthMeters);
  const project = streetScreenProjector(camera);
  const tileAt = (position: number, limit: number) =>
    Math.floor(Math.min(limit - 1, Math.max(0, position)) / settings.tilePixels);

  return (bounds: Bounds) => {
    if (bounds[0] > bounds[3] || bounds[1] > bounds[4] || bounds[2] > bounds[5]) return false;
    const nearest =
      (bounds[dx < 0 ? 3 : 0] - eye[0]) * dx +
      (bounds[dy < 0 ? 4 : 1] - eye[1]) * dy +
      (bounds[dz < 0 ? 5 : 2] - eye[2]) * dz;
    if (
      !Number.isFinite(nearest) ||
      nearest < (solidSpans ? nearPlane : settings.minimumObjectDepthMeters)
    )
      return false;
    const projection = project(bounds);
    if (!projection?.every(Number.isFinite)) return false;
    const [left, bottom, right, top] = projection;
    if (left >= 1 || right <= -1 || bottom >= 1 || top <= -1) return false;
    const x0 = tileAt(((left + 1) * width) / 2 - 1, width);
    const x1 = tileAt(((right + 1) * width) / 2 + 1, width);
    const y0 = tileAt(((1 - top) * height) / 2 - 1, height);
    const y1 = tileAt(((1 - bottom) * height) / 2 + 1, height);
    const extended = solid && nearest >= settings.solidObjectDepthMeters;
    // For a static span, compare the nearest possible depth against a
    // proof made only from opaque geometry. The threshold accounts for
    // the span's actual depth instead of a fixed neighborhood radius.
    const spanLimit = scale - nearPlane / nearest - settings.depthMargin;
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const index = y * columns + x;
        if (solidSpans) {
          if (!solid || !(solid[index] < spanLimit)) return false;
        } else if (!(values[index] < limit) && !(extended && solid[index] < solidLimit)) {
          return false;
        }
      }
    return true;
  };
}

export class StreetWebgpuOcclusion {
  private pending = false;
  private nextSample = 0;
  private nextFocusSample = 0;

  private constructor(
    private readonly device: GPUDevice,
    readonly pipeline: GPUComputePipeline,
    private readonly focusPipeline: GPUComputePipeline,
  ) {}

  static async create(device: GPUDevice) {
    const module = device.createShaderModule({ code: shader });
    const compile = (label: string, entryPoint: string) =>
      device.createComputePipelineAsync({ label, layout: "auto", compute: { module, entryPoint } });
    const [tiles, focus] = await Promise.all([
      compile("Explore opaque depth tiles", "main"),
      compile("Explore material priority depth", "focus"),
    ]);
    return new StreetWebgpuOcclusion(device, tiles, focus);
  }

  // Solid and opaque depth share programs but have independent readbacks.
  independentSampler() {
    return new StreetWebgpuOcclusion(this.device, this.pipeline, this.focusPipeline);
  }

  get available() {
    return !this.pending && performance.now() >= this.nextSample;
  }

  get focusAvailable() {
    return !this.pending && performance.now() >= this.nextFocusSample;
  }

  sample(
    encoder: GPUCommandEncoder,
    depth: GPUTexture,
    receive: (tiles?: StreetDepthTiles) => void,
    focusOnly = false,
  ) {
    this.pending = true;
    const time = performance.now();
    this.nextFocusSample = time + streetTexturePlanning.regularMilliseconds;
    if (!focusOnly) this.nextSample = time + settings.sampleIntervalMilliseconds;
    const { device } = this;
    const pipeline = focusOnly ? this.focusPipeline : this.pipeline;
    const { width, height } = depth;
    const columns = focusOnly ? 0 : Math.ceil(width / settings.tilePixels);
    const rows = focusOnly ? 0 : Math.ceil(height / settings.tilePixels);
    const cells = columns * rows;
    const size = (cells + surfaceSamples.length) * Float32Array.BYTES_PER_ELEMENT;
    const output = device.createBuffer({
      size,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    const readback = device.createBuffer({
      size,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: depth.createView({ aspect: "depth-only" }) },
        { binding: 1, resource: { buffer: output } },
      ],
    });
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(columns || 1, rows || 1);
    pass.end();
    encoder.copyBufferToBuffer(output, 0, readback, 0, size);
    // The frame is submitted synchronously before the readback begins.
    queueMicrotask(() => {
      void readback
        .mapAsync(GPUMapMode.READ)
        .then(
          () => {
            const sampled = new Float32Array(readback.getMappedRange());
            return {
              width,
              height,
              columns,
              values: sampled.slice(0, cells),
              focus: sampled.slice(cells),
            };
          },
          () => undefined,
        )
        .then(receive)
        .catch(() => {})
        .finally(() => {
          readback.destroy();
          output.destroy();
          this.pending = false;
        });
    });
  }
}

export type StreetSolidDepthDraw = {
  owner: string;
  pipeline?: GPURenderPipeline;
  material?: GPUBindGroup;
  opaqueObjectDepth?: true;
  vertices: GPUBuffer;
  indices: GPUBuffer;
  format: GPUIndexFormat;
  first: number;
  count: number;
  singleSided: boolean;
};

function sameStreetSolidDepthDraw(sample: StreetSolidDepthDraw, draw: StreetSolidDepthDraw) {
  return (
    sample.owner === draw.owner &&
    sample.opaqueObjectDepth === draw.opaqueObjectDepth &&
    (sample.opaqueObjectDepth ||
      (sample.pipeline === draw.pipeline && sample.material === draw.material)) &&
    sample.vertices === draw.vertices &&
    sample.indices === draw.indices &&
    sample.format === draw.format &&
    sample.first === draw.first &&
    sample.count === draw.count &&
    sample.singleSided === draw.singleSided
  );
}

function groupStreetSolidDepthByIndices(draws: readonly StreetSolidDepthDraw[]) {
  const byIndices = new Map<GPUBuffer, StreetSolidDepthDraw[]>();
  for (const draw of draws) {
    const rows = byIndices.get(draw.indices);
    if (rows) rows.push(draw);
    else byIndices.set(draw.indices, [draw]);
  }
  return byIndices;
}

export function retainsStreetSolidDepth(
  original: readonly StreetSolidDepthDraw[],
  current: readonly StreetSolidDepthDraw[],
) {
  // Stable submission order needs no index. Streaming can insert other draws.
  if (
    original.every(
      (sample, index) => current[index] && sameStreetSolidDepthDraw(sample, current[index]),
    )
  )
    return true;
  const byIndices = groupStreetSolidDepthByIndices(current);
  return original.every((sample) =>
    byIndices.get(sample.indices)?.some((draw) => sameStreetSolidDepthDraw(sample, draw)),
  );
}

export function trackStreetSolidDepth(original: readonly StreetSolidDepthDraw[]) {
  let outstanding: ReturnType<typeof groupStreetSolidDepthByIndices> | undefined;
  let checked = 0;
  return (recorded: readonly StreetSolidDepthDraw[]) => {
    // The submission list only grows during the frame. Match stable
    // submissions directly and index them only if their order changes.
    if (!outstanding) {
      while (checked < recorded.length && checked < original.length) {
        if (!sameStreetSolidDepthDraw(original[checked], recorded[checked])) {
          outstanding = groupStreetSolidDepthByIndices(original);
          checked = 0;
          break;
        }
        checked++;
      }
      if (!outstanding) return checked === original.length;
    }
    while (checked < recorded.length && outstanding.size) {
      const draw = recorded[checked++];
      const candidates = outstanding.get(draw.indices);
      if (!candidates) continue;
      for (let index = candidates.length - 1; index >= 0; index--) {
        if (sameStreetSolidDepthDraw(candidates[index], draw)) candidates.splice(index, 1);
      }
      if (!candidates.length) outstanding.delete(draw.indices);
    }
    return outstanding.size === 0;
  };
}

export class StreetWebgpuSolidDepth {
  private readonly group: GPUBindGroup;
  private readonly pipelines: GPURenderPipeline[];
  private depth?: GPUTexture;

  constructor(
    private readonly device: GPUDevice,
    camera: GPUBuffer,
  ) {
    const cameraLayout = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "uniform" } }],
    });
    this.group = device.createBindGroup({
      layout: cameraLayout,
      entries: [{ binding: 0, resource: { buffer: camera } }],
    });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [cameraLayout] });
    const module = device.createShaderModule({
      code: `
        @group(0) @binding(0) var<uniform> camera: mat4x4f;
        @vertex fn main(@location(0) position: vec3f) -> @builtin(position) vec4f {
          return camera * vec4f(position, 1.0);
        }`,
    });
    this.pipelines = (["none", "back"] as const).map((cullMode) =>
      device.createRenderPipeline({
        label: "Explore static opaque occlusion depth",
        layout,
        vertex: {
          module,
          entryPoint: "main",
          buffers: [
            {
              arrayStride: streetWebgpuVertexLayout.strideBytes,
              attributes: [
                {
                  shaderLocation: 0,
                  offset: streetWebgpuVertexLayout.pointOffsetBytes,
                  format: "float32x3",
                },
              ],
            },
          ],
        },
        primitive: { cullMode },
        depthStencil: {
          format: "depth32float",
          depthWriteEnabled: true,
          depthCompare: streetWebgpuDepthCompare,
        },
      }),
    );
  }

  draw(
    encoder: GPUCommandEncoder,
    width: number,
    height: number,
    draws: readonly StreetSolidDepthDraw[],
  ) {
    if (this.depth?.width !== width || this.depth.height !== height) {
      this.depth?.destroy();
      this.depth = this.device.createTexture({
        size: [width, height],
        format: "depth32float",
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
    }
    const pass = encoder.beginRenderPass({
      label: "Explore static opaque occlusion depth",
      colorAttachments: [],
      depthStencilAttachment: {
        view: this.depth.createView(),
        depthClearValue: streetWebgpuDepthClear,
        depthLoadOp: "clear",
        depthStoreOp: "store",
      },
    });
    pass.setBindGroup(0, this.group);
    let pipeline: GPURenderPipeline | undefined;
    let vertices: GPUBuffer | undefined;
    let indices: GPUBuffer | undefined;
    for (const draw of draws) {
      const next = this.pipelines[Number(draw.singleSided)];
      if (pipeline !== next) pass.setPipeline((pipeline = next));
      if (vertices !== draw.vertices) pass.setVertexBuffer(0, (vertices = draw.vertices));
      if (indices !== draw.indices) pass.setIndexBuffer((indices = draw.indices), draw.format);
      pass.drawIndexed(draw.count, 1, draw.first);
    }
    pass.end();
    return this.depth;
  }

  dispose() {
    this.depth?.destroy();
  }
}
