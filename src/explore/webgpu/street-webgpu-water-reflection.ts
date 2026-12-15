import type { StreetTextureHandle } from "../materials/street-texture-handle";
import type { Bounds } from "../../map/native-spatial";
import { rendererReview } from "../inspection/street-renderer-review";
import { createWaterSelectionPipeline } from "./street-webgpu-water-selection";
import { reflectionCommandBytes, StreetWaterSelection } from "./street-webgpu-water-selection.hot";
import type { StreetLighting } from "../lighting/street-lighting";
import type { StreetChunk } from "../assets/street-mesh";
import type { StreetStreamView } from "../streaming/street-priority";
import { streetWaterReflection as settings } from "../water/street-water-constants";
import {
  streetReflectionSize,
  StreetWaterReflectionView,
} from "../water/street-water-reflection-view";
import { streetWebgpuVertexLayout } from "./street-webgpu-constants";

const reflectionFormat = "rgba8unorm";
const reflectionDepth = "depth16unorm";

export type StreetWebgpuReflectionPacket = {
  mesh: StreetChunk;
  first: number;
  count: number;
  texture: StreetTextureHandle | null;
  cutout: boolean;
  bounds?: Bounds;
};
export type StreetWebgpuReflectionRequest = {
  plane: number;
  revision: string;
  now: number;
  moving: boolean;
  packets: () => Iterable<StreetWebgpuReflectionPacket>;
};
type ReflectionDraw = Pick<
  StreetWebgpuReflectionPacket,
  "first" | "count" | "cutout" | "bounds"
> & {
  geometry: { vertices: GPUBuffer; indices: GPUBuffer; indexFormat: GPUIndexFormat };
  material: GPUBindGroup;
};
export type StreetWebgpuReflectionSample = {
  view: GPUTextureView;
  matrix: Float32Array;
  plane: number;
  heading: readonly [number, number];
};
type Target = {
  color: GPUTexture;
  colorView: GPUTextureView;
  surface: GPUTextureView;
  depth: GPUTexture;
  depthView: GPUTextureView;
};

export const streetWebgpuReflectionShader = `
struct ReflectionView {
  camera: mat4x4<f32>,
  plane: vec4<f32>,
}
struct ReflectionVertex {
  @builtin(position) position:vec4<f32>,
  @location(0) world:vec3<f32>,
  @location(1) uv:vec2<f32>,
  @location(2) normal:vec3<f32>,
}
@group(1) @binding(0) var reflectionDiffuse: texture_2d<f32>;
@group(1) @binding(1) var reflectionSampler: sampler;
@group(1) @binding(2) var<uniform> reflectionFlags: vec4<u32>;
@group(2) @binding(0) var<uniform> reflection: ReflectionView;
override reflectionCutout:bool=false;
@vertex fn vertexReflection(@location(0) point:vec4<f32>,@location(1) uv:vec2<f32>,
  @location(2) normal:vec4<f32>) -> ReflectionVertex {
  let mirror=vec3(point.xy,2.0*reflection.plane.x-point.z);
  return ReflectionVertex(reflection.camera*vec4(mirror,1.0),point.xyz,uv,normal.xyz);
}
@fragment fn fragmentReflection(v:ReflectionVertex) -> @location(0) vec4<f32> {
  let sampled=textureSample(reflectionDiffuse,reflectionSampler,v.uv);
  let diffuse=select(vec4(.42,.45,.47,1.0),sampled,reflectionFlags.x!=0u);
  let face=cross(dpdx(v.world),-dpdy(v.world));
  if(v.world.z<reflection.plane.x || (reflectionCutout&&diffuse.a<${settings.alphaCutout})){discard;}
  let n=safeNormalize(select(face,v.normal,dot(v.normal,v.normal)>.001));
  let sun=max(0.0,dot(n,frame.sunDirection.xyz))*cloudSunVisibility(v.world);
  let light=unoccludedAmbientIrradiance(n)+frame.sunlight.xyz*sun;
  let linear=linearColor(diffuse.rgb)*light;
  let color=displaySceneRadiance(linear);
  let fog=atmosphereHaze(length(frame.eye.xyz-v.world),v.world.z);
  return vec4(mix(color,frame.horizon.rgb,fog),1.0);
}
`;

export class StreetWebgpuWaterReflection {
  private readonly view = new StreetWaterReflectionView();
  private target?: Target;
  private sample?: StreetWebgpuReflectionSample;
  private readonly parameters = new Float32Array(settings.parameters.words);
  private selection?: StreetWaterSelection;
  private preparing = false;
  private disposed = false;
  private readonly uniform: GPUBuffer;
  private readonly group: GPUBindGroup;

