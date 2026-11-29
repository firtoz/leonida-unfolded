import type { StreetChunk } from "./street-mesh";
import {
  streetWebgpuVertexPacking as config,
  streetWebgpuRoadVertexLayout as layout,
  streetWebgpuVertexLayout as baseLayout,
  streetWebgpuOpacityByteScale,
} from "./street-webgpu-constants";

const wordBytes = Uint32Array.BYTES_PER_ELEMENT;
const roadShader = `
struct Params {
  count:u32, secondUv:u32, thirdUv:u32, weights:u32,
  tangent:u32, secondTangent:u32, blend:u32,
}
@group(0) @binding(0) var<uniform> params:Params;
@group(0) @binding(1) var<storage,read> source:array<u32>;
@group(0) @binding(2) var<storage,read_write> output:array<u32>;

fn lane(offset:u32,index:u32,fallback:u32)->u32{
  if(offset==${config.missingLane}u){return fallback;}
  return source[offset+index];
}

@compute @workgroup_size(${config.workgroupSize})
fn packRoad(@builtin(global_invocation_id) invocation:vec3<u32>){
  let i=invocation.x;
  if(i>=params.count){return;}
  let destination=i*${layout.strideBytes / wordBytes}u;
  let pair=i*2u;
  output[destination]=lane(params.secondUv,pair,0u);
  output[destination+1u]=lane(params.secondUv,pair+1u,0u);
  output[destination+${layout.thirdUvOffsetBytes / wordBytes}u]=lane(params.thirdUv,pair,0u);
  output[destination+${layout.thirdUvOffsetBytes / wordBytes + 1}u]=lane(params.thirdUv,pair+1u,0u);
  output[destination+${layout.weightsOffsetBytes / wordBytes}u]=lane(params.weights,i,${config.defaultWeights}u);
  output[destination+${layout.tangentOffsetBytes / wordBytes}u]=lane(params.tangent,pair,0u);
  output[destination+${layout.tangentOffsetBytes / wordBytes + 1}u]=lane(params.tangent,pair+1u,0u);
  output[destination+${layout.secondaryTangentOffsetBytes / wordBytes}u]=lane(params.secondTangent,pair,0u);
  output[destination+${layout.secondaryTangentOffsetBytes / wordBytes + 1}u]=lane(params.secondTangent,pair+1u,0u);
  output[destination+${layout.decalBlendOffsetBytes / wordBytes}u]=(lane(params.blend,i/4u,0u)>>((i%4u)*8u))&255u;
}
`;

const baseShader = `
struct Params {
  count:u32, position:u32, uv:u32, normal:u32, tint:u32, opacity:u32,
}
@group(0) @binding(0) var<uniform> params:Params;
@group(0) @binding(1) var<storage,read> source:array<u32>;
@group(0) @binding(2) var<storage,read_write> output:array<u32>;

fn lane(offset:u32,index:u32,fallback:u32)->u32{
  if(offset==${config.missingLane}u){return fallback;}
  return source[offset+index];
}

fn normalHalf(index:u32)->u32{
  return (lane(params.normal,index/2u,0u)>>((index%2u)*16u))&65535u;
}

@compute @workgroup_size(${config.workgroupSize})
fn packBase(@builtin(global_invocation_id) invocation:vec3<u32>){
  let i=invocation.x;
  if(i>=params.count){return;}
  let destination=i*${baseLayout.strideBytes / wordBytes}u;
  let point=params.position+i*4u;
  let normal=i*3u;
  let opacity=(lane(params.opacity,i/4u,0xffffffffu)>>((i%4u)*8u))&255u;
  for(var k=0u;k<4u;k++){output[destination+k]=source[point+k];}
  output[destination+${baseLayout.uvOffsetBytes / wordBytes}u]=lane(params.uv,i*2u,0u);
  output[destination+${baseLayout.uvOffsetBytes / wordBytes + 1}u]=lane(params.uv,i*2u+1u,0u);
  output[destination+${baseLayout.normalOffsetBytes / wordBytes}u]=normalHalf(normal)|(normalHalf(normal+1u)<<16u);
  output[destination+${baseLayout.normalOffsetBytes / wordBytes + 1}u]=normalHalf(normal+2u)|((opacity*${streetWebgpuOpacityByteScale}u)<<16u);
  output[destination+${baseLayout.tintOffsetBytes / wordBytes}u]=lane(params.tint,i,${config.defaultTint}u);
}
`;

