import type { StreetTextureHandle } from "./street-texture-handle";
import { streetWebgpuCanopyShadowShader } from "./street-webgpu-canopy-shadow";
import { streetAffineInstanceLayout, streetRigidInstanceLayout } from "./street-instance-layout";
import { streetDiffuseCutoutAlpha } from "./street-material-constants";
import type { InstanceTile, StreetChunk } from "./street-mesh";
import {
  streetLocalShadow,
  streetShadowMap,
  streetShadowReceiver as receiver,
  streetWebgpuShadowRangePadding,
} from "./street-shadow-constants";
import type { StreetShadowSample, StreetShadowTarget } from "./street-shadows";
import type { StreetStreamView } from "./street-priority";
import {
  streetWebgpuPropTangentStrideBytes,
  streetWebgpuVertexLayout,
} from "./street-webgpu-constants";

const shadowFormat = "depth24plus";
export const streetWebgpuShadowBindGroup = 3;
export const streetWebgpuShadowMapTextureCount = 2;
export const streetWebgpuLocalShadowMapTextureCount = 1;
const depthBindings = { uniform: 0, near: 1, distant: 2, sampler: 3, detail: 4 } as const;
const projectionFloats = 20;
const samplingFloats = 40;
const detailSamplingFloats = 16;
export const streetWebgpuRedShadowMaskFlag = 2;

export const streetWebgpuShadowSamplingShader = (
  group = streetWebgpuShadowBindGroup,
  localDetail = false,
) => `
struct ShadowSampling {
  nearX: vec4<f32>, nearY: vec4<f32>, nearZ: vec4<f32>,
  previousX: vec4<f32>, previousY: vec4<f32>, previousZ: vec4<f32>,
  distantX: vec4<f32>, distantY: vec4<f32>, distantZ: vec4<f32>,
  flags: vec4<f32>,${
    localDetail
      ? `
  detailActive: vec4<f32>,
  detailX: vec4<f32>,
  detailY: vec4<f32>,
  detailZ: vec4<f32>,`
      : ""
  }
}
@group(${group}) @binding(${depthBindings.uniform}) var<uniform> shadows: ShadowSampling;
@group(${group}) @binding(${depthBindings.near}) var nearShadow: texture_depth_2d_array;
@group(${group}) @binding(${depthBindings.distant}) var distantShadow: texture_depth_2d;
@group(${group}) @binding(${depthBindings.sampler}) var shadowSampler: sampler_comparison;
${
  localDetail
    ? `@group(${group}) @binding(${depthBindings.detail}) var detailShadow: texture_depth_2d;
`
    : ""
}fn shadowCoordinates(point: vec4<f32>, x: vec4<f32>, y: vec4<f32>, z: vec4<f32>) -> vec3<f32> {
  return vec3(dot(point,x),-dot(point,y),dot(point,z))*.5+.5;
}
fn shadowBorder(uv: vec3<f32>) -> f32 {
  return min(min(uv.x,1.0-uv.x),min(uv.y,1.0-uv.y));
}
fn nearShadowCoverage(uv: vec3<f32>) -> f32 {
  return select(0.0,smoothstep(${receiver.nearBlendInnerUv},${receiver.nearBlendOuterUv},shadowBorder(uv)),uv.z>0.0&&uv.z<1.0);
}
fn sampleNearShadow(uv: vec3<f32>, layer: i32, x: vec4<f32>, z: vec4<f32>, incidence: f32) -> f32 {
  let texel=2.0/(length(x.xyz)*f32(textureDimensions(nearShadow).x));
  let bias=texel*mix(${receiver.nearFacingBiasTexels},${receiver.nearGrazingBiasTexels},1.0-incidence)*length(z.xyz)*.5;
  return textureSampleCompareLevel(nearShadow,shadowSampler,uv.xy,layer,uv.z-bias);
}
${
  localDetail
    ? `
