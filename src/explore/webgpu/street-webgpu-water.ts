import { streetNearPlane } from "../world/street-grid";
import type { StreetWebgpuReflectionSample } from "./street-webgpu-water-reflection";
import { rendererReview } from "../inspection/street-renderer-review";
import type { StreetOceanPhase, StreetOceanWave } from "../water/street-ocean-waves";
import {
  streetInlandWater,
  streetOceanSpectrum,
  streetWaterOwnership,
  streetWaterRoughness,
  streetWaterWave,
} from "../water/street-water-constants";
import {
  StreetWebgpuWaterOwnership,
  type StreetWebgpuWaterDraw,
} from "./street-webgpu-water-ownership.hot";
import type { Bounds } from "../../map/native-spatial";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import type { StreetLighting } from "../lighting/street-lighting";
import type { InstanceTile, StreetChunk } from "../assets/street-mesh";
import type { StreetStreamView } from "../streaming/street-priority";
import {
  streetAffineInstanceLayout,
  streetRigidInstanceLayout,
} from "../world/street-instance-layout";
import { waterStencil } from "../world/street-stencil-constants";
import type { StreetWaterMaterials } from "../water/street-water-materials";
import type { StreetWaterOptics } from "../water/street-water-optics";
import { streetWaveFieldSide, waveSlopes } from "../water/street-water-spectrum";
import {
  streetWebgpuDepthCompare,
  streetWebgpuDepthFormat,
  streetWebgpuVertexLayout,
} from "./street-webgpu-constants";
import { streetWebgpuStartupCompiler } from "./street-webgpu-startup";
import {
  streetWebgpuAffineVertexBuffer,
  streetWebgpuRigidVertexBuffer,
  streetWebgpuShadowBindGroup,
} from "./street-webgpu-shadows";

import type { StreetWebgpuWaterMoments } from "./street-webgpu-water-moments";
import { prepareOceanResources } from "./street-webgpu-ocean";
import { StreetWebgpuOcean } from "./street-webgpu-ocean.hot";

const parameterFloats = 60;
const emptyReflectionMatrix = new Float32Array(16);
const oceanMipCount = Math.log2(streetOceanSpectrum.side) + 1;
type WaterMipEncoder = (texture: GPUTexture, count: number, layer: number) => void;

function halfFloatSlopes(source: StreetOceanWave["pixels"]) {
  if (source instanceof Uint16Array) return source;
  const bits = new Uint32Array(source.buffer, source.byteOffset, source.length);
  return Uint16Array.from(bits, (word) => {
    const sign = (word >>> 16) & 0x8000;
    const exponent = (word >>> 23) & 0xff;
    const mantissa = word & 0x7fffff;
    if (exponent === 0xff) return sign | 0x7c00 | (mantissa ? 0x0200 : 0);
    if (exponent > 142) return sign | 0x7c00;
    if (exponent < 102) return sign;
    const shift = exponent < 113 ? 126 - exponent : 13;
    const significand = exponent < 113 ? mantissa | 0x800000 : mantissa;
    const halfway = 1 << (shift - 1);
    const rounded = (significand + halfway - 1 + ((significand >>> shift) & 1)) >>> shift;
    return sign | ((Math.max(exponent - 112, 0) << 10) + rounded);
  });
}
const depthGroupSize = 8;
const depthCopyShader = `
@group(0) @binding(0) var sceneDepth: texture_depth_2d;
@group(0) @binding(1) var opaqueDepth: texture_storage_2d<r32float,write>;
@compute @workgroup_size(${depthGroupSize},${depthGroupSize})
fn main(@builtin(global_invocation_id) id:vec3<u32>){
  if(any(id.xy>=textureDimensions(sceneDepth))){return;}
  let p=vec2<i32>(id.xy);
  textureStore(opaqueDepth,p,vec4(textureLoad(sceneDepth,p,0)));
}`;