type PackingKernel = { pipeline: GPUComputePipeline; layout: GPUBindGroupLayout; label: string };
type VertexLane = ArrayBufferView<ArrayBuffer> | undefined;

export class StreetWebgpuVertexPacker {
  private readonly transient: GPUBuffer[] = [];

  private constructor(
    private readonly device: GPUDevice,
    private readonly road: PackingKernel,
    private readonly base: PackingKernel,
  ) {}

  static async create(device: GPUDevice) {
    const compile = async (
      label: string,
      code: string,
      entryPoint: string,
    ): Promise<PackingKernel> => {
      const module = device.createShaderModule({ label, code });
      const pipeline = await device.createComputePipelineAsync({
        label,
        layout: "auto",
        compute: { module, entryPoint },
      });
      return { pipeline, layout: pipeline.getBindGroupLayout(0), label };
    };
    const [road, base] = await Promise.all([
      compile("Explore road attribute packing", roadShader, "packRoad"),
      compile("Explore base vertex packing", baseShader, "packBase"),
    ]);
    return new StreetWebgpuVertexPacker(device, road, base);
  }

  encodeRoad(encoder: () => GPUCommandEncoder, mesh: StreetChunk, count: number) {
    if (count < config.minimumRoadVertices) return;
    return this.encode(this.road, encoder, count, layout.strideBytes, config.roadLaneBytes, [
      mesh.road?.uv,
      mesh.terrainTintUV,
      mesh.road?.weights,
      mesh.terrainTangents,
      mesh.terrainSecondaryTangents,
      mesh.decalBlend,
    ]);
  }

  encodeBase(
    encoder: () => GPUCommandEncoder,
    mesh: StreetChunk,
    count: number,
    uv: Float32Array<ArrayBuffer> | undefined,
  ) {
    if (count < config.minimumBaseVertices || mesh.roller) return;
    return this.encode(this.base, encoder, count, baseLayout.strideBytes, config.baseLaneBytes, [
      mesh.vertices,
      uv,
      mesh.normals,
      mesh.terrainColors,
      mesh.decalOpacity,
    ]);
  }

  private encode(
    kernel: PackingKernel,
    encoder: () => GPUCommandEncoder,
    count: number,
    stride: number,
    laneBytesPerVertex: readonly number[],
    sources: readonly VertexLane[],
  ) {
    const words = new Uint32Array(config.parameterWords);
    words[0] = count;
    let inputBytes = 0;
    for (const [i, data] of sources.entries()) {
      if (data && data.byteLength !== count * laneBytesPerVertex[i]) return;
      words[i + 1] = data ? inputBytes / wordBytes : config.missingLane;
      if (data) inputBytes += Math.ceil(data.byteLength / wordBytes) * wordBytes;
    }
    const { device } = this;
    const outputBytes = count * stride;
    const workgroups = Math.ceil(count / config.workgroupSize);
    if (
      Math.max(inputBytes, outputBytes) > device.limits.maxStorageBufferBindingSize ||
      workgroups > device.limits.maxComputeWorkgroupsPerDimension
    )
      return;
    const input = device.createBuffer({
      label: kernel.label + " input",
      size: Math.max(wordBytes, inputBytes),
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    const params = device.createBuffer({
      size: words.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const output = device.createBuffer({
      label: kernel.label + " output",
      size: outputBytes,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.VERTEX,
    });
    for (const [i, data] of sources.entries()) {
      if (!data) continue;
      const offset = words[i + 1] * wordBytes;
      const aligned = data.byteLength - (data.byteLength % wordBytes);
      if (aligned) device.queue.writeBuffer(input, offset, data.buffer, data.byteOffset, aligned);
      if (aligned < data.byteLength) {
        const tail = new Uint8Array(wordBytes);
        tail.set(new Uint8Array(data.buffer, data.byteOffset + aligned, data.byteLength - aligned));
        device.queue.writeBuffer(input, offset + aligned, tail);
      }
    }
    device.queue.writeBuffer(params, 0, words);
    const group = device.createBindGroup({
      layout: kernel.layout,
      entries: [
        { binding: 0, resource: { buffer: params } },
        { binding: 1, resource: { buffer: input } },
        { binding: 2, resource: { buffer: output } },
      ],
    });
    const pass = encoder().beginComputePass({ label: kernel.label });
    pass.setPipeline(kernel.pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(workgroups);
    pass.end();
    this.transient.push(input, params);
    return output;
  }

  releaseSubmitted() {
    for (const buffer of this.transient) buffer.destroy();
    this.transient.length = 0;
  }
}