fn detailShadowVisibility(point: vec3f, normal: vec3f, incidence: f32, underlying: f32) -> f32 {
  if(shadows.detailActive.x==0.0){return underlying;}
  let detail=shadowCoordinates(vec4(point+normal*${streetLocalShadow.normalOffsetMeters},1.0),
    shadows.detailX,shadows.detailY,shadows.detailZ);
  let coverage=nearShadowCoverage(detail);
  if(coverage<=0.0){return underlying;}
  let dimensions=vec2f(textureDimensions(detailShadow));
  let x=shadows.detailX.xyz;
  let y=shadows.detailY.xyz;
  let z=shadows.detailZ.xyz;
  let texel=2.0/(length(x)*dimensions.x);
  let bias=max(${streetLocalShadow.minimumDepthBias},
    texel*mix(${receiver.nearFacingBiasTexels},${receiver.nearGrazingBiasTexels},1.0-incidence)*length(z)*.5);
  let normalZ=dot(normal,normalize(z));
  let facing=select(-1.0,1.0,normalZ>=0.0)*max(abs(normalZ),${streetLocalShadow.minimumPlaneFacing});
  let gradient=vec2f(-dot(normal,x)/dot(x,x),dot(normal,y)/dot(y,y))*length(z)/facing;
  let depth=detail.z-bias;
  let a=vec2f(${streetLocalShadow.filterOffsetTexels})/dimensions;
  let b=vec2f(-a.x,a.y);
  let visibility=(textureSampleCompareLevel(detailShadow,shadowSampler,detail.xy+a,depth+dot(gradient,a))
    +textureSampleCompareLevel(detailShadow,shadowSampler,detail.xy-a,depth-dot(gradient,a))
    +textureSampleCompareLevel(detailShadow,shadowSampler,detail.xy+b,depth+dot(gradient,b))
    +textureSampleCompareLevel(detailShadow,shadowSampler,detail.xy-b,depth-dot(gradient,b)))*.25;
  // Casters outside the close map can still contribute to the broad shadow.
  return mix(underlying,min(underlying,visibility),coverage);
}
`
    : ""
}fn shadowVisibility(position: vec3<f32>, normal: vec3<f32>, light: vec3<f32>) -> f32 {
  let incidence=max(0.0,dot(normal,light));
  let point=vec4(position+normal*${receiver.nearNormalOffsetMeters},1.0);
  let uv=shadowCoordinates(point,shadows.nearX,shadows.nearY,shadows.nearZ);
  let nearBlend=select(0.0,nearShadowCoverage(uv),shadows.flags.x>0.0);
  var farVisibility=1.0;
  if ((nearBlend<.999||shadows.flags.z>0.0)&&shadows.flags.w>0.0) {
    let distantPoint=vec4(position+normal*${receiver.distantNormalOffsetMeters},1.0);
    let outer=shadowCoordinates(distantPoint,shadows.distantX,shadows.distantY,shadows.distantZ);
    let border=shadowBorder(outer);
    if (border>${receiver.distantBlendInnerUv}&&outer.z>0.0&&outer.z<1.0) {
      let bias=mix(${receiver.distantGrazingDepthBias},${receiver.distantFacingDepthBias},incidence);
      farVisibility=mix(1.0,textureSampleCompareLevel(distantShadow,shadowSampler,outer.xy,outer.z-bias),
        smoothstep(${receiver.distantBlendInnerUv},${receiver.distantBlendOuterUv},border)*${receiver.distantMaximumWeight});
    }
  }
  let layer=i32(shadows.flags.y);
  var current=farVisibility;
  if (nearBlend>0.0) {
    current=mix(farVisibility,sampleNearShadow(uv,layer,shadows.nearX,shadows.nearZ,incidence),nearBlend);
  }
  if (shadows.flags.x>0.0&&shadows.flags.z>0.0) {
    let previous=shadowCoordinates(point,shadows.previousX,shadows.previousY,shadows.previousZ);
    let coverage=nearShadowCoverage(previous);
    var prior=farVisibility;
    if (coverage>0.0) {
      prior=mix(farVisibility,sampleNearShadow(previous,1-layer,shadows.previousX,shadows.previousZ,incidence),coverage);
    }
    current=mix(current,prior,smoothstep(0.0,1.0,shadows.flags.z));
  }
  return ${localDetail ? "detailShadowVisibility(position,normal,incidence,current)" : "current"};
}
`;

