import {
  streetColorBlockLayouts,
  streetColorBlockOrder,
  type StreetColorBlockLayout,
} from "../materials/street-color-block-layout";
import { streetWebgpuBlockUntile as config } from "./street-webgpu-constants";

const shader = `
struct Params {
  columns:u32, rows:u32, pitch:u32, tileWidth:u32, tileHeight:u32, words:u32, mapped:u32,
}
@group(0) @binding(0) var<uniform> params:Params;
@group(0) @binding(1) var<storage,read> tiled:array<u32>;
@group(0) @binding(2) var<storage,read> order:array<u32>;
@group(0) @binding(3) var<storage,read_write> linear:array<u32>;

@compute @workgroup_size(${config.workgroupSide},${config.workgroupSide})
fn untile(@builtin(global_invocation_id) id:vec3<u32>){
  if(id.x>=params.columns||id.y>=params.rows){return;}
  let x=id.x/params.tileWidth;
  let y=id.y/params.tileHeight;
  var tile=y*((params.columns+params.tileWidth-1u)/params.tileWidth)+x;
  if(params.mapped!=0u){
    tile=(y&1u)|((x&1u)<<1u)|((y&2u)<<1u)|((x&2u)<<2u)|((x&4u)<<2u)|((y&4u)<<3u);
  }
  let local=(id.y%params.tileHeight)*params.tileWidth+id.x%params.tileWidth;
  let source=(tile*params.tileWidth*params.tileHeight+order[local])*params.words;
  let destination=id.y*params.pitch+id.x*params.words;
  for(var word=0u;word<params.words;word++){
    linear[destination+word]=tiled[source+word];
  }
}
`;

const expandShader = `
struct Output { factor:u32, }
@group(0) @binding(0) var source:texture_2d<f32>;
@group(0) @binding(1) var<uniform> output:Output;

@vertex fn vertexMain(@builtin(vertex_index) i:u32) -> @builtin(position) vec4<f32>{
  return vec4(f32((i<<1u)&2u)*2.0-1.0,f32(i&2u)*2.0-1.0,0,1);
}

@fragment fn expand(@builtin(position) pixel:vec4<f32>) -> @location(0) vec4<f32>{
  let base=vec2<u32>(pixel.xy)*output.factor;
  var color=vec4(0.0);
  for(var y=0u;y<output.factor;y++){
    for(var x=0u;x<output.factor;x++){
      color+=textureLoad(source,vec2<i32>(base+vec2(x,y)),0);
    }
  }
  return color/f32(output.factor*output.factor);
}
`;

type BlockMip = {
  width: number;
  height: number;
  bytes: Uint8Array<ArrayBuffer> | Uint8ClampedArray<ArrayBuffer>;
};

function alignedBlockRowBytes(width: number, blockBytes: number) {
  const bytes = (width / config.texelsPerBlock) * blockBytes;
  return Math.ceil(bytes / config.copyRowAlignmentBytes) * config.copyRowAlignmentBytes;
}

export function streetBlockUntileTransientBytes(
  levels: readonly BlockMip[],
  layout: StreetColorBlockLayout,
) {
  const { blockBytes } = streetColorBlockLayouts[layout];
  return levels.reduce(
    (total, level) =>
      total +
      level.bytes.byteLength +
      alignedBlockRowBytes(level.width, blockBytes) * (level.height / config.texelsPerBlock) +
      config.uniformWords * Uint32Array.BYTES_PER_ELEMENT,
    0,
  );
}

export class StreetWebgpuBlockUntile {
  private readonly tables = new Map<StreetColorBlockLayout, GPUBuffer>();
  private readonly transient: (GPUBuffer | GPUTexture)[] = [];

  private constructor(
    private readonly device: GPUDevice,
    private readonly pipeline: GPUComputePipeline,
    private readonly expandPipeline: GPURenderPipeline,
  ) {}

