import type { Bounds } from "../../map/native-spatial";
import { streetWebgpuProjection } from "../view/street-camera-projection.hot";
import { streetProjection } from "../view/street-destination";
import { streetFarPlane, streetNearPlane } from "../world/street-grid";
import {
  streetAffineInstanceLayout,
  streetRigidInstanceLayout,
} from "../world/street-instance-layout";
import type { StreetLighting } from "../lighting/street-lighting";
import type { StreetChunk } from "../assets/street-mesh";
import type { StreetStreamView } from "../streaming/street-priority";
import { streetWebgpuFoliageRays as rays } from "./street-webgpu-foliage-ray-constants";

export const streetWebgpuFoliageDirectShader = `
@group(0) @binding(${rays.materialMaskBinding}) var foliageRayMask: texture_2d<f32>;
fn depthMatchedFoliageRay(texel: vec2i, depth: f32, sky: bool) -> f32 {
  let ray = textureLoad(foliageRayMask, texel, 0);
  let encodedDepth = dot(round(ray.ba * 255.0), vec2f(1.0, 256.0));
  let receiverDepth = encodedDepth * (${rays.receiverFadeEndMeters}.0 / ${rays.packedDepthMax}.0);
  let tolerance = ${rays.receiverDepthToleranceMeters} + ${rays.receiverDepthToleranceScale} * depth;
  let compatible = 1.0 - smoothstep(tolerance, 2.0 * tolerance, abs(receiverDepth - depth));
  return select(ray.g,ray.r,sky) * compatible;
}
fn foliageRayObscurance(pixel: vec4f, viewport: vec2f, sky: bool) -> f32 {
  let dimensions = vec2i(textureDimensions(foliageRayMask));
  let at = pixel.xy / viewport * vec2f(dimensions) - .5;
  let start = vec2i(floor(at));
  let fraction = fract(at);
  let lo = clamp(start, vec2i(0), dimensions - 1);
  let hi = clamp(start + 1, vec2i(0), dimensions - 1);
  let depth = 1.0 / pixel.w;
  let top = mix(depthMatchedFoliageRay(lo, depth, sky),
    depthMatchedFoliageRay(vec2i(hi.x, lo.y), depth, sky), fraction.x);
  let bottom = mix(depthMatchedFoliageRay(vec2i(lo.x, hi.y), depth, sky),
    depthMatchedFoliageRay(hi, depth, sky), fraction.x);
  return mix(top, bottom, fraction.y);
}
`;

