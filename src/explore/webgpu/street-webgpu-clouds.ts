import type { StreetCloudAssets } from "../environment/street-cloud-assets";
import type { StreetCloudBlend, StreetCloudConfig } from "../environment/street-cloud-config";
import { streetCloudVolume } from "../environment/street-sky-constants";

const { mapSide, densitySlices, noiseSide, shadowNoiseMip } = streetCloudVolume;
const shadowSide = noiseSide >> shadowNoiseMip;
const workgroupSide = 8;
const groupCount = mapSide / workgroupSide;
const weatherShader = `
@group(0) @binding(0) var lowerA: texture_2d<f32>;
@group(0) @binding(1) var lowerB: texture_2d<f32>;
@group(0) @binding(2) var upperA: texture_2d<f32>;
@group(0) @binding(3) var upperB: texture_2d<f32>;
@group(0) @binding(4) var gradient: texture_2d<f32>;
@group(0) @binding(5) var repeatMap: sampler;
@group(0) @binding(6) var clampMap: sampler;
@group(0) @binding(7) var weather: texture_storage_2d_array<rgba8unorm,write>;
@group(0) @binding(8) var<uniform> transition: vec4<f32>;
@compute @workgroup_size(${workgroupSide},${workgroupSide})
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let uv=(vec2<f32>(id.xy)+.5)/${mapSide}.0;
  let g=textureSampleLevel(gradient,clampMap,uv,0.0).rg;
  let d=mix(g.r,g.g,clamp(2.0*transition.z,0.0,1.0));
  let width=2.0*transition.y;
  let t=clamp((d+width-(1.0+width)*(1.0-transition.x))/width,0.0,1.0);
  let a=mix(textureSampleLevel(lowerA,repeatMap,uv,0.0).rgb,textureSampleLevel(upperA,repeatMap,uv,0.0).rgb,t);
  let b=mix(textureSampleLevel(lowerB,repeatMap,uv,0.0).rg,textureSampleLevel(upperB,repeatMap,uv,0.0).rg,t);
  textureStore(weather,vec2<i32>(id.xy),0,vec4(a,b.r));
  textureStore(weather,vec2<i32>(id.xy),1,vec4(b.g,0.0,0.0,1.0));
}`;

const densityShader = `
@group(0) @binding(0) var weather: texture_2d_array<f32>;
@group(0) @binding(1) var profiles: texture_2d<f32>;
@group(0) @binding(2) var repeatMap: sampler;
@group(0) @binding(3) var clampMap: sampler;
@group(0) @binding(4) var density: texture_storage_3d<rgba8unorm,write>;
@group(0) @binding(5) var<uniform> shear: vec4<f32>;
@compute @workgroup_size(${workgroupSide},${workgroupSide})
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let altitude=(f32(id.z)+.5)/${densitySlices}.0;
  let uv=(vec2<f32>(id.xy)+.5)/${mapSide}.0+altitude*shear.xy;
  let a=textureSampleLevel(weather,repeatMap,uv,0,0.0);
  let b=textureSampleLevel(weather,repeatMap,uv,1,0.0).r;
  var r=0.0;
  var g=0.0;
  if (a.r>0.0||a.g>0.0) {
    r=max(textureSampleLevel(profiles,clampMap,vec2(a.r,altitude),0.0).r,
      textureSampleLevel(profiles,clampMap,vec2(a.g,altitude),0.0).g);
  }
  if (a.b>0.0) { g=textureSampleLevel(profiles,clampMap,vec2(a.b,altitude),0.0).b; }
  let x=select(b,a.a,altitude<.5);
  var y=0.0;
  if (x>0.0) { y=textureSampleLevel(profiles,clampMap,vec2(x,altitude),0.0).a; }
  textureStore(density,vec3<i32>(id+vec3(0u,0u,1u)),vec4(r,g,select(0.0,y,altitude<.5),select(y,0.0,altitude<.5)));
}`;

export class StreetWebgpuClouds {
  private readonly maps = new Map<string, GPUTextureView>();
  private weather?: GPUTextureView;
  private density?: GPUTextureView;
  private noise?: GPUTextureView;
  private last?: { config: StreetCloudConfig; blend: StreetCloudBlend };
  private readonly repeat: GPUSampler;
  private readonly clamp: GPUSampler;
  private readonly transition: GPUBuffer;
  private readonly shear: GPUBuffer;
  readonly volumeSampler: GPUSampler;

  private constructor(
    private readonly device: GPUDevice,
    private readonly weatherPipeline: GPUComputePipeline,
    private readonly densityPipeline: GPUComputePipeline,
  ) {
    const linear = { minFilter: "linear", magFilter: "linear" } as const;
    this.repeat = device.createSampler({
      ...linear,
      addressModeU: "repeat",
      addressModeV: "repeat",
    });
    this.clamp = device.createSampler(linear);
    this.volumeSampler = device.createSampler({
      ...linear,
      addressModeU: "repeat",
      addressModeV: "repeat",
    });
    this.transition = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.shear = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
  }