export const streetWebgpuInstanceTransformShader = `
fn rotateRigid(value: vec3<f32>, rotation: vec4<f32>) -> vec3<f32> {
  let crossTerm=2.0*cross(rotation.xyz,value);
  return value+rotation.w*crossTerm+cross(rotation.xyz,crossTerm);
}
`;

const depthShader = `
${streetWebgpuInstanceTransformShader}
struct ShadowProjection { x: vec4<f32>, y: vec4<f32>, z: vec4<f32>, eyeAndRange: vec4<f32>, viewport:vec4<f32> }
@group(0) @binding(0) var<uniform> shadow: ShadowProjection;
@group(1) @binding(0) var mask: texture_2d<f32>;
@group(1) @binding(1) var maskSampler: sampler;
@group(1) @binding(2) var<uniform> maskInput: vec4<u32>;
struct Vertex { @builtin(position) position: vec4<f32>, @location(0) uv: vec2<f32> }
fn project(point: vec3<f32>, uv: vec2<f32>) -> Vertex {
  let world=vec4(point,1.0);
  return Vertex(vec4(dot(world,shadow.x),dot(world,shadow.y),dot(world,shadow.z)*.5+.5,1.0),uv);
}
fn projectInstance(point: vec3<f32>, uv: vec2<f32>, pivot: vec3<f32>) -> Vertex {
  if (shadow.eyeAndRange.w>0.0&&distance(pivot,shadow.eyeAndRange.xyz)>shadow.eyeAndRange.w) {
    return Vertex(vec4(2.0,0.0,0.0,1.0),uv);
  }
  return project(point+pivot,uv);
}
@vertex fn ordinary(@location(0) point: vec4<f32>, @location(1) uv: vec2<f32>) -> Vertex {
  return project(point.xyz,uv);
}
@vertex fn rigid(@location(0) point: vec4<f32>, @location(1) uv: vec2<f32>, @location(4) pivot: vec3<f32>,
  @location(5) rotation: vec4<f32>, @location(6) scale: vec2<f32>) -> Vertex {
  return projectInstance(rotateRigid(point.xyz*scale.xxy,rotation),uv,pivot);
}
@vertex fn affine(@location(0) point: vec4<f32>, @location(1) uv: vec2<f32>, @location(4) pivot: vec3<f32>,
  @location(5) x: vec3<f32>, @location(6) y: vec3<f32>, @location(7) z: vec3<f32>) -> Vertex {
  return projectInstance(vec3(dot(x,point.xyz),dot(y,point.xyz),dot(z,point.xyz)),uv,pivot);
}
@fragment fn cutout(vertex: Vertex) {
  let sample=textureSample(mask,maskSampler,vertex.uv);
  if (select(sample.a,sample.r,maskInput.x==${streetWebgpuRedShadowMaskFlag}u)<${streetDiffuseCutoutAlpha}) { discard; }
}
${streetWebgpuCanopyShadowShader}
`;

export const streetWebgpuRigidVertexBuffer: GPUVertexBufferLayout = {
  arrayStride: streetRigidInstanceLayout.strideBytes,
  stepMode: "instance",
  attributes: [
    {
      shaderLocation: 4,
      format: "float32x3",
      offset: streetRigidInstanceLayout.positionOffsetBytes,
    },
    {
      shaderLocation: 5,
      format: "float32x4",
      offset: streetRigidInstanceLayout.rotationOffsetBytes,
    },
    { shaderLocation: 6, format: "float32x2", offset: streetRigidInstanceLayout.scaleOffsetBytes },
  ],
};
export const streetWebgpuAffineVertexBuffer: GPUVertexBufferLayout = {
  arrayStride: streetAffineInstanceLayout.strideBytes,
  stepMode: "instance",
  attributes: [
    {
      shaderLocation: 4,
      format: "float32x3",
      offset: streetAffineInstanceLayout.positionOffsetBytes,
    },
    ...streetAffineInstanceLayout.rowOffsetBytes.map((offset, row) => ({
      shaderLocation: 5 + row,
      format: "float32x3" as const,
      offset,
    })),
  ],
};