export type StreetWebgpuWaterPacket = {
  mesh: StreetChunk;
  first: number;
  count: number;
  ranges?: readonly Pick<InstanceTile, "first" | "count">[];
  ocean: boolean;
  clip?: Float32Array;
  coverage?: StreetTextureHandle;
  archiveMedium?: boolean;
  ownership?: { bounds: Bounds; owners: readonly StreetChunk[] };
};
type Geometry = {
  vertices: GPUBuffer;
  indices: GPUBuffer;
  indexFormat: GPUIndexFormat;
  poses?: GPUBuffer;
};
type Draw = StreetWebgpuWaterDraw<Geometry>;
type WaterCommands = { depth: GPURenderBundle; color: GPURenderBundle };
type InstanceMode = "ordinary" | "rigid" | "affine";
type SampledTexture = { texture: GPUTexture; view: GPUTextureView };
type FrameBindings = {
  views: readonly GPUTextureView[];
  sampler: GPUSampler;
  group: GPUBindGroup;
};
type Spectrum = {
  source: StreetWaterMaterials;
  bump: SampledTexture;
  foam: SampledTexture;
  moments?: SampledTexture;
};
type Optics = { source: StreetWaterOptics; scattering: SampledTexture; extinction: SampledTexture };
type Snapshot = {
  color: GPUTexture;
  depth: GPUTexture;
  opaqueDepth: GPUTextureView;
  opaqueColor: GPUTextureView;
  sourceDepth: GPUTexture;
  depthGroup: GPUBindGroup;
};
export type StreetWebgpuWaterSky = {
  current: GPUTextureView;
  previous: GPUTextureView;
  hdr: boolean;
  previousAmount: number;
  sampler: GPUSampler;
};
type WaterFrame = {
  camera: StreetStreamView;
  lighting?: StreetLighting;
  origin: readonly [number, number, number];
  time: number;
  color: GPUTexture;
  depth: GPUTexture;
  depthView: GPUTextureView;
  cameraGroup: GPUBindGroup;
  shadowGroup?: GPUBindGroup;
  sky?: StreetWebgpuWaterSky;
  refraction: boolean;
  requireBottom: boolean;
  seaLevel: number;
  oceanPhase?: StreetOceanPhase;
  reflection?: StreetWebgpuReflectionSample;
};
export class StreetWebgpuWater {
  private materials?: Spectrum;
  private optics?: Optics;
  private tile?: Optics;
  private snapshot?: Snapshot;
  private fallbackWave?: GPUTextureView;
  private readonly empty: GPUTextureView;
  private readonly emptyDepth: GPUTextureView;
  private readonly emptyArray: GPUTextureView;
  private readonly emptyCoverage: GPUBindGroup;
  private readonly emptyOwnership: GPUBuffer;
  private readonly ownership: StreetWebgpuWaterOwnership;
  private readonly coverageBindings = new WeakMap<GPUTextureView, GPUBindGroup>();
  private readonly oceanTextures: [SampledTexture?, SampledTexture?] = [];
  private readonly oceanMipUploads = new Set<GPUTexture>();
  private ocean?: StreetWebgpuOcean;
  private oceanDisposed = false;
  private readonly repeat: GPUSampler;
  private readonly clamp: GPUSampler;
  private readonly uniform: GPUBuffer;
  // Each phase swaps the same two textures. Preserve both binding orders.
  private readonly frameGroups: [FrameBindings?, FrameBindings?] = [];
  private readonly frameViews: GPUTextureView[] = [];

