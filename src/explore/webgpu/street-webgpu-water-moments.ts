import { streetWaterRoughness } from "../water/street-water-constants";

const { bindings, lutSide, sampleCount, workgroup, slopeCenter, slopeScale } = streetWaterRoughness;
const format = "rgba16float" as const;

const atlasShader = `
@group(0) @binding(0) var bump: texture_2d<f32>;
@group(0) @binding(1) var previousMip: texture_2d_array<f32>;
@group(0) @binding(2) var output: texture_storage_2d_array<rgba16float, write>;
@group(0) @binding(3) var pointSampler: sampler;

@compute @workgroup_size(${workgroup}, ${workgroup})
fn decode(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(bump))) { return; }
  let p = vec2i(id.xy);
  let uv = (vec2f(id.xy) + .5) / vec2f(textureDimensions(bump));
  let slope = (textureSampleLevel(bump, pointSampler, uv, 0.0).ag - vec2f(${slopeCenter.join(", ")})) * ${slopeScale};
  textureStore(output, p, 0, vec4f(slope, 0.0, 0.0));
  textureStore(output, p, 1, vec4f(slope.x * slope.x, slope.x * slope.y, slope.y * slope.y, 0.0));
}

@compute @workgroup_size(${workgroup}, ${workgroup})
fn reduce(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(output))) { return; }
  let p = 2 * vec2i(id.xy);
  let layer = i32(id.z);
  let sum = textureLoad(previousMip, p, layer, 0)
    + textureLoad(previousMip, p + vec2i(1, 0), layer, 0)
    + textureLoad(previousMip, p + vec2i(0, 1), layer, 0)
    + textureLoad(previousMip, p + vec2i(1, 1), layer, 0);
  textureStore(output, vec2i(id.xy), layer, .25 * sum);
}
`;

const lookupShader = `
@group(0) @binding(0) var output: texture_storage_2d<rgba16float, write>;

fn smithBeckmann(a: f32) -> f32 {
  let denominator = max(((bitcast<f32>(0x3f1921cdu) * a + bitcast<f32>(0x3f50204fu)) * a + bitcast<f32>(0x3fbb8ca8u)) * a, .0001);
  let numerator = (bitcast<f32>(0x3e247cb7u) * a + bitcast<f32>(0xbf00b4c0u)) * a + bitcast<f32>(0x3ed3a062u);
  return select(0.0, numerator / denominator, a < 1.6);
}

@compute @workgroup_size(${workgroup}, ${workgroup})
fn beckmann(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(output))) { return; }
  let coordinate = vec2f(id.xy) / ${lutSide - 1}.0;
  let cosine = max(.0001, coordinate.x);
  let tangent = sqrt(max(0.0, 1.0 - cosine * cosine));
  let alpha = max(.001, coordinate.y * coordinate.y);
  let lambdaV = smithBeckmann(cosine / max(.0000001, tangent * alpha));
  var total = 0.0;
  // Hammersley integration of the Beckmann distribution with water F0=.02.
  for (var i=0u; i<${sampleCount}u; i++) {
    let xi = max(f32(i) / ${sampleCount}.0, .000001);
    let phi = f32(reverseBits(i)) * (6.283185307179586 / 4294967296.0);
    let radial = alpha * sqrt(-log(1.0 - xi));
    let hz = inverseSqrt(1.0 + radial * radial);
    let hy = radial * hz * sin(phi);
    let vh = cosine * hz + tangent * hy;
    let nl = clamp(2.0 * hz * vh - cosine, 0.0, 1.0);
    let lambdaL = smithBeckmann(nl / (sqrt(max(.00000000000001, 1.0 - nl * nl)) * alpha));
    if (nl > 0.0) {
      let visibility = clamp(vh, 0.0, 1.0) / (max(1.0 + lambdaV + lambdaL, .0001) * hz * cosine);
      let grazing = clamp(1.0 - vh, 0.0, 1.0);
      let g2 = grazing * grazing;
      total += visibility * (.02 + .98 * grazing * g2 * g2);
    }
  }
  textureStore(output, vec2i(id.xy), vec4f(clamp(total / ${sampleCount}.0, 0.0, 1.0), 0.0, 0.0, 0.0));
}
`;