const shader = `
struct Params {
  eye: vec4f,
  right: vec4f,
  up: vec4f,
  forward: vec4f,
  viewport: vec4f,
  sun: vec4f,
  control: vec4f,
}
struct Node {
  minimum: vec3f,
  escape: f32,
  maximum: vec3f,
  opacity: f32,
}
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var depth: texture_depth_2d;
@group(0) @binding(2) var<storage, read> nodes: array<Node>;
@group(0) @binding(3) var output: texture_storage_2d<${rays.format}, write>;
@group(0) @binding(4) var inputMask: texture_2d<f32>;
@group(0) @binding(5) var linearSampler: sampler;

fn world(pixel: vec2i) -> vec3f {
  let size = vec2i(params.viewport.xy);
  let coord = clamp(pixel, vec2i(0), size - 1);
  let reversed = textureLoad(depth, coord, 0);
  let z = params.eye.w / (reversed + params.sun.w * params.eye.w);
  let uv = (vec2f(coord) + .5) / vec2f(size) * 2.0 - 1.0;
  return params.eye.xyz + z * (params.forward.xyz +
    params.right.xyz * (uv.x * params.right.w) - params.up.xyz * (uv.y * params.up.w));
}

fn visibility(origin: vec3f, ray: vec3f, reach: f32, sunlight: bool) -> f32 {
  let safe = select(ray, sign(ray + vec3f(1e-7)) * 1e-6, abs(ray) < vec3f(1e-6));
  let inverse = 1.0 / safe;
  var light = 1.0;
  var index = 0u;
  for (var step = 0u; step < ${rays.maximumVisitsPerRay}u && index < u32(params.control.x); step++) {
    let node = nodes[index];
    let a = (node.minimum - origin) * inverse;
    let b = (node.maximum - origin) * inverse;
    let lo = min(a, b);
    let hi = max(a, b);
    let near = max(max(lo.x, lo.y), max(lo.z, 0.0));
    let far = min(min(hi.x, hi.y), min(hi.z, reach));
    if (near <= far) {
      if (node.opacity > 0.0 && (node.opacity >= ${rays.grassSunlightCutoff} || !sunlight)) {
        let center = .5 * (node.minimum + node.maximum);
        let radius = max(.5 * (node.maximum - node.minimum), vec3f(.025));
        let offset = (origin - center) / radius;
        let direction = ray / radius;
        let lengthSquared = dot(direction, direction);
        let t = -dot(offset, direction) / lengthSquared;
        let nearest = offset + t * direction;
        let intersection = 1.0 - dot(nearest, nearest);
        if (intersection > 0.0) {
          let span = sqrt(intersection / lengthSquared);
          let entry = max(t - span, 0.0);
          let exit = min(t + span, reach);
          if (exit > entry) {
            let density = node.opacity * smoothstep(0.0, select(${rays.grassEdgeSoftness},${rays.shrubEdgeSoftness},node.opacity>=${rays.grassSunlightCutoff}), intersection);
            let distanceWeight = 1.0 - smoothstep(reach * .35, reach, entry);
            light *= 1.0 - density * distanceWeight;
          }
        }
        if (light < .08) {break;}
      }
      index++;
    } else {
      index = u32(node.escape);
    }
  }
  return light;
}
@compute @workgroup_size(${rays.workgroupSize},${rays.workgroupSize})
fn trace(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(params.viewport.zw))) {return;}
  let pixel = vec2i((vec2f(id.xy) + .5) * params.viewport.xy / params.viewport.zw);
  var ao = 0.0;
  var direct = 0.0;
  let pos = world(pixel);
  let distance = dot(pos - params.eye.xyz, params.forward.xyz);
  if (distance < ${rays.receiverFadeEndMeters}.0) {
    let left = world(pixel - vec2i(1,0)) - pos;
    let right = world(pixel + vec2i(1,0)) - pos;
    let top = world(pixel - vec2i(0,1)) - pos;
    let bottom = world(pixel + vec2i(0,1)) - pos;
    let x = select(right, -left, abs(dot(left, params.forward.xyz)) < abs(dot(right, params.forward.xyz)));
    let y = select(bottom, -top, abs(dot(top, params.forward.xyz)) < abs(dot(bottom, params.forward.xyz)));
    let n = normalize(cross(y, x));
    let weight = smoothstep(.58, .88, n.z) * (1.0 - smoothstep(${rays.receiverFadeStartMeters}.0, ${rays.receiverFadeEndMeters}.0, distance));
    if (weight > .001 && distance > .05) {
      let origin = pos + n * ${rays.receiverOffsetMeters};
      if (params.control.z == 0.0 || params.control.w != 0.0) {
        ao = 1.0 - .25 * (
          visibility(origin, vec3f(.66,.00,.75127), ${rays.ambientReachMeters}, false) +
          visibility(origin, vec3f(-.66,.00,.75127), ${rays.ambientReachMeters}, false) +
          visibility(origin, vec3f(.00,.66,.75127), ${rays.ambientReachMeters}, false) +
          visibility(origin, vec3f(.00,-.66,.75127), ${rays.ambientReachMeters}, false));
      }
      if (params.sun.z > .08 && params.control.w == 0.0) {
        direct = 1.0 - visibility(origin, params.sun.xyz, ${rays.sunlightReachMeters}.0, true);
      }
      ao *= weight * params.control.y;
      direct *= weight * params.control.y;
    }
  }
  let packedDepth = u32(round(clamp(distance/${rays.receiverFadeEndMeters}.0,0.0,1.0)*${rays.packedDepthMax}.0));
  let depthBytes = vec2f(f32(packedDepth & 255u),f32(packedDepth >> 8u))/255.0;
  textureStore(output, vec2i(id.xy), vec4f(ao, direct, depthBytes));
}
@vertex
fn triangle(@builtin(vertex_index) id: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((id << 1u) & 2u), f32(id & 2u))*2.0-1.0, 0.0, 1.0);
}
@fragment
fn composite(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let uv = pixel.xy / params.viewport.xy;
  let m = textureSampleLevel(inputMask, linearSampler, uv, 0.0).rg;
  return vec4f(0.0,0.0,0.0,1.0-(1.0-m.x*${rays.ambientStrength})*(1.0-m.y*${rays.sunlightStrength}));
}
`;