  static async create(device: GPUDevice) {
    const build = (label: string, code: string) =>
      device.createComputePipelineAsync({
        label,
        layout: "auto",
        compute: { module: device.createShaderModule({ label, code }), entryPoint: "main" },
      });
    const [weather, density] = await Promise.all([
      build("Explore cloud weather", weatherShader),
      build("Explore cloud density", densityShader),
    ]);
    return new StreetWebgpuClouds(device, weather, density);
  }

  upload(assets: StreetCloudAssets) {
    if (
      this.noise ||
      assets.shadowNoise.byteLength !== shadowSide ** 3 * 2 ||
      assets.noise.byteLength !== noiseSide ** 3 * 2
    )
      return false;
    const { device } = this;
    for (const { name, width, height, format, bytes } of assets.maps) {
      const compressed = format !== 71;
      const texture = device.createTexture({
        label: "Explore cloud map",
        size: [width, height],
        format: format === 71 ? "rgba8unorm" : format === 98 ? "bc7-rgba-unorm" : "bc5-rg-unorm",
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      device.queue.writeTexture(
        { texture },
        bytes,
        { bytesPerRow: compressed ? (width / 4) * 16 : width * 4 },
        [width, height],
      );
      this.maps.set(name, texture.createView());
    }
    const noise = device.createTexture({
      label: "Explore cloud noise",
      size: [noiseSide, noiseSide, noiseSide],
      mipLevelCount: shadowNoiseMip + 1,
      dimension: "3d",
      format: "rg8unorm",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    device.queue.writeTexture(
      { texture: noise },
      assets.noise,
      { bytesPerRow: noiseSide * 2, rowsPerImage: noiseSide },
      [noiseSide, noiseSide, noiseSide],
    );
    device.queue.writeTexture(
      { texture: noise, mipLevel: shadowNoiseMip },
      assets.shadowNoise,
      { bytesPerRow: shadowSide * 2, rowsPerImage: shadowSide },
      [shadowSide, shadowSide, shadowSide],
    );
    this.noise = noise.createView();
    const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING;
    this.weather = device
      .createTexture({
        label: "Explore cloud weather",
        size: [mapSide, mapSide, 2],
        format: "rgba8unorm",
        usage,
      })
      .createView({ dimension: "2d-array" });
    this.density = device
      .createTexture({
        label: "Explore cloud density",
        size: [mapSide, mapSide, densitySlices + 2],
        dimension: "3d",
        format: "rgba8unorm",
        usage,
      })
      .createView();
    return true;
  }

  prepare(
    encoder: GPUCommandEncoder,
    config: StreetCloudConfig | undefined,
    blend: StreetCloudBlend | undefined,
  ) {
    if (!config || !blend || !this.weather || !this.density || !this.noise) return;
    const old = this.last?.blend;
    if (
      this.last?.config !== config ||
      old?.lower !== blend.lower ||
      old.upper !== blend.upper ||
      old.progress !== blend.progress ||
      old.shear[0] !== blend.shear[0] ||
      old.shear[1] !== blend.shear[1]
    ) {
      const sources = [...blend.lower, ...blend.upper, "weather_gradient", "cloud_map_lut"].map(
        (name) => this.maps.get(name),
      );
      if (sources.some((source) => !source)) return;
      this.device.queue.writeBuffer(
        this.transition,
        0,
        new Float32Array([blend.progress, config.tightness, config.direction, 0]),
      );
      this.device.queue.writeBuffer(this.shear, 0, new Float32Array([...blend.shear, 0, 0]));
      const weatherGroup = this.device.createBindGroup({
        layout: this.weatherPipeline.getBindGroupLayout(0),
        entries: [
          ...sources.slice(0, 5).map((resource, binding) => ({ binding, resource: resource! })),
          { binding: 5, resource: this.repeat },
          { binding: 6, resource: this.clamp },
          { binding: 7, resource: this.weather },
          { binding: 8, resource: { buffer: this.transition } },
        ],
      });
      const densityGroup = this.device.createBindGroup({
        layout: this.densityPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.weather },
          { binding: 1, resource: sources[5]! },
          { binding: 2, resource: this.repeat },
          { binding: 3, resource: this.clamp },
          { binding: 4, resource: this.density },
          { binding: 5, resource: { buffer: this.shear } },
        ],
      });
      let pass = encoder.beginComputePass({ label: "Explore cloud weather" });
      pass.setPipeline(this.weatherPipeline);
      pass.setBindGroup(0, weatherGroup);
      pass.dispatchWorkgroups(groupCount, groupCount);
      pass.end();
      pass = encoder.beginComputePass({ label: "Explore cloud density" });
      pass.setPipeline(this.densityPipeline);
      pass.setBindGroup(0, densityGroup);
      pass.dispatchWorkgroups(groupCount, groupCount, densitySlices);
      pass.end();
      this.last = { config, blend };
    }
    return { density: this.density, noise: this.noise };
  }
}
