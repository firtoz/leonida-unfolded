import { streetWebgpuCompactMip } from "./street-webgpu-constants";

const compactMipShader = `
struct Pixels {
  width: u32,
  factor: u32,
  data: array<u32>,
}
@group(0) @binding(0) var<storage, read> pixels: Pixels;
override srgb: bool = false;

@vertex fn vertexMain(@builtin(vertex_index) i:u32) -> @builtin(position) vec4<f32> {
  let corner=vec2(f32((i<<1u)&2u),f32(i&2u));
  return vec4(corner*2.0-1.0,0.0,1.0);
}
fn linearRgb(c:vec3<f32>) -> vec3<f32> {
  return select(c/12.92,pow((c+.055)/1.055,vec3(2.4)),c>=vec3(.04045));
}
@fragment fn fragmentMain(@builtin(position) point:vec4<f32>) -> @location(0) vec4<f32> {
  let first=vec2<u32>(point.xy)*pixels.factor;
  var total=vec4(0.0);
  for(var y=0u;y<pixels.factor;y++){
    for(var x=0u;x<pixels.factor;x++){
      let rgba=unpack4x8unorm(pixels.data[(first.y+y)*pixels.width+first.x+x]);
      total+=select(rgba,vec4(linearRgb(rgba.rgb),rgba.a),srgb);
    }
  }
  return total/f32(pixels.factor*pixels.factor);
}
`;

const formats = ["rgba8unorm", "rgba8unorm-srgb"] as const;
export type StreetCompactMipFormat = (typeof formats)[number];
export const supportsStreetCompactMip = (
  format: GPUTextureFormat,
): format is StreetCompactMipFormat => format === "rgba8unorm" || format === "rgba8unorm-srgb";

export class StreetWebgpuCompactMip {
  private buffers: GPUBuffer[] = [];
  private stagedBytes = 0;

  private constructor(
    private readonly device: GPUDevice,
    private readonly pipelines: ReadonlyMap<StreetCompactMipFormat, GPURenderPipeline>,
  ) {}

  static async create(device: GPUDevice) {
    const module = device.createShaderModule({
      label: "Explore compact mip from streamed pixels",
      code: compactMipShader,
    });
    const entries = await Promise.all(
      formats.map(
        async (format) =>
          [
            format,
            await device.createRenderPipelineAsync({
              label: "Explore compact mip from streamed pixels",
              layout: "auto",
              vertex: { module, entryPoint: "vertexMain" },
              fragment: {
                module,
                entryPoint: "fragmentMain",
                targets: [{ format }],
                constants: { srgb: Number(format === "rgba8unorm-srgb") },
              },
            }),
          ] as const,
      ),
    );
    return new StreetWebgpuCompactMip(device, new Map(entries));
  }

  canStage(byteLength: number) {
    return (
      this.stagedBytes +
        streetWebgpuCompactMip.headerWords * Uint32Array.BYTES_PER_ELEMENT +
        byteLength <=
      streetWebgpuCompactMip.stagingBytesPerFrame
    );
  }

  encode(
    encoder: GPUCommandEncoder,
    texture: GPUTexture,
    format: StreetCompactMipFormat,
    source: { width: number; bytes: Uint8Array<ArrayBuffer> | Uint8ClampedArray<ArrayBuffer> },
    factor: number,
  ) {
    const { device } = this,
      pipeline = this.pipelines.get(format)!;
    const headerBytes = streetWebgpuCompactMip.headerWords * Uint32Array.BYTES_PER_ELEMENT;
    const size = headerBytes + source.bytes.byteLength;
    const buffer = device.createBuffer({
      label: "Explore transient compact mip pixels",
      size,
      usage: GPUBufferUsage.STORAGE,
      mappedAtCreation: true,
    });
    const data = buffer.getMappedRange();
    new Uint32Array(data, 0, streetWebgpuCompactMip.headerWords).set([source.width, factor]);
    new Uint8Array(data, headerBytes).set(source.bytes);
    buffer.unmap();
    this.buffers.push(buffer);
    this.stagedBytes += size;
    const group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer } }],
    });
    const pass = encoder.beginRenderPass({
      label: "Explore compact mip from streamed pixels",
      colorAttachments: [
        {
          view: texture.createView({ baseMipLevel: 0, mipLevelCount: 1 }),
          loadOp: "clear",
          storeOp: "store",
        },
      ],
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.draw(3);
    pass.end();
  }

  releaseSubmitted() {
    for (const buffer of this.buffers) buffer.destroy();
    this.buffers.length = 0;
    this.stagedBytes = 0;
  }
}