export const streetWebgpuCanopyShapeBuffer: GPUVertexBufferLayout = {
  arrayStride: streetWebgpuPropTangentStrideBytes,
  attributes: [{ shaderLocation: 8, format: "snorm16x4", offset: 0 }],
};

type ShadowInstanceMode = "ordinary" | "rigid" | "affine";
type ShadowGeometry = {
  vertices: GPUBuffer;
  indices: GPUBuffer;
  indexFormat: GPUIndexFormat;
  poses?: GPUBuffer;
  tangents?: GPUBuffer;
};
export type StreetWebgpuShadowCaster = {
  mesh: StreetChunk;
  first: number;
  count: number;
  mask: StreetTextureHandle | null;
  ranges?: readonly Pick<InstanceTile, "first" | "count">[];
  range: number;
  maskDistance?: number;
  canopy?: true;
  shadowFootprint?: number;
};
type ShadowCast = {
  target: StreetShadowTarget;
  axes: number[][];
  eye: StreetStreamView["eye"];
  casters: StreetWebgpuShadowCaster[];
};
type DepthTarget = {
  texture: GPUTexture;
  size: number;
  sample: GPUTextureView;
  layers: GPUTextureView[];
  axes: (number[][] | undefined)[];
  projection?: { buffer: GPUBuffer; group: GPUBindGroup; capacity: number };
};

export class StreetWebgpuShadows {
  private near: DepthTarget;
  private distant: DepthTarget;
  private detail?: DepthTarget;
  private sampleGroup?: GPUBindGroup;
  private readonly pending = new Map<boolean | "detail", ShadowCast>();
  private readonly sampling: GPUBuffer;
  private readonly values: Float32Array<ArrayBuffer>;
  private readonly projectionStride: number;
  private readonly comparison: GPUSampler;