type Vector = [number, number, number];
export type StreetFoliageRaySource = { mesh: StreetChunk; bounds: Bounds };
type Proxy = {
  minimum: Vector;
  maximum: Vector;
  center: Vector;
  height: number;
  distance: number;
  opacity: number;
};

const axes = [0, 1, 2] as const;
const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vec = (value: (axis: (typeof axes)[number]) => number): Vector => [
  value(0),
  value(1),
  value(2),
];
const rotate = (p: Vector, x: number, y: number, z: number, w: number): Vector => {
  const a = 2 * (y * p[2] - z * p[1]);
  const b = 2 * (z * p[0] - x * p[2]);
  const c = 2 * (x * p[1] - y * p[0]);
  return [p[0] + w * a + y * c - z * b, p[1] + w * b + z * a - x * c, p[2] + w * c + x * b - y * a];
};

function writeTree(items: Proxy[], target: Float32Array) {
  let offset = 0;
  function write(first: number, end: number) {
    const minimum: Vector = [Infinity, Infinity, Infinity];
    const maximum: Vector = [-Infinity, -Infinity, -Infinity];
    for (let index = first; index < end; index++) {
      const item = items[index];
      for (const axis of axes) {
        minimum[axis] = Math.min(minimum[axis], item.minimum[axis]);
        maximum[axis] = Math.max(maximum[axis], item.maximum[axis]);
      }
    }
    const base = offset;
    offset += rays.nodeFloats;
    target.set(minimum, base);
    target.set(maximum, base + 4);
    if (end - first === 1) target[base + 7] = items[first].opacity;
    else {
      target[base + 7] = 0;
      const extent = vec((axis) => maximum[axis] - minimum[axis]);
      const axis = extent.indexOf(Math.max(...extent)) as (typeof axes)[number];
      const sorted = items.slice(first, end).sort((a, b) => a.center[axis] - b.center[axis]);
      for (let index = 0; index < sorted.length; index++) items[first + index] = sorted[index];
      const middle = (first + end) >> 1;
      write(first, middle);
      write(middle, end);
    }
    target[base + 3] = offset / rays.nodeFloats;
  }
  if (items.length) write(0, items.length);
  return offset / rays.nodeFloats;
}

export class StreetWebgpuFoliageRays {
  private readonly bounds = new WeakMap<StreetChunk, readonly [Vector, Vector]>();
  private readonly packed = new Float32Array((2 * rays.maximumProxies - 1) * rays.nodeFloats);
  private readonly params = new Float32Array(rays.uniformFloats);
  private readonly uniform: GPUBuffer;
  private readonly nodes: GPUBuffer;
  private readonly sampler: GPUSampler;
  private readonly settings = { count: 0, revision: -1, refreshedAt: -Infinity };
  private center?: readonly number[];
  private sourceMeshes: StreetChunk[] = [];
  private origin?: readonly number[];
  private mask?: GPUTexture;
  private bindings?: { depth: GPUTexture; trace: GPUBindGroup; composite: GPUBindGroup };

