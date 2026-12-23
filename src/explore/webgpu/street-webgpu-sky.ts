import { streetSceneTargets } from "./street-webgpu-ground-contacts";
import { StreetBufferUpdates } from "./street-webgpu-buffer-updates.hot";
import type { StreetScenePass } from "./street-webgpu-scene-bundles.hot";
import { bakeEnvironmentBrdf } from "./street-webgpu-environment-brdf";
import type { StreetCloudAssets } from "../environment/street-cloud-assets";
import type { StreetCloudConfig } from "../environment/street-cloud-config";
import { streetCloudNoiseSide } from "../environment/street-cloud-noise";
import { StreetWebgpuSkyFields } from "./street-webgpu-sky-scattering";
import { streetProjection } from "../view/street-destination";
import type { StreetLighting } from "../lighting/street-lighting";
import type { StreetStreamView } from "../streaming/street-priority";
import {
  streetCloudContrast,
  streetCloudShadow,
  streetCloudShadowRegion,
  streetCloudVolume,
  streetSkyEnvironment,
} from "../environment/street-sky-constants";
import { streetSkyScatteringAltitudes } from "../environment/street-sky-scattering";
import {
  streetWebgpuDepthCompare,
  streetWebgpuDepthFormat,
  streetWebgpuFrameFloats,
} from "./street-webgpu-constants";
import {
  streetWebgpuSkyIrradianceBytes,
  streetWebgpuSkyIrradianceProjection,
} from "./street-webgpu-sky-irradiance";
import type { StreetWebgpuQualityOptions } from "./street-webgpu-quality";
import { streetWebgpuStartupBatch, type StreetWebgpuStartup } from "./street-webgpu-startup";
import type { StreetWebgpuWaterSky } from "./street-webgpu-water";
import { StreetWebgpuClouds } from "./street-webgpu-clouds";
import {
  streetWebgpuCloudShadowWorkgroupSide,
  streetWebgpuSkyShaders,
} from "./street-webgpu-sky-shader";

const { width, height, mipLevels, rowsPerFrame, blendMs } = streetSkyEnvironment;
const skyFormat = "rgba16float";
const cloudContrastOffset = 15 * 4;
const fullSkyScatteringOffset = cloudContrastOffset + 2;
const scatterOffset = cloudContrastOffset + 4;
const cloudShapesOffset = scatterOffset + streetSkyScatteringAltitudes * 4;
const shadowDensityOffset =
  cloudShapesOffset + streetCloudVolume.profiles * streetCloudVolume.controlsPerProfile * 4;
const cloudPlacementOffset = shadowDensityOffset + 4;
type Observer = readonly [number, number, number];
export type StreetWebgpuSkyMotion = {
  now: number;
  moving: boolean;
  cloudConfig?: StreetCloudConfig;
};
type Environment = {
  texture: GPUTexture;
  view: GPUTextureView;
  levels: GPUTextureView[];
  mipGroups: GPUBindGroup[];
  irradiance: GPUBuffer;
  irradianceGroup: GPUBindGroup;
  irradianceRevision: number;
};

export class StreetWebgpuSky {
  private current?: Environment;
  private spare?: Environment;
  private lighting?: StreetLighting;
  private observer?: Observer;
  private pending?: { observer: Observer; row: number };
  private blendStarted?: number;
  private screenGroup?: GPUBindGroup;
  private bakeGroup?: GPUBindGroup;
  private cloudShadowGroup?: GPUBindGroup;
  private cloudShadowLighting?: StreetLighting;
  private cloudShadowTile?: readonly [number, number, number];
  private readonly cloudRegionBuffer: GPUBuffer;
  readonly cloudShadowBuffer: GPUBuffer;
  cloudShadowSample?: readonly [number, number, number, number];
  private lastDensity?: GPUTextureView;
  private noise?: { texture: GPUTexture; view: GPUTextureView };
  private noiseSource?: Uint8Array<ArrayBuffer>;
  private readonly atmosphere: GPUBuffer;
  private readonly camera: GPUBuffer;
  private readonly cameraUpdates = new StreetBufferUpdates();
  private readonly cameraValues = new Float32Array(16);
  private readonly linear: GPUSampler;
  private readonly repeatVolume: GPUSampler;
  private readonly emptyVolume: GPUTextureView;
  cloudOffsetKm?: readonly [number, number];
  private readonly input = new Float32Array(cloudPlacementOffset + 4);
  private available = false;
  private previousAmount = 0;
  private hdr = false;
  private copiedCurrentIrradianceRevision = 0;
  private copiedPreviousIrradianceRevision = 0;
  private irradianceRevision = 0;