  private constructor(
    private readonly device: GPUDevice,
    layout: GPUBindGroupLayout,
    private readonly pipelines: readonly GPURenderPipeline[],
  ) {
    this.uniform = device.createBuffer({
      size: this.parameters.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.group = device.createBindGroup({
      layout,
      entries: [{ binding: 0, resource: { buffer: this.uniform } }],
    });
  }

  static async create(
    device: GPUDevice,
    module: GPUShaderModule,
    cameraLayout: GPUBindGroupLayout,
    diffuseLayout: GPUBindGroupLayout,
  ) {
    const parameters = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: "uniform" },
        },
      ],
    });
    const layout = device.createPipelineLayout({
      bindGroupLayouts: [cameraLayout, diffuseLayout, parameters],
    });
    const pipelines = await Promise.all(
      [false, true].map((cutout) =>
        device.createRenderPipelineAsync({
          label: "Explore near-shore reflection",
          layout,
          vertex: {
            module,
            entryPoint: "vertexReflection",
            buffers: [
              {
                arrayStride: streetWebgpuVertexLayout.strideBytes,
                attributes: [
                  {
                    shaderLocation: 0,
                    format: "float32x4",
                    offset: streetWebgpuVertexLayout.pointOffsetBytes,
                  },
                  {
                    shaderLocation: 1,
                    format: "float32x2",
                    offset: streetWebgpuVertexLayout.uvOffsetBytes,
                  },
                  {
                    shaderLocation: 2,
                    format: "snorm16x4",
                    offset: streetWebgpuVertexLayout.normalOffsetBytes,
                  },
                ],
              },
            ],
          },
          fragment: {
            module,
            entryPoint: "fragmentReflection",
            constants: { reflectionCutout: Number(cutout) },
            targets: [{ format: reflectionFormat }],
          },
          primitive: { topology: "triangle-list" },
          depthStencil: { format: reflectionDepth, depthWriteEnabled: true, depthCompare: "less" },
        }),
      ),
    );
    return new StreetWebgpuWaterReflection(device, parameters, pipelines);
  }

  invalidate() {
    this.view.reset();
  }

  dispose() {
    this.disposed = true;
    this.selection?.dispose();
    this.target?.color.destroy();
    this.target?.depth.destroy();
    this.uniform.destroy();
  }

  private select(encoder: GPUCommandEncoder, draws: readonly ReflectionDraw[], indices: number) {
    if (
      draws.length < settings.selection.minimumDraws ||
      indices < settings.selection.minimumIndices
    )
      return;
    if (this.selection) return this.selection.encode(encoder, draws);
    if (this.preparing) return;
    // Keep sparse reflections and the first dense refresh on direct draws.
    // If the optional pipeline cannot compile, those draws remain available.
    this.preparing = true;
    void createWaterSelectionPipeline(this.device)
      .then((pipeline) => {
        if (!this.disposed)
          this.selection = new StreetWaterSelection(this.device, pipeline, this.uniform);
      })
      .catch(() => {});
  }

  draw(
    encoder: GPUCommandEncoder,
    request: StreetWebgpuReflectionRequest,
    camera: StreetStreamView,
    lighting: StreetLighting,
    cameraGroup: GPUBindGroup,
    project: () => Float32Array,
    resolve: (packet: StreetWebgpuReflectionPacket) => ReflectionDraw | undefined,
    generateMips: (texture: GPUTexture, count: number) => void,
  ) {
    const [width, height] = streetReflectionSize(camera.aspect),
      { device } = this;
    if (this.target?.color.width !== width || this.target.color.height !== height) {
      this.target?.color.destroy();
      this.target?.depth.destroy();
      const color = device.createTexture({
        label: "Explore reflection color",
        size: [width, height],
        format: reflectionFormat,
        mipLevelCount: Math.floor(Math.log2(Math.max(width, height))) + 1,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      const depth = device.createTexture({
        label: "Explore reflection depth",
        size: [width, height],
        format: reflectionDepth,
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
      this.target = {
        color,
        colorView: color.createView(),
        surface: color.createView({ mipLevelCount: 1 }),
        depth,
        depthView: depth.createView(),
      };
      this.view.reset();
    }
    const { plane, revision, now, moving } = request,
      { color, colorView, surface, depthView } = this.target;
    if (
      this.sample?.plane === plane &&
      !this.view.needsRefresh(camera, revision, lighting, now, moving)
    )
      return this.sample;
    const matrix = project();
    // The direct path can resolve and issue each draw immediately. Only
    // selection needs the entire admitted list before its compute pass.
    const draws: ReflectionDraw[] | undefined = rendererReview.waterReflectionSelection
      ? []
      : undefined;
    let indices = 0;
    if (draws)
      for (const packet of request.packets()) {
        const draw = resolve(packet);
        if (!draw) continue;
        draws.push(draw);
        if (draw.bounds) indices += draw.count;
      }
    this.parameters.set(matrix);
    this.parameters[settings.parameters.plane] = plane;
    this.parameters[settings.parameters.drawCount] = draws?.length ?? 0;
    device.queue.writeBuffer(this.uniform, 0, this.parameters);
    const commands = draws && this.select(encoder, draws, indices);
    const pass = encoder.beginRenderPass({
      label: "Setup · Near-shore reflection",
      colorAttachments: [
        { view: surface, clearValue: [0, 0, 0, 0], loadOp: "clear", storeOp: "store" },
      ],
      depthStencilAttachment: {
        view: depthView,
        depthLoadOp: "clear",
        depthStoreOp: "discard",
        depthClearValue: 1,
      },
    });
    pass.setBindGroup(0, cameraGroup);
    pass.setBindGroup(2, this.group);
    let prior: ReflectionDraw | undefined;
    const paint = (draw: ReflectionDraw, index: number) => {
      if (prior?.cutout !== draw.cutout) pass.setPipeline(this.pipelines[Number(draw.cutout)]);
      if (prior?.material !== draw.material) pass.setBindGroup(1, draw.material);
      if (prior?.geometry !== draw.geometry) {
        pass.setVertexBuffer(0, draw.geometry.vertices);
        pass.setIndexBuffer(draw.geometry.indices, draw.geometry.indexFormat);
      }
      if (commands) pass.drawIndexedIndirect(commands, index * reflectionCommandBytes);
      else pass.drawIndexed(draw.count, 1, draw.first);
      prior = draw;
    };
    if (draws) draws.forEach(paint);
    else
      for (const packet of request.packets()) {
        const draw = resolve(packet);
        if (draw) paint(draw, 0);
      }
    pass.end();
    generateMips(color, color.mipLevelCount);
    this.view.store(camera, revision, lighting, now);
    return (this.sample = {
      view: colorView,
      matrix,
      plane,
      heading: [Math.cos(camera.yaw), Math.sin(camera.yaw)],
    });
  }
}