  private constructor(
    private readonly device: GPUDevice,
    private readonly trace: GPUComputePipeline,
    private readonly composite: GPURenderPipeline,
  ) {
    this.uniform = device.createBuffer({
      label: "Explore foliage ray parameters",
      size: this.params.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.nodes = device.createBuffer({
      label: "Explore foliage visibility tree",
      size: this.packed.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.sampler = device.createSampler({ minFilter: "linear", magFilter: "linear" });
  }

  static async create(device: GPUDevice, format: GPUTextureFormat) {
    const module = device.createShaderModule({ label: "Explore local foliage rays", code: shader });
    const [trace, composite] = await Promise.all([
      device.createComputePipelineAsync({
        label: "Explore local foliage visibility",
        layout: "auto",
        compute: { module, entryPoint: "trace" },
      }),
      device.createRenderPipelineAsync({
        label: "Explore local foliage composite",
        layout: "auto",
        vertex: { module, entryPoint: "triangle" },
        fragment: {
          module,
          entryPoint: "composite",
          targets: [
            {
              format,
              blend: {
                color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" },
                alpha: { srcFactor: "zero", dstFactor: "one" },
              },
            },
          ],
        },
      }),
    ]);
    return new StreetWebgpuFoliageRays(device, trace, composite);
  }

  private localBounds(mesh: StreetChunk) {
    const cached = this.bounds.get(mesh);
    if (cached) return cached;
    const minimum: Vector = [Infinity, Infinity, Infinity];
    const maximum: Vector = [-Infinity, -Infinity, -Infinity];
    for (let offset = 0; offset < mesh.vertices.length; offset += 4)
      for (const axis of axes) {
        const point = mesh.vertices[offset + axis];
        minimum[axis] = Math.min(minimum[axis], point);
        maximum[axis] = Math.max(maximum[axis], point);
      }
    const value = [minimum, maximum] as const;
    this.bounds.set(mesh, value);
    return value;
  }

  private nearbySources(sources: Iterable<StreetFoliageRaySource>, eye: readonly number[]) {
    const nearby: StreetFoliageRaySource[] = [];
    for (const source of sources) {
      const { mesh, bounds } = source;
      if (mesh.kind !== "foliage" && !mesh.packedVegetationTint) continue;
      if (mesh.overview || mesh.packedSlodCenter || mesh.interior) continue;
      const distance = Math.hypot(
        Math.max(bounds[0] - eye[0], 0, eye[0] - bounds[3]),
        Math.max(bounds[1] - eye[1], 0, eye[1] - bounds[4]),
      );
      if (distance <= rays.collectionRadiusMeters) nearby.push(source);
    }
    return nearby;
  }

  private collect(sources: Iterable<StreetFoliageRaySource>, eye: readonly number[]) {
    const proxies = new Map<string, Proxy>();
    const collect = (center: Vector, radius: Vector, grass: boolean) => {
      const height = radius[2] * 2;
      if (
        radius.some((value) => !Number.isFinite(value) || value < 0.015) ||
        height > rays.maximumPlantHeightMeters ||
        Math.max(radius[0], radius[1]) > rays.maximumPlantRadiusMeters ||
        Math.abs(center[2] - eye[2]) > rays.maximumVerticalDistanceMeters
      )
        return;
      const distance = Math.hypot(center[0] - eye[0], center[1] - eye[1]);
      if (distance > rays.collectionRadiusMeters) return;
      const key = center.map((value) => Math.round(value * (grass ? 9 : 3))).join(",");
      const previous = proxies.get(key);
      if (previous && previous.height > height) return;
      const extent = vec((axis) => Math.max(radius[axis] * (grass ? 0.85 : 0.87), 0.025));
      proxies.set(key, {
        minimum: vec((axis) => center[axis] - extent[axis]),
        maximum: vec((axis) => center[axis] + extent[axis]),
        center,
        height,
        distance,
        opacity: grass ? rays.grassOpacity : rays.shrubOpacity,
      });
    };
    for (const { mesh, bounds } of sources) {
      const { instances } = mesh;
      const grass = Boolean(mesh.packedVegetationTint);
      if (!instances) {
        collect(
          vec((axis) => (bounds[axis] + bounds[axis + 3]) * 0.5),
          vec((axis) => (bounds[axis + 3] - bounds[axis]) * 0.5),
          grass,
        );
        continue;
      }
      const [minimum, maximum] = this.localBounds(mesh);
      const center = vec((axis) => (minimum[axis] + maximum[axis]) * 0.5);
      const extent = vec((axis) => (maximum[axis] - minimum[axis]) * 0.5);
      const { poses, affine } = instances;
      const stride = affine
        ? streetAffineInstanceLayout.strideFloats
        : streetRigidInstanceLayout.strideFloats;
      for (let offset = 0; offset < poses.length; offset += stride) {
        const position = vec((axis) => poses[offset + axis]);
        if (
          Math.hypot(position[0] - eye[0], position[1] - eye[1]) >
          rays.collectionRadiusMeters + rays.maximumPlantRadiusMeters
        )
          continue;
        if (affine) {
          const row = (axis: number): Vector =>
            vec((column) => poses[offset + 3 + 3 * axis + column]);
          collect(
            vec((axis) => position[axis] + dot(row(axis), center)),
            vec((axis) =>
              dot(
                vec((column) => Math.abs(row(axis)[column])),
                extent,
              ),
            ),
            grass,
          );
          continue;
        }
        const x = poses[offset + 3],
          y = poses[offset + 4],
          z = poses[offset + 5],
          w = poses[offset + 6];
        const scale: Vector = [poses[offset + 7], poses[offset + 7], poses[offset + 8]];
        const rotated = rotate(
          vec((axis) => center[axis] * scale[axis]),
          x,
          y,
          z,
          w,
        );
        const radius: Vector = [0, 0, 0];
        for (const axis of axes) {
          const basis: Vector = [0, 0, 0];
          basis[axis] = extent[axis] * scale[axis];
          const oriented = rotate(basis, x, y, z, w);
          for (const i of axes) radius[i] += Math.abs(oriented[i]);
        }
        collect(
          vec((axis) => position[axis] + rotated[axis]),
          radius,
          grass,
        );
      }
    }
    return [...proxies.values()]
      .sort((a, b) => a.distance - b.distance)
      .slice(0, rays.maximumProxies);
  }

  private refresh(
    sources: () => Iterable<StreetFoliageRaySource>,
    eye: readonly number[],
    origin: readonly number[],
    revision: number,
    moving: boolean,
  ) {
    const now = performance.now();
    const sameOrigin = this.origin?.every((value, axis) => value === origin[axis]);
    let displacement =
      this.center && sameOrigin
        ? Math.hypot(eye[0] - this.center[0], eye[1] - this.center[1], eye[2] - this.center[2])
        : Infinity;
    const changed =
      revision !== this.settings.revision || displacement > rays.refreshDistanceMeters;
    if (
      changed &&
      (!moving || !this.center) &&
      now - this.settings.refreshedAt >= rays.refreshIntervalMilliseconds
    ) {
      const nearby = this.nearbySources(sources(), eye);
      this.settings.refreshedAt = now;
      this.settings.revision = revision;
      // Streaming textures also changes the shadow revision. Reuse the tree
      // when the nearby vegetation placements stayed the same.
      if (
        displacement > rays.refreshDistanceMeters ||
        nearby.length !== this.sourceMeshes.length ||
        nearby.some(({ mesh }, index) => mesh !== this.sourceMeshes[index])
      ) {
        this.sourceMeshes = nearby.map(({ mesh }) => mesh);
        const selected = this.collect(nearby, eye);
        this.settings.count = writeTree(selected, this.packed);
        this.center = [...eye];
        this.origin = [...origin];
        displacement = 0;
        if (this.settings.count) {
          this.device.queue.writeBuffer(
            this.nodes,
            0,
            this.packed,
            0,
            this.settings.count * rays.nodeFloats,
          );
        }
      }
    }
    if (!this.settings.count) return 0;
    return (
      1 -
      Math.min(
        1,
        Math.max(
          0,
          (displacement - rays.fadeTravelStartMeters) /
            (rays.maximumTravelMeters - rays.fadeTravelStartMeters),
        ),
      )
    );
  }

  prepare(
    depth: GPUTexture,
    camera: StreetStreamView,
    lighting: StreetLighting,
    origin: readonly number[],
    revision: number,
    moving: boolean,
    sources: () => Iterable<StreetFoliageRaySource>,
    materialMaskOnly: boolean,
    skyOnly: boolean,
  ) {
    const weight = this.refresh(sources, camera.eye, origin, revision, moving);
    if (!weight) return;
    const width = Math.ceil(depth.width / rays.divisor);
    const height = Math.ceil(depth.height / rays.divisor);
    const projection = streetWebgpuProjection(camera);
    const vertical = streetProjection(camera.fov);
    const horizontal = vertical / camera.aspect;
    this.params.set([
      ...camera.eye,
      camera.nearPlane ?? streetNearPlane,
      projection[0] / horizontal,
      projection[4] / horizontal,
      projection[8] / horizontal,
      1 / horizontal,
      projection[1] / vertical,
      projection[5] / vertical,
      projection[9] / vertical,
      1 / vertical,
      projection[3],
      projection[7],
      projection[11],
      0,
      depth.width,
      depth.height,
      width,
      height,
      ...lighting.sunDirection,
      1 / (camera.farPlane ?? streetFarPlane),
      this.settings.count,
      weight,
      Number(materialMaskOnly),
      Number(skyOnly),
    ]);
    this.device.queue.writeBuffer(this.uniform, 0, this.params);
    return { width, height, bindings: this.bind(depth, width, height) };
  }

  get materialMask() {
    return this.mask;
  }

  paint(
    encoder: GPUCommandEncoder,
    color: GPUTexture,
    frame: NonNullable<ReturnType<StreetWebgpuFoliageRays["prepare"]>>,
    applyOverlay: boolean,
  ) {
    const { width, height, bindings } = frame;
    const pass = encoder.beginComputePass({ label: "Explore local foliage rays" });
    pass.setPipeline(this.trace);
    pass.setBindGroup(0, bindings.trace);
    pass.dispatchWorkgroups(
      Math.ceil(width / rays.workgroupSize),
      Math.ceil(height / rays.workgroupSize),
    );
    pass.end();
    const composite = encoder.beginRenderPass({
      label: "Setup · Local foliage shadows",
      colorAttachments: [{ view: color.createView(), loadOp: "load", storeOp: "store" }],
    });
    if (applyOverlay) {
      composite.setPipeline(this.composite);
      composite.setBindGroup(0, bindings.composite);
      composite.draw(3);
    }
    return composite;
  }

  private bind(depth: GPUTexture, width: number, height: number) {
    if (this.mask?.width !== width || this.mask.height !== height) {
      this.mask?.destroy();
      this.mask = this.device.createTexture({
        label: "Explore local foliage ray mask",
        size: [width, height],
        format: rays.format,
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
      });
      this.bindings = undefined;
    }
    if (this.bindings?.depth === depth) return this.bindings;
    const view = this.mask.createView();
    const uniform = { binding: 0, resource: { buffer: this.uniform } };
    return (this.bindings = {
      depth,
      trace: this.device.createBindGroup({
        layout: this.trace.getBindGroupLayout(0),
        entries: [
          uniform,
          { binding: 1, resource: depth.createView({ aspect: "depth-only" }) },
          { binding: 2, resource: { buffer: this.nodes } },
          { binding: 3, resource: view },
        ],
      }),
      composite: this.device.createBindGroup({
        layout: this.composite.getBindGroupLayout(0),
        entries: [uniform, { binding: 4, resource: view }, { binding: 5, resource: this.sampler }],
      }),
    });
  }
}