  private constructor(
    private readonly device: GPUDevice,
    readonly samplingLayout: GPUBindGroupLayout,
    private readonly projectionLayout: GPUBindGroupLayout,
    private readonly pipelines: ReadonlyMap<ShadowInstanceMode, GPURenderPipeline[]>,
    private readonly canopyPipeline: GPURenderPipeline,
    readonly usesLocalDetail: boolean,
  ) {
    const alignment = device.limits.minUniformBufferOffsetAlignment;
    this.projectionStride =
      Math.ceil((projectionFloats * Float32Array.BYTES_PER_ELEMENT) / alignment) * alignment;
    this.near = this.makeDepth(1, false);
    this.distant = this.makeDepth(1, true);
    this.values = new Float32Array(samplingFloats + (usesLocalDetail ? detailSamplingFloats : 0));
    if (usesLocalDetail) this.detail = this.makeDepth(1, true);
    this.sampling = device.createBuffer({
      label: "Explore shadow receiver uniforms",
      size: this.values.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.comparison = device.createSampler({
      compare: "less-equal",
      minFilter: "linear",
      magFilter: "linear",
    });
  }

  static async create(device: GPUDevice, maskLayout: GPUBindGroupLayout, localDetail = false) {
    const projectionLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX,
          buffer: {
            type: "uniform",
            hasDynamicOffset: true,
            minBindingSize: projectionFloats * Float32Array.BYTES_PER_ELEMENT,
          },
        },
      ],
    });
    const samplingLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: depthBindings.uniform,
          visibility: GPUShaderStage.FRAGMENT,
          buffer: { type: "uniform" },
        },
        {
          binding: depthBindings.near,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: "depth", viewDimension: "2d-array" },
        },
        {
          binding: depthBindings.distant,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: "depth", viewDimension: "2d" },
        },
        {
          binding: depthBindings.sampler,
          visibility: GPUShaderStage.FRAGMENT,
          sampler: { type: "comparison" },
        },
        ...(localDetail
          ? [
              {
                binding: depthBindings.detail,
                visibility: GPUShaderStage.FRAGMENT,
                texture: { sampleType: "depth", viewDimension: "2d" },
              } as GPUBindGroupLayoutEntry,
            ]
          : []),
      ],
    });
    const module = device.createShaderModule({
      label: "Explore sun shadow caster",
      code: depthShader,
    });
    const castLayout = device.createPipelineLayout({
      bindGroupLayouts: [projectionLayout, maskLayout],
    });
    const opaqueLayout = device.createPipelineLayout({ bindGroupLayouts: [projectionLayout] });
    const vertexData: GPUVertexBufferLayout = {
      arrayStride: streetWebgpuVertexLayout.strideBytes,
      attributes: [
        {
          shaderLocation: 0,
          format: "float32x4",
          offset: streetWebgpuVertexLayout.pointOffsetBytes,
        },
        { shaderLocation: 1, format: "float32x2", offset: streetWebgpuVertexLayout.uvOffsetBytes },
      ],
    };
    const depthStencil: GPUDepthStencilState = {
      format: shadowFormat,
      depthWriteEnabled: true,
      depthCompare: "less",
      depthBias: streetShadowMap.depthBias,
      depthBiasSlopeScale: streetShadowMap.slopeBias,
    };
    const canopy = device.createRenderPipelineAsync({
      label: "Explore canopy reprojected shadow depth",
      layout: castLayout,
      vertex: {
        module,
        entryPoint: "canopyShadow",
        buffers: [vertexData, streetWebgpuAffineVertexBuffer, streetWebgpuCanopyShapeBuffer],
      },
      fragment: { module, entryPoint: "canopyShadowDepth", targets: [] },
      primitive: { topology: "triangle-list" },
      depthStencil,
    });
    const variants = Promise.all(
      (["ordinary", "rigid", "affine"] as const).map(async (mode) => {
        const instances =
          mode === "affine"
            ? streetWebgpuAffineVertexBuffer
            : mode === "rigid"
              ? streetWebgpuRigidVertexBuffer
              : undefined;
        const buffers: GPUVertexBufferLayout[] = [vertexData];
        if (instances) buffers.push(instances);
        const pipelines = await Promise.all(
          [false, true].map((cutout) =>
            device.createRenderPipelineAsync({
              label: `Explore ${mode} shadow ${cutout ? "cutout" : "depth"}`,
              layout: cutout ? castLayout : opaqueLayout,
              vertex: { module, entryPoint: mode, buffers },
              fragment: cutout ? { module, entryPoint: "cutout", targets: [] } : undefined,
              primitive: { topology: "triangle-list" },
              depthStencil,
            }),
          ),
        );
        return [mode, pipelines] as const;
      }),
    );
    const [resolved, canopyPipeline] = await Promise.all([variants, canopy]);
    return new StreetWebgpuShadows(
      device,
      samplingLayout,
      projectionLayout,
      new Map(resolved),
      canopyPipeline,
      localDetail,
    );
  }

  queue(cast: ShadowCast) {
    this.pending.set(cast.target.detail ? "detail" : cast.target.distant, cast);
  }

  private makeDepth(size: number, distant: boolean): DepthTarget {
    const count = distant ? 1 : 2;
    const texture = this.device.createTexture({
      label: distant ? "Explore distant sun shadow" : "Explore near sun shadow",
      size: [size, size, count],
      format: shadowFormat,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    return {
      texture,
      size,
      sample: texture.createView({ dimension: distant ? "2d" : "2d-array" }),
      axes: new Array(count),
      layers: Array.from({ length: count }, (_, layer) =>
        texture.createView({ dimension: "2d", baseArrayLayer: layer, arrayLayerCount: 1 }),
      ),
    };
  }

  private projection(target: DepthTarget, count: number) {
    if (target.projection && target.projection.capacity >= count) return target.projection;
    target.projection?.buffer.destroy();
    const capacity = 2 ** Math.ceil(Math.log2(count));
    const buffer = this.device.createBuffer({
      label: "Explore shadow caster uniforms",
      size: capacity * this.projectionStride,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const group = this.device.createBindGroup({
      layout: this.projectionLayout,
      entries: [
        {
          binding: 0,
          resource: { buffer, size: projectionFloats * Float32Array.BYTES_PER_ELEMENT },
        },
      ],
    });
    return (target.projection = { capacity, buffer, group });
  }

  paint(
    encoder: GPUCommandEncoder,
    resolve: (
      caster: StreetWebgpuShadowCaster,
    ) => { geometry: ShadowGeometry; mask?: GPUBindGroup } | undefined,
  ) {
    for (const { target, axes, casters, eye } of this.pending.values()) {
      this.paintCascade(encoder, target, axes, casters, eye, resolve);
    }
    this.pending.clear();
  }

  private paintCascade(
    encoder: GPUCommandEncoder,
    target: StreetShadowTarget,
    axes: number[][],
    casters: StreetWebgpuShadowCaster[],
    eye: StreetStreamView["eye"],
    resolve: (
      caster: StreetWebgpuShadowCaster,
    ) => { geometry: ShadowGeometry; mask?: GPUBindGroup } | undefined,
  ) {
    let depth = target.detail ? this.detail : target.distant ? this.distant : this.near;
    if (!depth) return;
    if (depth.size !== target.size) {
      depth.texture.destroy();
      depth.projection?.buffer.destroy();
      depth = this.makeDepth(target.size, target.distant || Boolean(target.detail));
      if (target.detail) this.detail = depth;
      else if (target.distant) this.distant = depth;
      else this.near = depth;
      this.sampleGroup = undefined;
    }
    const ranges = new Map<number, number>([[0, 0]]);
    for (const { range } of casters)
      if (!ranges.has(range)) ranges.set(range, ranges.size * this.projectionStride);
    const uniforms = this.projection(depth, ranges.size);
    const data = new Float32Array(
      (ranges.size * this.projectionStride) / Float32Array.BYTES_PER_ELEMENT,
    );
    for (const [range, offset] of ranges) {
      const index = offset / Float32Array.BYTES_PER_ELEMENT;
      for (const [row, axis] of axes.entries()) data.set(axis, index + row * 4);
      data.set(eye, index + 12);
      data[index + 15] = range;
      data[index + 16] = target.size;
    }
    this.device.queue.writeBuffer(uniforms.buffer, 0, data);
    const pass = encoder.beginRenderPass({
      label: target.detail
        ? "Explore local sun shadow"
        : target.distant
          ? "Explore distant sun shadow"
          : "Explore near sun shadow",
      colorAttachments: [],
      depthStencilAttachment: {
        view: depth.layers[target.layer],
        depthClearValue: 1,
        depthLoadOp: "clear",
        depthStoreOp: "store",
      },
    });
    let pipeline: GPURenderPipeline | undefined,
      geometry: ShadowGeometry | undefined,
      mask: GPUBindGroup | undefined,
      offset = -1,
      draws = 0;
    const trimNearInstances = !target.distant;
    const eyeX = Math.fround(eye[0]);
    const eyeY = Math.fround(eye[1]);
    const eyeZ = Math.fround(eye[2]);
    const outsideRange = (poses: Float32Array, offset: number, limit: number) => {
      const dx = poses[offset] - eyeX;
      const dy = poses[offset + 1] - eyeY;
      const dz = poses[offset + 2] - eyeZ;
      return dx * dx + dy * dy + dz * dz > limit;
    };
    for (const caster of casters) {
      const resolved = resolve(caster);
      if (!resolved) continue;
      const { first, count, mesh } = caster,
        instances = mesh.instances;
      const mode = instances?.affine ? "affine" : instances ? "rigid" : "ordinary";
      const next = caster.canopy
        ? this.canopyPipeline
        : this.pipelines.get(mode)![Number(Boolean(caster.mask))];
      if (next !== pipeline) {
        pass.setPipeline(next);
        pipeline = next;
        mask = undefined;
      }
      if (caster.canopy) pass.setVertexBuffer(2, resolved.geometry.tangents!);
      if (resolved.geometry !== geometry) {
        geometry = resolved.geometry;
        pass.setVertexBuffer(0, geometry.vertices);
        if (geometry.poses) pass.setVertexBuffer(1, geometry.poses);
        pass.setIndexBuffer(geometry.indices, geometry.indexFormat);
      }
      const nextOffset = ranges.get(caster.range)!;
      if (nextOffset !== offset) {
        offset = nextOffset;
        pass.setBindGroup(0, uniforms.group, [offset]);
      }
      if (resolved.mask && resolved.mask !== mask) {
        mask = resolved.mask;
        pass.setBindGroup(1, mask);
      }
      const stride = instances?.affine
        ? streetAffineInstanceLayout.strideFloats
        : streetRigidInstanceLayout.strideFloats;
      const poseCount = instances ? instances.poses.length / stride : 1;
      if (trimNearInstances && instances && Number.isInteger(poseCount)) {
        const range = Math.fround(caster.range);
        if (range > 0 && Number.isFinite(range)) {
          const paddedRange =
            range +
            Math.max(
              streetWebgpuShadowRangePadding.absoluteMeters,
              range * streetWebgpuShadowRangePadding.relative,
            );
          const limit = paddedRange * paddedRange;
          const ranges = caster.ranges;
          const rangeCount = ranges?.length ?? 1;
          // Trim only range ends. Interior rejections still use the shader, and
          // the remaining poses keep their original instance indices and order.
          for (let index = 0; index < rangeCount; index++) {
            const selected = ranges?.[index];
            let start = selected?.first ?? 0;
            let end = start + (selected?.count ?? poseCount);
            while (start < end && outsideRange(instances.poses, start * stride, limit)) start++;
            while (end > start && outsideRange(instances.poses, (end - 1) * stride, limit)) end--;
            if (end > start) pass.drawIndexed(count, end - start, first, 0, start);
            // Preserve cascade validity when all original draws clipped.
            draws++;
          }
          continue;
        }
      }
      if (instances && caster.ranges) {
        for (const range of caster.ranges) {
          pass.drawIndexed(count, range.count, first, 0, range.first);
          draws++;
        }
      } else {
        pass.drawIndexed(count, poseCount, first);
        draws++;
      }
    }
    pass.end();
    depth.axes[target.layer] = draws ? axes : undefined;
  }

  bindings(
    near: StreetShadowSample | undefined,
    distant: StreetShadowSample | undefined,
    detail?: StreetShadowSample,
  ) {
    const values = this.values;
    values.fill(0);
    const writeAxes = (axes: number[][], offset: number) => {
      for (const [i, axis] of axes.entries()) values.set(axis, offset + i * 4);
    };
    if (near && this.near.axes[near.layer] === near.axes) {
      writeAxes(near.axes, 0);
      values[36] = 1;
      values[37] = near.layer;
      if (
        near.previousAxes &&
        near.previousWeight > 0 &&
        this.near.axes[1 - near.layer] === near.previousAxes
      ) {
        writeAxes(near.previousAxes, 12);
        values[38] = near.previousWeight;
      }
    }
    if (distant && this.distant.axes[0] === distant.axes) {
      writeAxes(distant.axes, 24);
      values[39] = 1;
    }
    if (detail && this.detail?.axes[0] === detail.axes) {
      values[samplingFloats] = 1;
      writeAxes(detail.axes, samplingFloats + 4);
    }
    this.device.queue.writeBuffer(this.sampling, 0, values);
    return (this.sampleGroup ??= this.device.createBindGroup({
      layout: this.samplingLayout,
      entries: [
        { binding: depthBindings.uniform, resource: { buffer: this.sampling } },
        { binding: depthBindings.near, resource: this.near.sample },
        { binding: depthBindings.distant, resource: this.distant.sample },
        { binding: depthBindings.sampler, resource: this.comparison },
        ...(this.detail ? [{ binding: depthBindings.detail, resource: this.detail.sample }] : []),
      ],
    }));
  }
}