  private constructor(
    private readonly device: GPUDevice,
    private readonly format: GPUTextureFormat,
    private readonly layout: GPUBindGroupLayout,
    private readonly coverageLayout: GPUBindGroupLayout,
    private readonly coverageEnabled: boolean,
    private readonly roughness: StreetWebgpuWaterMoments | undefined,
    private readonly depthCopy: GPUComputePipeline,
    private readonly descriptors: ReadonlyMap<GPURenderPipeline, GPURenderPipelineDescriptor>,
    private readonly pipeline: (
      mode: InstanceMode,
      shade: boolean,
      clipped: boolean,
      covered: boolean,
      archiveMedium: boolean,
      ownership: boolean,
      pauseMapDepth: boolean,
    ) => GPURenderPipeline,
  ) {
    const linear = { minFilter: "linear", magFilter: "linear" } as const;
    this.clamp = device.createSampler({ ...linear, mipmapFilter: "linear" });
    this.repeat = device.createSampler({
      ...linear,
      mipmapFilter: "linear",
      maxAnisotropy: streetWaterWave.maxAnisotropy,
      addressModeU: "repeat",
      addressModeV: "repeat",
    });
    this.empty = device
      .createTexture({ size: [1, 1], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING })
      .createView();
    this.emptyOwnership = device.createBuffer({
      label: "Explore empty water ownership",
      size: streetWaterOwnership.headerWords * Uint32Array.BYTES_PER_ELEMENT,
      usage: GPUBufferUsage.STORAGE,
    });
    this.ownership = new StreetWebgpuWaterOwnership(device, (buffer) =>
      this.waterInputGroup(this.empty, buffer),
    );
    this.emptyCoverage = this.coverageGroup(this.empty);
    this.emptyArray = device
      .createTexture({ size: [1, 1], format: "rg16float", usage: GPUTextureUsage.TEXTURE_BINDING })
      .createView({ dimension: "2d-array" });
    this.emptyDepth = device
      .createTexture({ size: [1, 1], format: "r32float", usage: GPUTextureUsage.TEXTURE_BINDING })
      .createView();
    this.uniform = device.createBuffer({
      size: parameterFloats * Float32Array.BYTES_PER_ELEMENT,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
  }

  static async create(
    device: GPUDevice,
    format: GPUTextureFormat,
    module: GPUShaderModule,
    cameraLayout: GPUBindGroupLayout,
    shadowLayout: GPUBindGroupLayout | undefined,
    coverageEnabled: boolean,
    roughness?: StreetWebgpuWaterMoments,
    compilePipeline = streetWebgpuStartupCompiler(device),
  ) {
    const momentBindings = streetWaterRoughness.bindings;
    const layout = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: "uniform" },
        },
        ...Array.from({ length: 10 }, (_, index) => ({
          binding: 1 + index,
          visibility: GPUShaderStage.FRAGMENT,
          texture: {
            sampleType: index === 9 ? ("unfilterable-float" as const) : ("float" as const),
          },
        })),
        ...Array.from({ length: 3 }, (_, index) => ({
          binding: 11 + index,
          visibility: GPUShaderStage.FRAGMENT,
          sampler: { type: "filtering" as const },
        })),
        ...[14, 15].map((binding) => ({
          binding,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { viewDimension: "2d-array" as const },
        })),
        { binding: 16, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        ...(roughness
          ? [
              {
                binding: momentBindings.moments,
                visibility: GPUShaderStage.FRAGMENT,
                texture: { viewDimension: "2d-array" as const },
              },
              {
                binding: momentBindings.momentSampler,
                visibility: GPUShaderStage.FRAGMENT,
                sampler: { type: "filtering" as const },
              },
              {
                binding: momentBindings.reflectance,
                visibility: GPUShaderStage.FRAGMENT,
                texture: {},
              },
            ]
          : []),
      ],
    });
    const coverageLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: streetWaterOwnership.binding,
          visibility: GPUShaderStage.FRAGMENT,
          buffer: { type: "read-only-storage" },
        },
        ...(coverageEnabled
          ? [
              {
                binding: streetInlandWater.coverageBinding.texture,
                visibility: GPUShaderStage.FRAGMENT,
                texture: {},
              },
            ]
          : []),
      ],
    });
    const bindings = [cameraLayout, coverageLayout, layout];
    const depthLayout = device.createPipelineLayout({ bindGroupLayouts: bindings });
    const colorLayout = shadowLayout
      ? device.createPipelineLayout({ bindGroupLayouts: [...bindings, shadowLayout] })
      : depthLayout;
    const modes = {
      ordinary: "vertexWater",
      rigid: "vertexWaterRigid",
      affine: "vertexWaterAffine",
    } as const;
    const faces = { compare: "equal", passOp: "invert" } as const;
    const blend: GPUBlendState = {
      color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" },
      alpha: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" },
    };
    const descriptor = (
      mode: InstanceMode,
      shade: boolean,
      clipped = false,
      covered = false,
      archiveMedium = false,
      ownership = false,
      pauseMapDepth = false,
    ): GPURenderPipelineDescriptor => {
      const buffers: GPUVertexBufferLayout[] = [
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
          ],
        },
      ];
      if (mode !== "ordinary")
        buffers.push(
          mode === "affine" ? streetWebgpuAffineVertexBuffer : streetWebgpuRigidVertexBuffer,
        );
      const constants: Record<string, number> = {
        interiorPortalEnabled: Number(clipped),
        previewOwnershipEnabled: Number(ownership),
      };
      if (coverageEnabled) constants.inlandWaterCoverageEnabled = Number(covered);
      if (shade) {
        constants.archivedInlandMedium = Number(archiveMedium);
        constants.pauseMapOpticalDepth = Number(pauseMapDepth);
      }
      return {
        label: shade ? "Explore water surface" : "Explore water depth",
        layout: shade ? colorLayout : depthLayout,
        vertex: { module, entryPoint: modes[mode], buffers },
        fragment: shade
          ? { module, entryPoint: "fragmentWater", targets: [{ format, blend }], constants }
          : clipped || covered || ownership
            ? { module, entryPoint: "fragmentWaterDepth", targets: [], constants }
            : undefined,
        primitive: { topology: "triangle-list" },
        depthStencil: {
          format: streetWebgpuDepthFormat,
          depthWriteEnabled: !shade,
          depthCompare: shade ? "equal" : streetWebgpuDepthCompare,
          stencilFront: shade ? faces : undefined,
          stencilBack: shade ? faces : undefined,
          stencilReadMask: shade ? waterStencil : 0,
          stencilWriteMask: shade ? waterStencil : 0,
        },
      };
    };
    const depthCopy = device.createComputePipelineAsync({
      label: "Explore opaque depth copy",
      layout: "auto",
      compute: { module: device.createShaderModule({ code: depthCopyShader }), entryPoint: "main" },
    });
    const descriptors = new Map<GPURenderPipeline, GPURenderPipelineDescriptor>();
    const compile = async (description: GPURenderPipelineDescriptor) => {
      const compiled = await compilePipeline(description);
      descriptors.set(compiled, description);
      return compiled;
    };
    // These four variants occur as soon as the first inland and overview
    // tiles overlap. Compiling the depth and colour passes during a draw
    // can block the queue for hundreds of milliseconds.
    const variants = new Map<string, GPURenderPipeline>();
    const variantKey = (
      mode: InstanceMode,
      shade: boolean,
      clipped: boolean,
      covered: boolean,
      archiveMedium: boolean,
      ownership: boolean,
      pauseMapDepth: boolean,
    ) => `${mode}:${shade}:${clipped}:${covered}:${archiveMedium}:${ownership}:${pauseMapDepth}`;
    const warm = async ({
      shade,
      archiveMedium = false,
      ownership = false,
      pauseMapDepth = false,
    }: {
      shade: boolean;
      archiveMedium?: boolean;
      ownership?: boolean;
      pauseMapDepth?: boolean;
    }) => {
      const settings = [
        "ordinary",
        shade,
        false,
        false,
        archiveMedium,
        ownership,
        pauseMapDepth,
      ] as const;
      variants.set(variantKey(...settings), await compile(descriptor(...settings)));
    };
    const [pipelines, copy] = await Promise.all([
      Promise.all(
        (["ordinary", "rigid", "affine"] as const).map(
          async (mode) =>
            [
              mode,
              await Promise.all([false, true].map((shade) => compile(descriptor(mode, shade)))),
            ] as const,
        ),
      ),
      depthCopy,
      warm({ shade: true, pauseMapDepth: true }),
      warm({ shade: false, ownership: true }),
      warm({ shade: true, ownership: true, pauseMapDepth: true }),
      warm({ shade: true, archiveMedium: true }),
    ]);
    const ordinary = new Map(pipelines);
    const pipeline = (
      mode: InstanceMode,
      shade: boolean,
      clipped: boolean,
      covered: boolean,
      archiveMedium: boolean,
      ownership: boolean,
      pauseMapDepth: boolean,
    ) => {
      if (!clipped && !covered && !archiveMedium && !ownership && !pauseMapDepth)
        return ordinary.get(mode)![Number(shade)];
      const key = variantKey(
        mode,
        shade,
        clipped,
        covered,
        archiveMedium,
        ownership,
        pauseMapDepth,
      );
      let result = variants.get(key);
      if (!result) {
        const description = descriptor(
          mode,
          shade,
          clipped,
          covered,
          archiveMedium,
          ownership,
          pauseMapDepth,
        );
        result = device.createRenderPipeline(description);
        descriptors.set(result, description);
        variants.set(key, result);
      }
      return result;
    };
    return new StreetWebgpuWater(
      device,
      format,
      layout,
      coverageLayout,
      coverageEnabled,
      roughness,
      copy,
      descriptors,
      pipeline,
    );
  }

  inspectionDescriptor(pipeline: GPURenderPipeline) {
    return this.descriptors.get(pipeline);
  }

  tintDescriptor(pipeline: GPURenderPipeline): GPURenderPipelineDescriptor | undefined {
    const original = this.descriptors.get(pipeline);
    const fragment = original?.fragment;
    if (!original || fragment?.entryPoint !== "fragmentWater") return;
    const [target] = Array.from(fragment.targets);
    if (!target?.blend) return;
    return {
      ...original,
      label: "Explore water priority tint",
      fragment: {
        ...fragment,
        entryPoint: "fragmentWaterTint",
        targets: [
          {
            ...target,
            blend: {
              // The tint fragment already multiplies source RGB by alpha.
              color: { ...target.blend.color, srcFactor: "constant" },
              alpha: target.blend.alpha,
            },
          },
        ],
      },
    };
  }

  private coverageGroup(view: GPUTextureView) {
    let group = this.coverageBindings.get(view);
    if (!group) {
      group = this.waterInputGroup(view, this.emptyOwnership);
      this.coverageBindings.set(view, group);
    }
    return group;
  }

  private clearBindings() {
    this.frameGroups.length = 0;
    this.frameViews.length = 0;
  }

  setMaterials(source: StreetWaterMaterials) {
    if (this.materials?.source === source || !source.bump.length || !source.foam.length) return;
    const { device } = this;
    const upload = (levels: StreetWaterMaterials["bump"], format: GPUTextureFormat) => {
      const texture = device.createTexture({
        label: "Explore water material",
        size: [levels[0].side, levels[0].side],
        format,
        mipLevelCount: levels.length,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      for (const [mipLevel, { side, bytes }] of levels.entries())
        device.queue.writeTexture({ texture, mipLevel }, bytes, { bytesPerRow: (side / 4) * 16 }, [
          side,
          side,
        ]);
      return { texture, view: texture.createView() };
    };
    this.materials?.bump.texture.destroy();
    this.materials?.foam.texture.destroy();
    this.materials?.moments?.texture.destroy();
    const bump = upload(source.bump, "bc3-rgba-unorm");
    this.materials = {
      source,
      bump,
      moments: this.roughness?.prepare(bump.texture),
      foam: upload(source.foam, "bc7-rgba-unorm"),
    };
    this.clearBindings();
    return true;
  }

  setOptics(source: StreetWaterOptics | undefined, tile = false) {
    const old = tile ? this.tile : this.optics;
    if (old?.source === source) return;
    old?.scattering.texture.destroy();
    old?.extinction.texture.destroy();
    const upload = ({ width, height, bytes }: StreetWaterOptics["scattering"]) => {
      const texture = this.device.createTexture({
        label: "Explore water optics",
        size: [width, height],
        format: "bc6h-rgb-ufloat",
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      this.device.queue.writeTexture({ texture }, bytes, { bytesPerRow: (width / 4) * 16 }, [
        width,
        height,
      ]);
      return { texture, view: texture.createView() };
    };
    const optics = source
      ? { source, scattering: upload(source.scattering), extinction: upload(source.extinction) }
      : undefined;
    if (tile) this.tile = optics;
    else this.optics = optics;
    this.clearBindings();
    return true;
  }

  async prepareOcean() {
    if (!rendererReview.oceanCompute) return false;
    if (this.ocean) return true;
    const active = () => !this.oceanDisposed && !this.ocean;
    const resources = await prepareOceanResources(this.device, active);
    if (!resources) return Boolean(this.ocean);
    if (!active()) {
      resources.dispose();
      return Boolean(this.ocean);
    }
    this.ocean = new StreetWebgpuOcean(this.device, resources);
    return true;
  }

  disposeOcean() {
    this.oceanDisposed = true;
    this.ocean?.dispose();
    this.ocean = undefined;
    for (const entry of this.oceanTextures) entry?.texture.destroy();
    this.oceanTextures.length = 0;
    this.clearBindings();
    this.oceanMipUploads.clear();
  }

  private oceanTexture(slot: 0 | 1) {
    const { device } = this,
      { side, bands } = streetOceanSpectrum;
    let entry = this.oceanTextures[slot];
    if (!entry) {
      const texture = device.createTexture({
        label: "Explore ocean phase slopes",
        size: [side, side, bands],
        format: "rg16float",
        mipLevelCount: oceanMipCount,
        usage:
          GPUTextureUsage.COPY_DST |
          GPUTextureUsage.TEXTURE_BINDING |
          GPUTextureUsage.RENDER_ATTACHMENT,
      });
      entry = this.oceanTextures[slot] = {
        texture,
        view: texture.createView({ dimension: "2d-array" }),
      };
    }
    return entry.texture;
  }

  uploadOceanPhase(slot: 0 | 1, { pixels }: StreetOceanWave) {
    const { side, bands, slopeChannels, bytesPerSlope } = streetOceanSpectrum;
    const texture = this.oceanTexture(slot);
    this.device.queue.writeTexture(
      { texture },
      halfFloatSlopes(pixels),
      { bytesPerRow: side * slopeChannels * bytesPerSlope, rowsPerImage: side },
      [side, side, bands],
    );
    this.oceanMipUploads.add(texture);
  }

  private opaqueSnapshot(encoder: GPUCommandEncoder, frame: WaterFrame) {
    const { device } = this;
    const dimensions = [frame.color.width, frame.color.height] as const;
    if (this.snapshot?.sourceDepth !== frame.depth) {
      this.snapshot?.color.destroy();
      this.snapshot?.depth.destroy();
      const color = device.createTexture({
        label: "Explore water backdrop",
        size: dimensions,
        format: this.format,
        usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING,
      });
      const depth = device.createTexture({
        label: "Explore water opaque depth",
        size: dimensions,
        format: "r32float",
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
      });
      const opaqueDepth = depth.createView();
      const depthGroup = device.createBindGroup({
        layout: this.depthCopy.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: frame.depth.createView({ aspect: "depth-only" }) },
          { binding: 1, resource: opaqueDepth },
        ],
      });
      this.snapshot = {
        color,
        depth,
        opaqueColor: color.createView(),
        opaqueDepth,
        sourceDepth: frame.depth,
        depthGroup,
      };
      this.clearBindings();
    }
    const { color, depthGroup } = this.snapshot;
    encoder.copyTextureToTexture({ texture: frame.color }, { texture: color }, dimensions);
    const copy = encoder.beginComputePass({ label: "Explore opaque depth copy" });
    copy.setPipeline(this.depthCopy);
    copy.setBindGroup(0, depthGroup);
    copy.dispatchWorkgroups(
      Math.ceil(dimensions[0] / depthGroupSize),
      Math.ceil(dimensions[1] / depthGroupSize),
    );
    copy.end();
    return this.snapshot;
  }

  private bindings(
    frame: WaterFrame,
    snapshot: Snapshot | undefined,
    generateMips: WaterMipEncoder,
  ) {
    const { device, optics, tile, materials, empty } = this,
      sky = frame.sky;
    if (frame.lighting && !materials && !this.fallbackWave) {
      const size = streetWaveFieldSide,
        mips = Math.log2(size) + 1;
      const generated = device.createTexture({
        label: "Explore water fallback waves",
        size: [size, size],
        format: "rg8unorm",
        mipLevelCount: mips,
        usage:
          GPUTextureUsage.COPY_DST |
          GPUTextureUsage.TEXTURE_BINDING |
          GPUTextureUsage.RENDER_ATTACHMENT,
      });
      device.queue.writeTexture({ texture: generated }, waveSlopes(), { bytesPerRow: size * 2 }, [
        size,
        size,
      ]);
      generateMips(generated, mips, 0);
      this.fallbackWave = generated.createView();
    }
    const bump = materials?.bump,
      foam = materials?.foam;
    const views = this.frameViews;
    views.length = 0;
    views.push(
      sky?.current ?? empty,
      sky?.previous ?? empty,
      bump?.view ?? this.fallbackWave ?? empty,
      foam?.view ?? empty,
      optics?.scattering.view ?? empty,
      optics?.extinction.view ?? empty,
      tile?.scattering.view ?? empty,
      tile?.extinction.view ?? empty,
      snapshot?.opaqueColor ?? empty,
      snapshot?.opaqueDepth ?? this.emptyDepth,
    );
    const phase = frame.oceanPhase;
    const first = phase && this.oceanTextures[phase.slots[0]]?.view,
      second = phase && this.oceanTextures[phase.slots[1]]?.view;
    const reflection = frame.reflection;
    views.push(first ?? this.emptyArray, second ?? this.emptyArray, reflection?.view ?? empty);
    if (this.roughness)
      views.push(materials?.moments?.view ?? this.emptyArray, this.roughness.reflectance);
    device.queue.writeBuffer(
      this.uniform,
      0,
      new Float32Array([
        frame.origin[0],
        frame.origin[1],
        frame.time,
        frame.lighting?.waveStrength ?? 1,
        Math.cos(frame.camera.yaw),
        Math.sin(frame.camera.yaw),
        frame.camera.farPlane!,
        frame.seaLevel,
        frame.color.width,
        frame.color.height,
        Number(Boolean(snapshot)),
        Number(frame.requireBottom),
        Number(sky?.hdr ?? false),
        sky?.previousAmount ?? 0,
        Number(Boolean(bump)),
        Number(Boolean(foam)),
        ...(optics?.source.bounds ?? [0, 0, 0, 0]),
        ...(tile?.source.bounds ?? [0, 0, 0, 0]),
        Number(Boolean(optics)),
        Number(Boolean(tile)),
        Number(Boolean(bump || this.fallbackWave)),
        first && second ? (phase?.spectrumWeight ?? 1) : 0,
        ...(frame.lighting?.skyLight ?? [0, 0, 0]),
        Number(Boolean(materials?.moments)),
        ...(phase?.lengths ?? [1, 1, 1]),
        phase?.blend ?? 0,
        ...(reflection?.matrix ?? emptyReflectionMatrix),
        reflection?.plane ?? 0,
        Number(Boolean(reflection)),
        ...(reflection?.heading ?? [1, 0]),
        frame.camera.nearPlane ?? streetNearPlane,
      ]),
    );
    const slot = phase?.slots[0] ?? 0;
    if (!phase && this.frameGroups.length > 1) this.frameGroups.length = 1;
    const cached = this.frameGroups[slot];
    const sampler = sky?.sampler ?? this.clamp;
    if (cached && sampler === cached.sampler && views.every((view, i) => view === cached.views[i]))
      return cached.group;
    const group = device.createBindGroup({
      layout: this.layout,
      entries: [
        { binding: 0, resource: { buffer: this.uniform } },
        ...views.slice(0, 10).map((resource, i) => ({ binding: i + 1, resource })),
        { binding: 11, resource: this.repeat },
        { binding: 12, resource: this.clamp },
        { binding: 13, resource: sampler },
        { binding: 14, resource: views[10] },
        { binding: 15, resource: views[11] },
        { binding: 16, resource: views[12] },
        ...(this.roughness
          ? [
              { binding: streetWaterRoughness.bindings.moments, resource: views[13] },
              {
                binding: streetWaterRoughness.bindings.momentSampler,
                resource: this.roughness.sampler,
              },
              { binding: streetWaterRoughness.bindings.reflectance, resource: views[14] },
            ]
          : []),
      ],
    });
    this.frameGroups[slot] = { views: views.slice(), sampler, group };
    return group;
  }

  private waterInputGroup(view: GPUTextureView, owner: GPUBuffer) {
    return this.device.createBindGroup({
      layout: this.coverageLayout,
      entries: [
        { binding: streetWaterOwnership.binding, resource: { buffer: owner } },
        ...(this.coverageEnabled
          ? [{ binding: streetInlandWater.coverageBinding.texture, resource: view }]
          : []),
      ],
    });
  }

  draw(
    encoder: GPUCommandEncoder,
    frame: WaterFrame,
    draws: readonly Draw[],
    generateMips: WaterMipEncoder,
    retained?: WeakMap<GPUBindGroup, WaterCommands>,
  ) {
    const phase = frame.oceanPhase;
    if (this.ocean && phase?.computation) {
      const { seed, step } = phase.computation;
      const [first, second] = phase.slots;
      const current = this.oceanTexture(first);
      if (this.ocean.generate(encoder, seed, step, first, current))
        this.oceanMipUploads.add(current);
      if (second !== first) {
        const next = this.oceanTexture(second);
        if (this.ocean.generate(encoder, seed, step + 1, second, next))
          this.oceanMipUploads.add(next);
      }
    }
    for (const texture of this.oceanMipUploads) {
      for (let layer = 0; layer < streetOceanSpectrum.bands; layer++)
        generateMips(texture, oceanMipCount, layer);
    }
    this.oceanMipUploads.clear();
    const snapshot = frame.refraction ? this.opaqueSnapshot(encoder, frame) : undefined;
    const group = this.bindings(frame, snapshot, generateMips);
    const attach = {
      view: frame.depthView,
      stencilLoadOp: "load",
      stencilStoreOp: "store",
    } as const;
    // Retained draws are the admitted set from this exact selection. The
    // ocean phase, sky and refraction can still change the input group.
    const admitted = retained ? draws : this.ownership.prepare(draws, frame.origin);
    let commands = retained?.get(group);
    if (retained && !commands) {
      const record = (shade: boolean) => {
        const bundle = this.device.createRenderBundleEncoder({
          colorFormats: shade ? [frame.color.format] : [],
          depthStencilFormat: frame.depth.format,
          depthReadOnly: shade,
        });
        this.encode(bundle, frame, group, admitted, shade);
        return bundle.finish();
      };
      commands = { depth: record(false), color: record(true) };
      retained.set(group, commands);
    }
    const depth = encoder.beginRenderPass({
      label: "Setup · Water depth",
      colorAttachments: [],
      depthStencilAttachment: { ...attach, depthLoadOp: "load", depthStoreOp: "store" },
    });
    if (commands) depth.executeBundles([commands.depth]);
    else this.encode(depth, frame, group, admitted, false);
    depth.end();
    const color = encoder.beginRenderPass({
      label: "Scene · Water surface",
      colorAttachments: [{ view: frame.color.createView(), loadOp: "load", storeOp: "store" }],
      depthStencilAttachment: { ...attach, depthReadOnly: true },
    });
    color.setStencilReference(0);
    if (commands) color.executeBundles([commands.color]);
    else this.encode(color, frame, group, admitted, true);
    return { pass: color, draws: admitted };
  }

  private encode(
    pass: GPURenderPassEncoder | GPURenderBundleEncoder,
    frame: WaterFrame,
    group: GPUBindGroup,
    draws: readonly Draw[],
    shade: boolean,
  ) {
    pass.setBindGroup(0, frame.cameraGroup);
    pass.setBindGroup(2, group);
    if (shade && frame.shadowGroup)
      pass.setBindGroup(streetWebgpuShadowBindGroup, frame.shadowGroup);
    let pipeline: GPURenderPipeline | undefined,
      last: Geometry | undefined,
      cameraGroup = frame.cameraGroup,
      coverageGroup: GPUBindGroup | undefined;
    for (const {
      geometry,
      cameraGroup: clip,
      coverage,
      ownershipGroup,
      packet: { mesh, first, count, ranges, archiveMedium },
    } of draws) {
      const instances = mesh.instances;
      const next = this.pipeline(
        instances?.affine ? "affine" : instances ? "rigid" : "ordinary",
        shade,
        Boolean(clip),
        Boolean(coverage),
        shade && Boolean(archiveMedium),
        Boolean(ownershipGroup),
        shade && Boolean(mesh.pauseMapWater && mesh.appearance),
      );
      if (next !== pipeline) {
        pass.setPipeline(next);
        pipeline = next;
      }
      const coverageBinding =
        ownershipGroup ?? (coverage ? this.coverageGroup(coverage) : this.emptyCoverage);
      if (coverageBinding && coverageBinding !== coverageGroup) {
        pass.setBindGroup(streetInlandWater.coverageBinding.group, coverageBinding);
        coverageGroup = coverageBinding;
      }
      const camera = clip ?? frame.cameraGroup;
      if (camera !== cameraGroup) {
        pass.setBindGroup(0, camera);
        cameraGroup = camera;
      }
      if (last !== geometry) {
        pass.setVertexBuffer(0, geometry.vertices);
        pass.setIndexBuffer(geometry.indices, geometry.indexFormat);
        if (geometry.poses) pass.setVertexBuffer(1, geometry.poses);
        last = geometry;
      }
      if (instances && ranges) {
        for (const range of ranges) pass.drawIndexed(count, range.count, first, 0, range.first);
      } else {
        const stride = (instances?.affine ? streetAffineInstanceLayout : streetRigidInstanceLayout)
          .strideFloats;
        pass.drawIndexed(count, instances ? instances.poses.length / stride : 1, first);
      }
    }
  }
}