  static async create(device: GPUDevice) {
    const module = device.createShaderModule({
      label: "Explore compressed texture untile",
      code: shader,
    });
    const expansion = device.createShaderModule({
      label: "Explore BC7 expansion",
      code: expandShader,
    });
    const [pipeline, expandPipeline] = await Promise.all([
      device.createComputePipelineAsync({
        label: "Explore compressed texture untile",
        layout: "auto",
        compute: { module, entryPoint: "untile" },
      }),
      device.createRenderPipelineAsync({
        label: "Explore BC7 expansion",
        layout: "auto",
        vertex: { module: expansion, entryPoint: "vertexMain" },
        fragment: { module: expansion, entryPoint: "expand", targets: [{ format: "rgba8unorm" }] },
      }),
    ]);
    return new StreetWebgpuBlockUntile(device, pipeline, expandPipeline);
  }

  encode(
    encoder: GPUCommandEncoder,
    texture: GPUTexture,
    levels: readonly BlockMip[],
    layout: StreetColorBlockLayout,
    layer: number,
  ) {
    const { device, pipeline } = this,
      { width: tileWidth, height: tileHeight, blockBytes } = streetColorBlockLayouts[layout];
    const wordBytes = Uint32Array.BYTES_PER_ELEMENT;
    let table = this.tables.get(layout);
    if (!table) {
      const order = streetColorBlockOrder(layout);
      table = device.createBuffer({
        size: order.byteLength,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      device.queue.writeBuffer(table, 0, order);
      this.tables.set(layout, table);
    }
    for (const [mipLevel, { width, height, bytes }] of levels.entries()) {
      const columns = width / config.texelsPerBlock,
        rows = height / config.texelsPerBlock;
      const bytesPerRow = alignedBlockRowBytes(width, blockBytes);
      const params = new Uint32Array(config.uniformWords);
      const tileMapping = streetColorBlockLayouts[layout];
      params.set([
        columns,
        rows,
        bytesPerRow / wordBytes,
        tileWidth,
        tileHeight,
        blockBytes / wordBytes,
        Number("mapped" in tileMapping && tileMapping.mapped),
      ]);
      const settings = device.createBuffer({
        size: params.byteLength,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      const tiled = device.createBuffer({
        size: bytes.byteLength,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      const linear = device.createBuffer({
        size: bytesPerRow * rows,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
      });
      this.transient.push(settings, tiled, linear);
      device.queue.writeBuffer(settings, 0, params);
      device.queue.writeBuffer(tiled, 0, bytes);
      const group = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [settings, tiled, table, linear].map((buffer, binding) => ({
          binding,
          resource: { buffer },
        })),
      });
      const pass = encoder.beginComputePass({ label: "Explore compressed texture untile" });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(
        Math.ceil(columns / config.workgroupSide),
        Math.ceil(rows / config.workgroupSide),
      );
      pass.end();
      encoder.copyBufferToTexture(
        { buffer: linear, bytesPerRow },
        { texture, mipLevel, origin: [0, 0, layer] },
        [width, height],
      );
    }
  }

  expand(
    encoder: GPUCommandEncoder,
    texture: GPUTexture,
    base: BlockMip,
    layout: StreetColorBlockLayout,
    factor: number,
    layer: number,
  ) {
    const { device, expandPipeline } = this;
    const compressed = device.createTexture({
      size: [base.width, base.height],
      format: "bc7-rgba-unorm",
      usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING,
    });
    const uniform = device.createBuffer({
      size: Uint32Array.BYTES_PER_ELEMENT,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.transient.push(compressed, uniform);
    device.queue.writeBuffer(uniform, 0, new Uint32Array([factor]));
    this.encode(encoder, compressed, [base], layout, 0);
    const group = device.createBindGroup({
      layout: expandPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: compressed.createView() },
        { binding: 1, resource: { buffer: uniform } },
      ],
    });
    const pass = encoder.beginRenderPass({
      label: "Explore BC7 expansion",
      colorAttachments: [
        {
          view: texture.createView({
            dimension: "2d",
            baseArrayLayer: layer,
            arrayLayerCount: 1,
            mipLevelCount: 1,
          }),
          loadOp: "clear",
          storeOp: "store",
        },
      ],
    });
    pass.setPipeline(expandPipeline);
    pass.setBindGroup(0, group);
    pass.draw(3);
    pass.end();
  }

  dispose() {
    this.releaseSubmitted();
    for (const table of this.tables.values()) table.destroy();
    this.tables.clear();
  }

  releaseSubmitted() {
    for (const buffer of this.transient) buffer.destroy();
    this.transient.length = 0;
  }
}