export type StreetWaterMomentTexture = { texture: GPUTexture; view: GPUTextureView };

export class StreetWebgpuWaterMoments {
  readonly sampler: GPUSampler;
  readonly reflectance: GPUTextureView;
  private readonly pointSampler: GPUSampler;

  private constructor(
    private readonly device: GPUDevice,
    private readonly decode: GPUComputePipeline,
    private readonly reduce: GPUComputePipeline,
    private readonly lookup: GPUComputePipeline,
  ) {
    this.pointSampler = device.createSampler({ minFilter: "nearest", magFilter: "nearest" });
    this.sampler = device.createSampler({
      label: "Water slope moment sampler",
      minFilter: "linear",
      magFilter: "linear",
      mipmapFilter: "linear",
      addressModeU: "repeat",
      addressModeV: "repeat",
      maxAnisotropy: streetWaterRoughness.anisotropy,
    });
    const lookupTexture = device.createTexture({
      label: "Water Beckmann reflectance",
      size: [lutSide, lutSide],
      format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
    });
    this.reflectance = lookupTexture.createView();
    const encoder = device.createCommandEncoder({ label: "Prepare water reflectance" });
    this.encode(encoder, this.lookup, [{ binding: 0, resource: this.reflectance }], lutSide);
    device.queue.submit([encoder.finish()]);
  }

  static async create(device: GPUDevice) {
    const atlas = device.createShaderModule({ label: "Water slope moments", code: atlasShader });
    const lookup = device.createShaderModule({ label: "Water Beckmann", code: lookupShader });
    const [decode, reduce, reflectance] = await Promise.all([
      device.createComputePipelineAsync({
        layout: "auto",
        compute: { module: atlas, entryPoint: "decode" },
      }),
      device.createComputePipelineAsync({
        layout: "auto",
        compute: { module: atlas, entryPoint: "reduce" },
      }),
      device.createComputePipelineAsync({
        layout: "auto",
        compute: { module: lookup, entryPoint: "beckmann" },
      }),
    ]);
    return new StreetWebgpuWaterMoments(device, decode, reduce, reflectance);
  }

  prepare(bump: GPUTexture): StreetWaterMomentTexture | undefined {
    const side = bump.width;
    if (bump.format !== "bc3-rgba-unorm" || bump.height !== side || (side & (side - 1)) !== 0)
      return;
    const mipLevelCount = Math.log2(side) + 1;
    const texture = this.device.createTexture({
      label: "Water bump raw moment mip pyramid",
      size: [side, side, 2],
      format,
      mipLevelCount,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
    });
    const mips = Array.from({ length: mipLevelCount }, (_, baseMipLevel) =>
      texture.createView({ dimension: "2d-array", baseMipLevel, mipLevelCount: 1 }),
    );
    const encoder = this.device.createCommandEncoder({ label: "Prepare water slope moments" });
    this.encode(
      encoder,
      this.decode,
      [
        { binding: 0, resource: bump.createView({ mipLevelCount: 1 }) },
        { binding: 2, resource: mips[0] },
        { binding: 3, resource: this.pointSampler },
      ],
      side,
    );
    for (let mip = 1; mip < mips.length; mip++)
      this.encode(
        encoder,
        this.reduce,
        [
          { binding: 1, resource: mips[mip - 1] },
          { binding: 2, resource: mips[mip] },
        ],
        side >> mip,
        2,
      );
    this.device.queue.submit([encoder.finish()]);
    return { texture, view: texture.createView({ dimension: "2d-array" }) };
  }

  private encode(
    encoder: GPUCommandEncoder,
    pipeline: GPUComputePipeline,
    entries: GPUBindGroupEntry[],
    side: number,
    layers = 1,
  ) {
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(
      0,
      this.device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries }),
    );
    const count = Math.ceil(side / workgroup);
    pass.dispatchWorkgroups(count, count, layers);
    pass.end();
  }
}