  private constructor(
    private readonly device: GPUDevice,
    private readonly bakePipeline: GPURenderPipeline,
    private readonly screenPipeline: GPURenderPipeline,
    private readonly mipPipeline: GPURenderPipeline,
    private readonly irradiancePipeline: GPUComputePipeline,
    private readonly clouds: StreetWebgpuClouds,
    private readonly shadowPipeline: GPUComputePipeline,
    readonly environmentBrdf: GPUBuffer,
    private highContrastClouds: boolean,
    private fullSkyScattering: boolean,
    private readonly fields?: StreetWebgpuSkyFields,
  ) {
    const filtering = { minFilter: "linear", magFilter: "linear" } as const;
    this.linear = device.createSampler({
      ...filtering,
      mipmapFilter: "linear",
      addressModeU: "repeat",
    });
    this.repeatVolume = device.createSampler({
      ...filtering,
      addressModeU: "repeat",
      addressModeV: "repeat",
      addressModeW: "repeat",
    });
    this.atmosphere = device.createBuffer({
      label: "Explore sky atmosphere",
      size: this.input.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.camera = device.createBuffer({
      label: "Explore sky camera",
      size: this.cameraValues.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.cloudShadowBuffer = device.createBuffer({
      label: "Explore cloud sunlight mask",
      size: streetCloudShadow.side ** 2 * Float32Array.BYTES_PER_ELEMENT,
      usage: GPUBufferUsage.STORAGE,
    });
    this.cloudRegionBuffer = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.emptyVolume = device
      .createTexture({
        size: [1, 1, 1],
        dimension: "3d",
        format: "rg8unorm",
        usage: GPUTextureUsage.TEXTURE_BINDING,
      })
      .createView();
  }

  static async create(
    device: GPUDevice,
    format: GPUTextureFormat,
    quality?: Pick<StreetWebgpuQualityOptions, "highContrastClouds" | "fullSkyScattering">,
    onStartup?: (progress: StreetWebgpuStartup) => void,
  ) {
    const sky = streetWebgpuStartupBatch("Compiling sky shaders", onStartup);
    const pipeline = (variant: keyof typeof streetWebgpuSkyShaders, target: GPUTextureFormat) => {
      const label = "Explore sky " + variant;
      const module = device.createShaderModule({ label, code: streetWebgpuSkyShaders[variant] });
      return device.createRenderPipelineAsync({
        label,
        layout: "auto",
        vertex: { module, entryPoint: "vertexMain" },
        fragment: {
          module,
          entryPoint: "fragmentMain",
          targets:
            variant === "screen"
              ? streetSceneTargets({ format: target }).map((entry, index) =>
                  index ? { ...entry, writeMask: 0 } : entry,
                )
              : [{ format: target }],
        },
        primitive: { topology: "triangle-list" },
        depthStencil:
          variant === "screen"
            ? {
                format: streetWebgpuDepthFormat,
                depthWriteEnabled: false,
                depthCompare: `${streetWebgpuDepthCompare}-equal`,
              }
            : undefined,
      });
    };
    const [bake, screen, mip, irradiance, [clouds, fields], shadow, environmentBrdf] =
      await sky.all([
        sky.track("the sky lighting map", pipeline("bake", skyFormat)),
        sky.track("the sky backdrop", pipeline("screen", format)),
        sky.track("sky texture levels", pipeline("mip", skyFormat)),
        sky.track(
          "ambient light",
          device.createComputePipelineAsync({
            label: "Explore diffuse sky irradiance",
            layout: "auto",
            compute: {
              module: device.createShaderModule({ code: streetWebgpuSkyIrradianceProjection }),
              entryPoint: "project",
            },
          }),
        ),
        sky.track(
          "clouds",
          Promise.all([StreetWebgpuClouds.create(device), StreetWebgpuSkyFields.create(device)]),
        ),
        sky.track(
          "cloud shadows",
          device.createComputePipelineAsync({
            label: "Explore cloud sunlight bake",
            layout: "auto",
            compute: {
              module: device.createShaderModule({
                label: "Explore cloud sunlight bake",
                code: streetWebgpuSkyShaders.bake,
              }),
              entryPoint: "cloudShadow",
            },
          }),
        ),
        sky.track("reflections", bakeEnvironmentBrdf(device)),
      ]);
    return new StreetWebgpuSky(
      device,
      bake,
      screen,
      mip,
      irradiance,
      clouds,
      shadow,
      environmentBrdf,
      quality?.highContrastClouds === true,
      quality?.fullSkyScattering === true,
      fields,
    );
  }

  get preparesSkyFields() {
    return Boolean(this.fields);
  }

  releaseSkyFields() {
    this.fields?.dispose();
    this.noise?.texture.destroy();
    this.noise = undefined;
    this.noiseSource = undefined;
  }

  get waterEnvironment(): StreetWebgpuWaterSky | undefined {
    if (!this.available || !this.current) return;
    return {
      current: this.current.view,
      previous: this.spare?.view ?? this.current.view,
      hdr: this.hdr,
      previousAmount: this.previousAmount,
      sampler: this.linear,
    };
  }

  get needsFrame() {
    return this.available && (Boolean(this.pending) || this.previousAmount > 0);
  }

  setCloudNoise(source: Uint8Array<ArrayBuffer>) {
    const size = streetCloudNoiseSide;
    if (source === this.noiseSource || source.byteLength !== size ** 3 * 2) return false;
    const texture = this.device.createTexture({
      label: "Explore fallback cloud noise",
      size: [size, size, size],
      dimension: "3d",
      format: "rg8unorm",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.device.queue.writeTexture(
      { texture },
      source,
      { bytesPerRow: size * 2, rowsPerImage: size },
      [size, size, size],
    );
    this.noise?.texture.destroy();
    this.noise = { texture, view: texture.createView() };
    this.noiseSource = source;
    this.invalidate();
    return true;
  }

  setNativeClouds(assets: StreetCloudAssets) {
    if (!this.clouds.upload(assets)) return false;
    this.invalidate();
    return true;
  }

  invalidate() {
    this.lighting = undefined;
    this.bakeGroup = undefined;
    this.cloudShadowGroup = undefined;
    this.cloudShadowLighting = undefined;
  }

  private makeEnvironment(): Environment {
    const texture = this.device.createTexture({
      label: "Explore sky environment",
      size: [width, height],
      format: skyFormat,
      mipLevelCount: mipLevels,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    const levels = Array.from({ length: mipLevels }, (_, baseMipLevel) =>
      texture.createView({ baseMipLevel, mipLevelCount: 1 }),
    );
    const mipGroups = levels.slice(0, -1).map((resource) =>
      this.device.createBindGroup({
        layout: this.mipPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource },
          { binding: 1, resource: this.linear },
        ],
      }),
    );
    const irradiance = this.device.createBuffer({
      label: "Explore diffuse sky coefficients",
      size: streetWebgpuSkyIrradianceBytes,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    const irradianceGroup = this.device.createBindGroup({
      layout: this.irradiancePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: levels[0] },
        { binding: 1, resource: this.linear },
        { binding: 2, resource: { buffer: irradiance } },
      ],
    });
    return {
      texture,
      view: texture.createView(),
      levels,
      mipGroups,
      irradiance,
      irradianceGroup,
      irradianceRevision: 0,
    };
  }

  private writeAtmosphere(
    encoder: GPUCommandEncoder,
    lighting: StreetLighting,
    observer: Observer,
    cloudConfig: StreetCloudConfig | undefined,
    volumes: { density: GPUTextureView; noise: GPUTextureView } | undefined,
  ) {
    const { input } = this,
      atmosphere = lighting.atmosphere;
    input.fill(0);
    input.set([...lighting.sunDirection, lighting.cloudCover], 0);
    input.set(lighting.sunlight, 4);
    input.set(lighting.skyLight, 8);
    input.set(lighting.horizonColor, 12);
    input.set(lighting.zenithColor, 16);
    input.set(observer, 20);
    input.set(lighting.cloudLayer, 24);
    if (this.highContrastClouds && this.hdr && volumes && lighting.cloudCover > 0) {
      input[26] *= streetCloudContrast.opticalDensity;
      input.set(
        [streetCloudContrast.clearSkyRadiance, streetCloudContrast.cloudRadiance],
        cloudContrastOffset,
      );
    }
    input[fullSkyScatteringOffset] = Number(this.fullSkyScattering);
    input[fullSkyScatteringOffset + 1] = lighting.cloudShadowAlpha;
    input.set(lighting.cloudShape, 28);
    input.set(lighting.shapeNoise, 32);
    if (atmosphere) {
      input.set(atmosphere.rayleigh, 36);
      input.set(atmosphere.mie, 40);
      input.set(atmosphere.absorption, 44);
    }
    input.set(
      [
        atmosphere?.height ?? 0,
        Number(this.hdr),
        Number(Boolean(this.noise)),
        Number(Boolean(volumes)),
      ],
      48,
    );
    if (cloudConfig && volumes) {
      input.set(cloudConfig.frequency, 52);
      input.set(cloudConfig.warp, 56);
      input.set(cloudConfig.layers, cloudShapesOffset);
      input.set(cloudConfig.shadowDensity ?? [1, 1, 1, 1], shadowDensityOffset);
      if (this.cloudOffsetKm) input.set(this.cloudOffsetKm, cloudPlacementOffset);
    }
    if (lighting.skyScatter)
      for (let i = 0; i < streetSkyScatteringAltitudes; i++)
        input.set(lighting.skyScatter.subarray(i * 3, i * 3 + 3), scatterOffset + i * 4);
    this.device.queue.writeBuffer(this.atmosphere, 0, input);
    if (lighting.skyProfiles)
      this.fields?.write(
        encoder,
        lighting.skyProfiles,
        this.atmosphere,
        scatterOffset * Float32Array.BYTES_PER_ELEMENT,
      );
    if (this.lastDensity !== volumes?.density) {
      this.bakeGroup = undefined;
      this.cloudShadowGroup = undefined;
      this.cloudShadowLighting = undefined;
      this.lastDensity = volumes?.density;
    }
  }

  private atmosphereBindings(
    volumes: { density: GPUTextureView; noise: GPUTextureView } | undefined,
  ): GPUBindGroupEntry[] {
    return [
      { binding: 0, resource: { buffer: this.atmosphere } },
      { binding: 1, resource: this.noise?.view ?? this.emptyVolume },
      { binding: 2, resource: volumes?.density ?? this.emptyVolume },
      { binding: 3, resource: volumes?.noise ?? this.emptyVolume },
      { binding: 4, resource: this.repeatVolume },
      { binding: 5, resource: this.clouds.volumeSampler },
    ];
  }

  private bake(
    encoder: GPUCommandEncoder,
    target: Environment,
    lighting: StreetLighting,
    observer: Observer,
    row: number,
    rows: number,
    cloudConfig: StreetCloudConfig | undefined,
    volumes: { density: GPUTextureView; noise: GPUTextureView } | undefined,
  ) {
    this.writeAtmosphere(encoder, lighting, observer, cloudConfig, volumes);
    this.bakeGroup ??= this.device.createBindGroup({
      layout: this.bakePipeline.getBindGroupLayout(0),
      entries: this.atmosphereBindings(volumes),
    });
    const pass = encoder.beginRenderPass({
      label: "Setup · Sky environment bake",
      colorAttachments: [
        { view: target.levels[0], loadOp: rows === height ? "clear" : "load", storeOp: "store" },
      ],
    });
    pass.setScissorRect(0, row, width, rows);
    pass.setPipeline(this.bakePipeline);
    pass.setBindGroup(0, this.bakeGroup);
    pass.draw(3);
    pass.end();
    if (row + rows !== height) return;
    for (let i = 1; i < mipLevels; i++) {
      const mip = encoder.beginRenderPass({
        label: "Setup · Sky environment mip",
        colorAttachments: [{ view: target.levels[i], loadOp: "clear", storeOp: "store" }],
      });
      mip.setPipeline(this.mipPipeline);
      mip.setBindGroup(0, target.mipGroups[i - 1]);
      mip.draw(3);
      mip.end();
    }
    if (this.hdr) {
      const project = encoder.beginComputePass({ label: "Setup · Diffuse sky irradiance" });
      project.setPipeline(this.irradiancePipeline);
      project.setBindGroup(0, target.irradianceGroup);
      project.dispatchWorkgroups(1);
      project.end();
      target.irradianceRevision = ++this.irradianceRevision;
    } else target.irradianceRevision = 0;
  }

  private updateCloudShadow(
    encoder: GPUCommandEncoder,
    lighting: StreetLighting,
    observer: Observer,
    cloudConfig: StreetCloudConfig | undefined,
    volumes: { density: GPUTextureView; noise: GPUTextureView } | undefined,
  ) {
    const strength =
      // For a measured volume, weight optical depth before exponentiation.
      // Only the procedural fallback needs a separate opacity blend.
      (volumes ? 1 : lighting.cloudShadowAlpha) *
      Math.min(1, lighting.cloudCover * 5) *
      Math.min(1, Math.max(0, (lighting.sunDirection[2] - 0.12) * 5));
    if (!(strength > 0)) return;
    const region = streetCloudShadowRegion(observer[0], observer[1]),
      previous = this.cloudShadowTile;
    if (
      this.cloudShadowLighting !== lighting ||
      previous?.[0] !== region[0] ||
      previous[1] !== region[1]
    ) {
      this.writeAtmosphere(encoder, lighting, observer, cloudConfig, volumes);
      this.device.queue.writeBuffer(this.cloudRegionBuffer, 0, new Float32Array([...region, 0]));
      this.cloudShadowGroup ??= this.device.createBindGroup({
        layout: this.shadowPipeline.getBindGroupLayout(0),
        entries: [
          ...this.atmosphereBindings(volumes),
          { binding: 6, resource: { buffer: this.cloudRegionBuffer } },
          { binding: 7, resource: { buffer: this.cloudShadowBuffer } },
        ],
      });
      const pass = encoder.beginComputePass({ label: "Explore cloud sunlight bake" });
      const groups = streetCloudShadow.side / streetWebgpuCloudShadowWorkgroupSide;
      pass.setPipeline(this.shadowPipeline);
      pass.setBindGroup(0, this.cloudShadowGroup);
      pass.dispatchWorkgroups(groups, groups);
      pass.end();
      this.cloudShadowLighting = lighting;
      this.cloudShadowTile = region;
    }
    this.cloudShadowSample = [...region, strength];
  }

  setAtmosphereQuality(highContrastClouds: boolean, fullSkyScattering: boolean) {
    if (
      this.highContrastClouds === highContrastClouds &&
      this.fullSkyScattering === fullSkyScattering
    )
      return;
    this.highContrastClouds = highContrastClouds;
    this.fullSkyScattering = fullSkyScattering;
    this.lighting = undefined;
    this.cloudShadowLighting = undefined;
  }

  prepare(
    encoder: GPUCommandEncoder,
    camera: StreetStreamView,
    lighting: StreetLighting | undefined,
    origin: Observer,
    motion?: StreetWebgpuSkyMotion,
  ) {
    this.available = Boolean(lighting?.cloudLayer?.length);
    this.cloudShadowSample = undefined;
    if (!lighting || !this.available) return;
    this.current ??= this.makeEnvironment();
    const observer = camera.eye.map((value, i) => (value + origin[i]) / 1000) as [
      number,
      number,
      number,
    ];
    const volumes = this.clouds.prepare(encoder, motion?.cloudConfig, lighting.cloudBlend);
    if (!volumes && this.fields && !this.noise && lighting.cloudCover > 0) {
      this.noise = this.fields.bakeNoise();
      this.invalidate();
    }
    this.hdr = Boolean(lighting.skyScatter || (this.fields && lighting.skyProfiles));
    if (this.lighting !== lighting || this.lastDensity !== volumes?.density) {
      this.bake(encoder, this.current, lighting, observer, 0, height, motion?.cloudConfig, volumes);
      this.lighting = lighting;
      this.observer = observer;
      this.pending = undefined;
      this.blendStarted = undefined;
    } else if (motion && volumes && lighting.cloudCover > 0) {
      const last = this.observer ?? observer,
        { now, moving } = motion;
      if (this.blendStarted !== undefined && now - this.blendStarted >= blendMs)
        this.blendStarted = undefined;
      const distance = Math.hypot(
        observer[0] - last[0],
        observer[1] - last[1],
        observer[2] - last[2],
      );
      if (
        !this.pending &&
        this.blendStarted === undefined &&
        distance >=
          (moving ? streetSkyEnvironment.movingRebakeKm : streetSkyEnvironment.settledRebakeKm)
      ) {
        this.spare ??= this.makeEnvironment();
        this.pending = { observer, row: 0 };
      }
      const pending = this.pending;
      if (pending && this.spare) {
        const rows = Math.min(rowsPerFrame, height - pending.row);
        this.bake(
          encoder,
          this.spare,
          lighting,
          pending.observer,
          pending.row,
          rows,
          motion.cloudConfig,
          volumes,
        );
        pending.row += rows;
        if (pending.row === height) {
          [this.current, this.spare] = [this.spare, this.current];
          this.screenGroup = undefined;
          this.observer = pending.observer;
          this.pending = undefined;
          this.blendStarted = now;
        }
      }
    }
    this.updateCloudShadow(encoder, lighting, observer, motion?.cloudConfig, volumes);
    this.previousAmount =
      motion && this.blendStarted !== undefined
        ? Math.max(0, 1 - (motion.now - this.blendStarted) / blendMs)
        : 0;
    const scale = streetProjection(camera.fov);
    const values = this.cameraValues;
    values[0] = Math.cos(camera.yaw);
    values[1] = Math.sin(camera.yaw);
    values[2] = Math.cos(camera.pitch);
    values[3] = Math.sin(camera.pitch);
    values[4] = camera.aspect / scale;
    values[5] = 1 / scale;
    values[6] = Number(this.hdr);
    values[7] = this.previousAmount;
    values.set(lighting.sunDirection, 8);
    values.set(lighting.sunlight, 12);
    values[15] = lighting.filmGain;
    this.cameraUpdates.write(this.device.queue, this.camera, values);
  }

  copyIrradiance(encoder: GPUCommandEncoder, camera: GPUBuffer) {
    const current = this.current;
    if (!this.available || !this.hdr || !current?.irradianceRevision) return -1;
    const base = streetWebgpuFrameFloats * Float32Array.BYTES_PER_ELEMENT;
    if (this.copiedCurrentIrradianceRevision !== current.irradianceRevision) {
      encoder.copyBufferToBuffer(
        current.irradiance,
        0,
        camera,
        base,
        streetWebgpuSkyIrradianceBytes,
      );
      this.copiedCurrentIrradianceRevision = current.irradianceRevision;
    }
    const previous = this.spare;
    if (!(this.previousAmount > 0) || !previous?.irradianceRevision) return 0;
    if (this.copiedPreviousIrradianceRevision !== previous.irradianceRevision) {
      encoder.copyBufferToBuffer(
        previous.irradiance,
        0,
        camera,
        base + streetWebgpuSkyIrradianceBytes,
        streetWebgpuSkyIrradianceBytes,
      );
      this.copiedPreviousIrradianceRevision = previous.irradianceRevision;
    }
    return this.previousAmount;
  }

  draw(pass: StreetScenePass) {
    if (!this.available || !this.current) return false;
    this.screenGroup ??= this.device.createBindGroup({
      layout: this.screenPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.camera } },
        { binding: 1, resource: this.current.view },
        { binding: 2, resource: this.spare?.view ?? this.current.view },
        { binding: 3, resource: this.linear },
      ],
    });
    pass.setPipeline(this.screenPipeline);
    pass.setBindGroup(0, this.screenGroup);
    pass.draw(3);
    return true;
  }
}
